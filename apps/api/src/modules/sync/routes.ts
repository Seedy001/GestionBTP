import {
  type Change,
  type FetchRowsResponse,
  type MutationResult,
  type PushResponse,
  canSync,
  fetchRowsRequestSchema,
  pullQuerySchema,
  pushRequestSchema,
} from '@chantier/shared';
import type { FastifyInstance } from 'fastify';
import { AppError, forbidden } from '../../lib/errors';
import { getAuth } from '../../plugins/auth';
import { pullChanges } from './pull';
import { processMutation } from './push';
import { repository, SERVER_ENTITIES } from './registry';
import { loadScope, scopeFilter } from './scope';
import { serializeRow } from './serialize';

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

    const scope = await loadScope(prisma, auth);
    const context = { ...auth, deviceId: body.deviceId, scope };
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
    const scope = await loadScope(prisma, auth);
    return pullChanges(prisma, auth, query.cursor, query.limit, scope);
  });

  /**
   * Relit la version serveur de lignes précises, dans le périmètre du compte.
   * Sert à annuler sur le téléphone une modification refusée (retour à la version serveur).
   */
  app.post('/fetch', guarded, async (request) => {
    const auth = getAuth(request);
    if (!canSync(auth.role)) throw forbidden();
    const body = fetchRowsRequestSchema.parse(request.body);
    const scope = await loadScope(prisma, auth);

    const rows = await repository(prisma, SERVER_ENTITIES[body.entity].model).findMany({
      where: { companyId: auth.companyId, id: { in: body.ids }, ...scopeFilter(scope, body.entity) },
    });
    const changes: Change[] = rows.map((row) => ({
      entity: body.entity,
      id: row.id,
      serverSeq: Number(row.serverSeq),
      deleted: row.deletedAt !== null,
      data: serializeRow(body.entity, row, auth.role),
    }));
    const response: FetchRowsResponse = { changes };
    return response;
  });
}
