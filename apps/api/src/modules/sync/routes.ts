import {
  type MutationResult,
  type PushResponse,
  canSync,
  pullQuerySchema,
  pushRequestSchema,
} from '@chantier/shared';
import type { FastifyInstance } from 'fastify';
import { AppError, forbidden } from '../../lib/errors';
import { getAuth } from '../../plugins/auth';
import { pullChanges } from './pull';
import { processMutation } from './push';

export async function syncRoutes(app: FastifyInstance): Promise<void> {
  const { prisma } = app;
  const guarded = { preHandler: app.authenticate };

  /**
   * PUSH : applique les mutations dans l'ordre reçu.
   * Sur une erreur passagère, on s'arrête (l'ordre doit être respecté) et on renvoie les
   * résultats déjà obtenus : le téléphone renverra la suite plus tard.
   */
  app.post('/push', guarded, async (request) => {
    const auth = getAuth(request);
    if (!canSync(auth.role)) throw forbidden();
    const body = pushRequestSchema.parse(request.body);

    const context = { ...auth, deviceId: body.deviceId };
    const results: MutationResult[] = [];
    for (const mutation of body.mutations) {
      try {
        results.push(await processMutation(prisma, context, mutation));
      } catch (error) {
        request.log.error(
          { err: error, mutationId: mutation.mutationId, entity: mutation.entity },
          'Mutation interrompue par une erreur passagère',
        );
        if (results.length === 0) throw new AppError(503, 'temporarily_unavailable');
        break;
      }
    }
    const response: PushResponse = { results };
    return response;
  });

  /** PULL : changements de l'entreprise depuis le curseur du téléphone. */
  app.get('/pull', guarded, async (request) => {
    const auth = getAuth(request);
    if (!canSync(auth.role)) throw forbidden();
    const query = pullQuerySchema.parse(request.query);
    return pullChanges(prisma, auth, query.cursor, query.limit);
  });
}
