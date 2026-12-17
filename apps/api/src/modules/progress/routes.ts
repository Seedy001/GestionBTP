import {
  type ProgressConfirmResponse,
  type ProgressValidateResponse,
  canManageClientView,
  progressIdsRequestSchema,
} from '@chantier/shared';
import type { FastifyInstance } from 'fastify';
import { audit } from '../../lib/audit';
import { AppError, forbidden } from '../../lib/errors';
import { getAuth } from '../../plugins/auth';
import { lockCompany, nextSeq } from '../sync/push';

/**
 * Validation des relevés d'avancement par le bureau (patron, conducteur de travaux), étape 7.
 *
 * Routes « en ligne uniquement », comme la validation des pointages. Un relevé validé est
 * verrouillé pour le chef de chantier et devient visible du client (page de lecture, PDF).
 * Même règle que les pointages : un relevé « à vérifier » (deux saisies différentes du même
 * jour, fusionnées) bloque la validation tant qu'un responsable ne l'a pas confirmé.
 */
export async function progressRoutes(app: FastifyInstance): Promise<void> {
  const { prisma } = app;

  const requireOffice = async (request: Parameters<typeof getAuth>[0]) => {
    if (!canManageClientView(getAuth(request).role)) throw forbidden();
  };
  const guarded = { preHandler: [app.authenticate, requireOffice] };

  app.post('/validate', guarded, async (request) => {
    const auth = getAuth(request);
    const body = progressIdsRequestSchema.parse(request.body);

    return prisma.$transaction(async (tx): Promise<ProgressValidateResponse> => {
      await lockCompany(tx, auth.companyId);
      const rows = await tx.progressEntry.findMany({
        where: {
          id: { in: body.ids },
          companyId: auth.companyId,
          deletedAt: null,
          validatedAt: null,
        },
        select: { id: true, projectId: true, needsReview: true },
      });
      const toReview = rows.filter((row) => row.needsReview).length;
      if (toReview > 0) {
        throw new AppError(409, 'needs_review', `${toReview} relevé(s) à vérifier`);
      }

      const now = new Date();
      for (const row of rows) {
        await tx.progressEntry.update({
          where: { id: row.id },
          data: {
            validatedAt: now,
            validatedBy: auth.userId,
            updatedAt: now,
            serverSeq: await nextSeq(tx, auth.companyId),
          },
        });
      }
      for (const projectId of new Set(rows.map((row) => row.projectId))) {
        await audit(tx, {
          companyId: auth.companyId,
          userId: auth.userId,
          action: 'progress.validated',
          entity: 'project',
          entityId: projectId,
          after: { count: rows.filter((row) => row.projectId === projectId).length },
        });
      }
      return { validated: rows.length };
    });
  });

  /** Confirme des relevés « à vérifier » : le responsable a contrôlé (et corrigé si besoin). */
  app.post('/confirm', guarded, async (request) => {
    const auth = getAuth(request);
    const body = progressIdsRequestSchema.parse(request.body);

    return prisma.$transaction(async (tx): Promise<ProgressConfirmResponse> => {
      await lockCompany(tx, auth.companyId);
      const rows = await tx.progressEntry.findMany({
        where: {
          id: { in: body.ids },
          companyId: auth.companyId,
          deletedAt: null,
          validatedAt: null,
          needsReview: true,
        },
        select: { id: true },
      });
      const now = new Date();
      for (const row of rows) {
        await tx.progressEntry.update({
          where: { id: row.id },
          data: {
            needsReview: false,
            updatedAt: now,
            serverSeq: await nextSeq(tx, auth.companyId),
          },
        });
        await audit(tx, {
          companyId: auth.companyId,
          userId: auth.userId,
          action: 'progress.review_confirmed',
          entity: 'progressEntry',
          entityId: row.id,
        });
      }
      return { confirmed: rows.length };
    });
  });
}
