import { type Change, type PullResponse, type Role, SYNC_ENTITIES } from '@chantier/shared';
import type { PrismaClient } from '../../db';
import { repository, SERVER_ENTITIES } from './registry';
import { type SyncScope, FULL_SCOPE, scopeFilter } from './scope';
import { serializeRow } from './serialize';

/**
 * Renvoie les changements de l'entreprise après `cursor`, dans l'ordre des `server_seq`.
 *
 * Deux précautions rendent la pagination sûre :
 * 1. On lit d'abord le compteur de l'entreprise (`upper`) et on ne renvoie rien au-delà :
 *    les tables étant lues l'une après l'autre, une écriture validée pendant la lecture
 *    pourrait sinon apparaître dans une table et pas dans une autre.
 * 2. Les écritures d'une entreprise sont sérialisées (voir push.ts) : tout numéro ≤ `upper`
 *    est déjà validé, donc visible.
 */
export async function pullChanges(
  prisma: PrismaClient,
  auth: { companyId: string; role: Role },
  cursor: number,
  limit: number,
  scope: SyncScope = FULL_SCOPE,
): Promise<PullResponse> {
  const state = await prisma.syncState.findUnique({ where: { companyId: auth.companyId } });
  const upper = state?.lastSeq ?? 0n;

  if (BigInt(cursor) >= upper) {
    return { changes: [], nextCursor: cursor, hasMore: false, scope: scope.key };
  }

  const collected: Change[] = [];
  let tableFull = false;

  for (const entity of SYNC_ENTITIES) {
    const rows = await repository(prisma, SERVER_ENTITIES[entity].model).findMany({
      // Isolation : toujours filtré par l'entreprise du compte authentifié.
      where: {
        companyId: auth.companyId,
        serverSeq: { gt: BigInt(cursor), lte: upper },
        // Chef de chantier : uniquement ses chantiers (voir scope.ts).
        ...scopeFilter(scope, entity),
      },
      orderBy: { serverSeq: 'asc' },
      take: limit,
    });
    if (rows.length === limit) tableFull = true;
    for (const row of rows) {
      collected.push({
        entity,
        id: row.id,
        serverSeq: Number(row.serverSeq),
        deleted: row.deletedAt !== null,
        data: serializeRow(entity, row, auth.role),
      });
    }
  }

  // Chaque table a fourni ses `limit` premières lignes : les `limit` premières de l'ensemble
  // en font forcément partie.
  collected.sort((a, b) => a.serverSeq - b.serverSeq);
  const changes = collected.slice(0, limit);
  const hasMore = collected.length > limit || tableFull;
  const last = changes[changes.length - 1];

  return {
    changes,
    // Page complète : on reprendra après la dernière ligne envoyée.
    // Dernière page : on saute directement au compteur (les numéros manquants sont des trous).
    nextCursor: hasMore && last ? last.serverSeq : Number(upper),
    hasMore,
    scope: scope.key,
  };
}
