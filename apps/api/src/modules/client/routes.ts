import {
  type ClientLink,
  type ClientLinkCreated,
  type ClientView,
  canManageClientView,
  clientLinkCreateSchema,
  clientTokenSchema,
  uuidv7,
} from '@chantier/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db';
import { audit } from '../../lib/audit';
import { randomToken, sha256 } from '../../lib/crypto';
import { AppError, forbidden, notFound } from '../../lib/errors';
import type { PhotoStorage } from '../../lib/photo-storage';
import { getAuth } from '../../plugins/auth';
import { companyHeader, loadPdfPhotos, sendProgressPdf } from '../exports/routes';
import { buildProgressReport } from './view';

/** Une ouverture de la page n'est notée qu'une fois par heure (pas d'écriture à chaque visite). */
const VIEW_NOTE_MS = 60 * 60 * 1000;

const linkParams = z.object({ id: z.uuid() });
const listQuery = z.object({ projectId: z.uuid() });
const tokenParams = z.object({ token: clientTokenSchema });
const photoParams = tokenParams.extend({ photoId: z.uuid() });

const toLink = (row: {
  id: string;
  projectId: string;
  label: string;
  createdAt: Date;
  lastViewedAt: Date | null;
}): ClientLink => ({
  id: row.id,
  projectId: row.projectId,
  label: row.label,
  createdAt: row.createdAt.toISOString(),
  lastViewedAt: row.lastViewedAt?.toISOString() ?? null,
});

/** Lien encore valable, pour un chantier qui existe toujours ; sinon 404 sans détail. */
async function findLink(db: Db, token: string) {
  const link = await db.clientLink.findUnique({ where: { tokenHash: sha256(token) } });
  if (!link || link.revokedAt) throw notFound('link_not_found');
  const project = await db.project.findFirst({
    where: { id: link.projectId, companyId: link.companyId, deletedAt: null },
    select: { id: true },
  });
  if (!project) throw notFound('link_not_found');
  return link;
}

/**
 * Liens de lecture du client (étape 7).
 *
 * Le client (maître d'ouvrage) ne se connecte pas (hypothèse n° 14) : le bureau crée un lien
 * par personne et le lui envoie (WhatsApp, courriel). Le serveur ne garde que l'empreinte du
 * jeton ; un lien se retire à tout moment.
 */
export async function clientLinkRoutes(app: FastifyInstance): Promise<void> {
  const { prisma } = app;
  const requireOffice = async (request: FastifyRequest) => {
    if (!canManageClientView(getAuth(request).role)) throw forbidden();
  };
  const guarded = { preHandler: [app.authenticate, requireOffice] };

  async function assertProject(companyId: string, projectId: string) {
    const project = await prisma.project.findFirst({
      where: { id: projectId, companyId, deletedAt: null },
      select: { id: true },
    });
    if (!project) throw notFound();
  }

  app.get('/', guarded, async (request): Promise<ClientLink[]> => {
    const auth = getAuth(request);
    const { projectId } = listQuery.parse(request.query);
    await assertProject(auth.companyId, projectId);
    const rows = await prisma.clientLink.findMany({
      where: { companyId: auth.companyId, projectId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toLink);
  });

  app.post('/', guarded, async (request, reply) => {
    const auth = getAuth(request);
    const body = clientLinkCreateSchema.parse(request.body);
    await assertProject(auth.companyId, body.projectId);
    const token = randomToken();
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.clientLink.create({
        data: {
          id: uuidv7(),
          companyId: auth.companyId,
          projectId: body.projectId,
          label: body.label,
          tokenHash: sha256(token),
          createdBy: auth.userId,
        },
      });
      await audit(tx, {
        companyId: auth.companyId,
        userId: auth.userId,
        action: 'client_link.created',
        entity: 'project',
        entityId: body.projectId,
        after: { linkId: created.id, label: body.label },
      });
      return created;
    });
    const response: ClientLinkCreated = { ...toLink(row), token };
    return reply.status(201).send(response);
  });

  app.delete('/:id', guarded, async (request, reply) => {
    const auth = getAuth(request);
    const { id } = linkParams.parse(request.params);
    await prisma.$transaction(async (tx) => {
      const link = await tx.clientLink.findFirst({
        where: { id, companyId: auth.companyId, revokedAt: null },
      });
      if (!link) throw notFound();
      await tx.clientLink.update({ where: { id }, data: { revokedAt: new Date() } });
      await audit(tx, {
        companyId: auth.companyId,
        userId: auth.userId,
        action: 'client_link.revoked',
        entity: 'project',
        entityId: link.projectId,
        after: { linkId: id },
      });
    });
    return reply.status(204).send();
  });
}

/**
 * Page de lecture du client, sans connexion : le jeton du lien suffit. Avancement validé,
 * planning et photos choisies par le bureau. Jamais de montant ni de nom d'ouvrier.
 * Débit limité : le jeton fait 256 bits, mais on ne laisse pas essayer en masse.
 */
export async function publicClientRoutes(
  app: FastifyInstance,
  options: { storage: PhotoStorage | null },
): Promise<void> {
  const { prisma } = app;
  const { storage } = options;
  const limited = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };

  app.get('/:token', limited, async (request, reply) => {
    const { token } = tokenParams.parse(request.params);
    const link = await findLink(prisma, token);
    const { view } = await buildProgressReport(prisma, link.companyId, link.projectId);
    const now = new Date();
    if (!link.lastViewedAt || now.getTime() - link.lastViewedAt.getTime() > VIEW_NOTE_MS) {
      await prisma.clientLink.update({ where: { id: link.id }, data: { lastViewedAt: now } });
    }
    const body: ClientView = view;
    return reply.header('Cache-Control', 'no-store').send(body);
  });

  app.get('/:token/photos/:photoId', limited, async (request, reply) => {
    const { token, photoId } = photoParams.parse(request.params);
    const link = await findLink(prisma, token);
    const photo = await prisma.photo.findFirst({
      where: {
        id: photoId,
        companyId: link.companyId,
        projectId: link.projectId,
        clientVisible: true,
        deletedAt: null,
      },
    });
    if (!photo || photo.uploadStatus !== 'envoyee' || !photo.storageKey) throw notFound();
    if (!storage) throw new AppError(503, 'storage_unavailable');
    const object = await storage.get(photo.storageKey);
    if (!object) throw notFound();
    // Le lien peut être retiré : pas de cache long, et jamais dans un cache partagé.
    return reply
      .header('Content-Type', object.contentType)
      .header('Cache-Control', 'private, max-age=3600')
      .send(object.data);
  });

  app.get('/:token/pdf', limited, async (request, reply) => {
    const { token } = tokenParams.parse(request.params);
    const link = await findLink(prisma, token);
    const { view } = await buildProgressReport(prisma, link.companyId, link.projectId);
    return sendProgressPdf(reply, {
      header: await companyHeader(prisma, link.companyId),
      view,
      pendingEntries: null,
      photos: await loadPdfPhotos(prisma, storage, view),
      generatedAt: new Date(),
    });
  });
}
