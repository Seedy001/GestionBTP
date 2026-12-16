import { ENTITY_DEFINITIONS } from '@chantier/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError, badRequest, forbidden, notFound } from '../../lib/errors';
import type { PhotoStorage } from '../../lib/photo-storage';
import { getAuth } from '../../plugins/auth';
import { lockCompany, nextSeq } from '../sync/push';
import { canWriteProject, loadScope } from '../sync/scope';

/** Taille maximale d'une photo envoyée (le téléphone la réduit avant, autour de 300 Ko). */
export const PHOTO_MAX_BYTES = 8 * 1024 * 1024;

const params = z.object({ id: z.uuid() });

/** Un fichier JPEG commence toujours par FF D8 FF. */
const isJpeg = (data: Buffer) =>
  data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;

const storageUnavailable = () => new AppError(503, 'storage_unavailable');

/**
 * Fichiers des photos de chantier.
 *
 * La fiche de la photo arrive par la synchro (hors ligne). Le fichier part ensuite, ici, une
 * fois la fiche acceptée. L'envoi est idempotent : renvoyer le même fichier ne change rien.
 * Le chef de chantier n'accède qu'aux photos de ses chantiers.
 */
export async function photoRoutes(
  app: FastifyInstance,
  options: { storage: PhotoStorage | null },
): Promise<void> {
  const { prisma } = app;
  const { storage } = options;
  const authenticated = { preHandler: [app.authenticate] };

  app.addContentTypeParser(
    'image/jpeg',
    { parseAs: 'buffer', bodyLimit: PHOTO_MAX_BYTES },
    (_request, body, done) => done(null, body),
  );

  async function findPhoto(request: Parameters<typeof getAuth>[0], id: string) {
    const auth = getAuth(request);
    const photo = await prisma.photo.findFirst({
      where: { id, companyId: auth.companyId, deletedAt: null },
    });
    if (!photo) throw notFound();
    const scope = await loadScope(prisma, auth);
    // Hors périmètre : on répond comme si la photo n'existait pas.
    if (!canWriteProject(scope, photo.projectId)) throw notFound();
    return { auth, photo };
  }

  app.put('/:id/file', { ...authenticated, bodyLimit: PHOTO_MAX_BYTES }, async (request, reply) => {
    const { id } = params.parse(request.params);
    const { auth, photo } = await findPhoto(request, id);
    if (!ENTITY_DEFINITIONS.photo.writeRoles.includes(auth.role)) throw forbidden();
    if (!storage) throw storageUnavailable();

    const body = request.body;
    if (!Buffer.isBuffer(body) || !isJpeg(body)) throw badRequest('validation', 'JPEG attendu');

    // Déjà reçue (réponse perdue, renvoi) : rien à refaire.
    if (photo.uploadStatus === 'envoyee') return reply.status(204).send();

    const key = `${auth.companyId}/${photo.projectId}/${photo.id}.jpg`;
    await storage.put(key, body, 'image/jpeg');

    // La fiche change (« envoyée ») : nouveau numéro, pour que les autres téléphones le sachent.
    await prisma.$transaction(async (tx) => {
      await lockCompany(tx, auth.companyId);
      await tx.photo.update({
        where: { id: photo.id },
        data: {
          storageKey: key,
          uploadStatus: 'envoyee',
          sizeBytes: body.length,
          updatedAt: new Date(),
          serverSeq: await nextSeq(tx, auth.companyId),
        },
      });
    });
    return reply.status(204).send();
  });

  app.get('/:id/file', authenticated, async (request, reply) => {
    const { id } = params.parse(request.params);
    const { photo } = await findPhoto(request, id);
    if (!storage) throw storageUnavailable();
    if (photo.uploadStatus !== 'envoyee' || !photo.storageKey) throw notFound('not_uploaded');

    const object = await storage.get(photo.storageKey);
    if (!object) throw notFound('not_uploaded');
    return (
      reply
        .header('Content-Type', object.contentType)
        // Une photo ne change jamais : le navigateur peut la garder, mais jamais un cache partagé.
        .header('Cache-Control', 'private, max-age=31536000, immutable')
        .send(object.data)
    );
  });
}
