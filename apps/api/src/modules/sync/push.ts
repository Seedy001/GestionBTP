import {
  type Mutation,
  type MutationResult,
  type RejectionCode,
  type Role,
  canOverrideLock,
  canSeeAmounts,
  ENTITY_DEFINITIONS,
} from '@chantier/shared';
import type { Prisma, PrismaClient } from '../../db';
import { audit } from '../../lib/audit';
import { isPayClosed } from '../payroll/service';
import {
  type CheckArgs,
  type DbRow,
  type Repository,
  repository,
  SERVER_ENTITIES,
} from './registry';
import { type SyncScope, canWriteProject } from './scope';
import { serializeRow, toDbData } from './serialize';

export interface SyncContext {
  companyId: string;
  userId: string;
  role: Role;
  deviceId: string;
  /** Chantiers sur lesquels le compte peut écrire (voir scope.ts). */
  scope: SyncScope;
}

type Tx = Prisma.TransactionClient;

const rejected = (m: Mutation, code: RejectionCode, message?: string): MutationResult => ({
  mutationId: m.mutationId,
  status: 'rejected',
  error: { code, message },
});

const applied = (m: Mutation, row: DbRow): MutationResult => ({
  mutationId: m.mutationId,
  status: 'applied',
  serverSeq: Number(row.serverSeq),
  // Renseigné seulement si le serveur a conservé une autre ligne que celle visée par le téléphone.
  ...(row.id !== m.entityId ? { canonicalId: row.id } : {}),
});

/**
 * Verrouille le compteur de l'entreprise pour la durée de la transaction.
 * Toutes les écritures d'une même entreprise passent donc une par une : l'ordre des
 * `server_seq` est exactement l'ordre de validation, et un téléphone qui tire « tout ce qui
 * dépasse mon curseur » ne peut pas rater un changement validé en retard.
 */
export async function lockCompany(tx: Tx, companyId: string): Promise<void> {
  await tx.$queryRaw`SELECT last_seq FROM sync_state WHERE company_id = ${companyId}::uuid FOR UPDATE`;
}

export async function nextSeq(tx: Tx, companyId: string): Promise<bigint> {
  const rows = await tx.$queryRaw<{ last_seq: bigint }[]>`
    UPDATE sync_state SET last_seq = last_seq + 1
    WHERE company_id = ${companyId}::uuid
    RETURNING last_seq`;
  const seq = rows[0]?.last_seq;
  if (seq === undefined) throw new Error(`sync_state manquant pour l'entreprise ${companyId}`);
  return seq;
}

/**
 * Vérifie que chaque ligne référencée existe dans la MÊME entreprise (isolation) et, quand elle
 * appartient à un chantier, dans le même chantier que la ligne écrite (un lot d'un autre
 * chantier ne peut pas être rattaché à une photo ou à une réserve).
 */
async function findBrokenReference(
  tx: Tx,
  ctx: SyncContext,
  references: Readonly<Record<string, Parameters<typeof repository>[1]>>,
  data: Record<string, unknown>,
  projectId?: unknown,
): Promise<string | null> {
  for (const [field, model] of Object.entries(references)) {
    const id = data[field];
    if (id === undefined || id === null) continue;
    const target = await repository(tx, model).findFirst({
      where: { id, companyId: ctx.companyId, deletedAt: null },
    });
    if (!target) return field;
    if (
      model !== 'project' &&
      typeof projectId === 'string' &&
      'projectId' in target &&
      target.projectId !== projectId
    ) {
      return field;
    }
  }
  return null;
}

/** Identifiant conservé par le serveur pour une ligne fusionnée (doublon logique), sinon null. */
async function canonicalIdOf(
  tx: Tx,
  ctx: SyncContext,
  entity: string,
  entityId: string,
): Promise<string | null> {
  const alias = await tx.syncMutation.findFirst({
    where: { companyId: ctx.companyId, entity, entityId, op: 'create', status: 'merged' },
    orderBy: { receivedAt: 'desc' },
  });
  return (alias?.result as MutationResult | undefined)?.canonicalId ?? null;
}

/**
 * Références souples (photo → journal, réserve → photo…) : pas de contrôle d'existence, mais un
 * identifiant fusionné par le serveur est remplacé par celui de la ligne conservée, pour que le
 * lien ne pointe jamais vers une ligne qui n'existera pas.
 */
async function resolveSoftReferences(
  tx: Tx,
  ctx: SyncContext,
  softReferences: Readonly<Record<string, string>> | undefined,
  data: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!softReferences) return data;
  const out = { ...data };
  for (const [field, entity] of Object.entries(softReferences)) {
    const id = out[field];
    if (typeof id !== 'string') continue;
    out[field] = (await canonicalIdOf(tx, ctx, entity, id)) ?? id;
  }
  return out;
}

/**
 * Retrouve la ligne visée par une modification ou une suppression.
 * Si le téléphone vise un identifiant que le serveur a fusionné dans une autre ligne
 * (doublon logique), on suit la redirection enregistrée dans le registre des mutations.
 */
async function resolveRow(
  tx: Tx,
  repo: Repository,
  ctx: SyncContext,
  m: Mutation,
): Promise<DbRow | null> {
  const direct = await repo.findFirst({ where: { id: m.entityId, companyId: ctx.companyId } });
  if (direct) return direct;

  const canonicalId = await canonicalIdOf(tx, ctx, m.entity, m.entityId);
  if (!canonicalId) return null;
  return repo.findFirst({ where: { id: canonicalId, companyId: ctx.companyId } });
}

function describeIssues(issues: readonly { path: PropertyKey[]; message: string }[]): string {
  return issues
    .slice(0, 5)
    .map((i) => `${i.path.map(String).join('.') || '(racine)'}: ${i.message}`)
    .join('; ');
}

/** Un rôle qui ne voit pas les montants ne peut pas non plus les écrire. */
function touchesHiddenAmounts(role: Role, amountFields: readonly string[], data: object): boolean {
  return !canSeeAmounts(role) && amountFields.some((field) => field in data);
}

/** Trace d'audit quand un rôle autorisé modifie un élément verrouillé. */
async function auditLockedChange(
  tx: Tx,
  ctx: SyncContext,
  m: Mutation,
  before: DbRow,
  after: DbRow,
): Promise<void> {
  await audit(tx, {
    companyId: ctx.companyId,
    userId: ctx.userId,
    action: `${m.entity}.${m.op}_locked`,
    entity: m.entity,
    entityId: before.id,
    before: serializeRow(m.entity, before, 'owner') as Prisma.InputJsonObject,
    after: serializeRow(m.entity, after, 'owner') as Prisma.InputJsonObject,
    deviceId: ctx.deviceId,
  });
}

/** Une ligne rattachée à un chantier n'est modifiable que si ce chantier est dans le périmètre. */
function rowInScope(ctx: SyncContext, row: DbRow): boolean {
  return !('projectId' in row) || canWriteProject(ctx.scope, row.projectId);
}

/**
 * Pointage couvert par une paie clôturée : figé pour tout le monde, patron compris
 * (le patron rouvre la paie pour corriger, avec trace dans le journal d'audit).
 */
async function inClosedPay(
  tx: Tx,
  ctx: SyncContext,
  entity: string,
  row: Record<string, unknown>,
): Promise<boolean> {
  if (entity !== 'attendance') return false;
  const date = typeof row.date === 'string' ? new Date(`${row.date}T00:00:00.000Z`) : row.date;
  if (typeof row.projectId !== 'string' || !(date instanceof Date)) return false;
  return isPayClosed(tx, ctx.companyId, row.projectId, date);
}

function checkArgs(
  tx: Tx,
  ctx: SyncContext,
  op: CheckArgs['op'],
  before: DbRow | null,
  data: Record<string, unknown>,
): CheckArgs {
  return {
    db: tx as unknown as CheckArgs['db'],
    companyId: ctx.companyId,
    userId: ctx.userId,
    role: ctx.role,
    op,
    before,
    data,
  };
}

/** Applique une mutation. Un refus métier est un RÉSULTAT (pas une exception). */
async function applyMutation(tx: Tx, ctx: SyncContext, m: Mutation): Promise<MutationResult> {
  const definition = ENTITY_DEFINITIONS[m.entity];
  const config = SERVER_ENTITIES[m.entity];
  const repo = repository(tx, config.model);

  // Contrôle d'accès par rôle, côté serveur.
  if (!definition.writeRoles.includes(ctx.role)) return rejected(m, 'forbidden');

  if (m.op === 'create') {
    const parsed = definition.create.safeParse(m.payload);
    if (!parsed.success) return rejected(m, 'validation', describeIssues(parsed.error.issues));
    const payload = parsed.data;
    if (touchesHiddenAmounts(ctx.role, definition.amountFields, payload)) {
      return rejected(m, 'forbidden');
    }
    // Chef de chantier : uniquement sur les chantiers où il est affecté.
    if ('projectId' in payload && !canWriteProject(ctx.scope, payload.projectId)) {
      return rejected(m, 'forbidden', 'chantier non affecté');
    }

    // Identifiant déjà connu : la création a déjà eu lieu (autre mutation, même ligne).
    const sameId = await repo.findFirst({ where: { id: m.entityId } });
    if (sameId) {
      // Jamais d'information sur une ligne d'une autre entreprise.
      return sameId.companyId === ctx.companyId ? applied(m, sameId) : rejected(m, 'conflict');
    }

    const brokenRef = await findBrokenReference(
      tx,
      ctx,
      config.references,
      payload,
      'projectId' in payload ? payload.projectId : undefined,
    );
    if (brokenRef) return rejected(m, 'invalid_reference', brokenRef);
    if (await inClosedPay(tx, ctx, m.entity, payload)) {
      return rejected(m, 'locked', 'paie clôturée');
    }
    const refusal = await config.check?.(checkArgs(tx, ctx, 'create', null, payload));
    if (refusal) return rejected(m, refusal.code, refusal.message);

    const data = toDbData(
      m.entity,
      await resolveSoftReferences(tx, ctx, config.softReferences, payload),
    );

    // Doublon logique : la clé métier est déjà prise par une autre ligne → fusion déterministe.
    if (config.naturalKey && config.merge) {
      const key = Object.fromEntries(config.naturalKey.map((field) => [field, data[field]]));
      const twin = await repo.findFirst({ where: { companyId: ctx.companyId, ...key } });
      if (twin) {
        const locked = config.isLocked?.(twin) ?? false;
        if (locked && !canOverrideLock(ctx.role)) return rejected(m, 'locked');

        const outcome = config.merge(twin, payload);
        const merged = await repo.update({
          where: { id: twin.id },
          data: {
            ...outcome.data,
            ...config.derive?.(twin, outcome.data),
            updatedAt: new Date(),
            serverSeq: await nextSeq(tx, ctx.companyId),
          },
        });
        if (locked) await auditLockedChange(tx, ctx, m, twin, merged);
        return {
          mutationId: m.mutationId,
          status: 'merged',
          canonicalId: merged.id,
          serverSeq: Number(merged.serverSeq),
          needsReview: outcome.needsReview,
        };
      }
    }

    const created = await repo.create({
      data: {
        ...data,
        ...config.derive?.(null, data),
        id: m.entityId,
        companyId: ctx.companyId,
        createdBy: ctx.userId,
        serverSeq: await nextSeq(tx, ctx.companyId),
      },
    });
    return applied(m, created);
  }

  if (m.op === 'update') {
    if (!definition.patch) return rejected(m, 'validation', 'entité non modifiable');
    const parsed = definition.patch.safeParse(m.payload);
    if (!parsed.success) return rejected(m, 'validation', describeIssues(parsed.error.issues));
    const patch = parsed.data;
    if (touchesHiddenAmounts(ctx.role, definition.amountFields, patch)) {
      return rejected(m, 'forbidden');
    }

    const row = await resolveRow(tx, repo, ctx, m);
    if (!row || row.deletedAt) return rejected(m, 'not_found');
    if (!rowInScope(ctx, row)) return rejected(m, 'forbidden', 'chantier non affecté');
    if (await inClosedPay(tx, ctx, m.entity, row)) return rejected(m, 'locked', 'paie clôturée');

    const locked = config.isLocked?.(row) ?? false;
    if (locked && !canOverrideLock(ctx.role)) return rejected(m, 'locked');

    const brokenRef = await findBrokenReference(tx, ctx, config.references, patch, row.projectId);
    if (brokenRef) return rejected(m, 'invalid_reference', brokenRef);
    const refusal = await config.check?.(checkArgs(tx, ctx, 'update', row, patch));
    if (refusal) return rejected(m, refusal.code, refusal.message);
    const changes = toDbData(
      m.entity,
      await resolveSoftReferences(tx, ctx, config.softReferences, patch),
    );

    // Dernière écriture gagnante CHAMP PAR CHAMP : le téléphone n'envoie que les champs qu'il a
    // réellement modifiés ; les autres champs, peut-être changés entre-temps par un collègue,
    // ne sont pas touchés. « Dernière » = dernière arrivée au serveur (les horloges des
    // téléphones ne sont pas fiables).
    const updated = await repo.update({
      where: { id: row.id },
      data: {
        ...changes,
        ...config.derive?.(row, changes),
        updatedAt: new Date(),
        serverSeq: await nextSeq(tx, ctx.companyId),
      },
    });
    if (locked) await auditLockedChange(tx, ctx, m, row, updated);
    return applied(m, updated);
  }

  // Suppression logique. Supprimer une ligne absente ou déjà supprimée est un succès (idempotence).
  const row = await resolveRow(tx, repo, ctx, m);
  if (!row || row.deletedAt) return { mutationId: m.mutationId, status: 'applied' };
  if (!rowInScope(ctx, row)) return rejected(m, 'forbidden', 'chantier non affecté');
  if (await inClosedPay(tx, ctx, m.entity, row)) return rejected(m, 'locked', 'paie clôturée');

  const locked = config.isLocked?.(row) ?? false;
  if (locked && !canOverrideLock(ctx.role)) return rejected(m, 'locked');
  const refusal = await config.check?.(checkArgs(tx, ctx, 'delete', row, {}));
  if (refusal) return rejected(m, refusal.code, refusal.message);

  const now = new Date();
  const deleted = await repo.update({
    where: { id: row.id },
    data: { deletedAt: now, updatedAt: now, serverSeq: await nextSeq(tx, ctx.companyId) },
  });
  if (locked) await auditLockedChange(tx, ctx, m, row, deleted);
  return applied(m, deleted);
}

function registryEntry(ctx: SyncContext, m: Mutation, result: MutationResult, erased = false) {
  return {
    id: m.mutationId,
    companyId: ctx.companyId,
    userId: ctx.userId,
    deviceId: ctx.deviceId,
    entity: m.entity,
    entityId: m.entityId,
    op: m.op,
    // Ouvrier effacé (données personnelles) : on ne garde pas la saisie tardive d'un téléphone.
    payload: (erased
      ? { erased: true }
      : { data: m.payload, baseSeq: m.baseSeq }) as Prisma.InputJsonObject,
    clientTimestamp: new Date(m.clientTimestamp),
    status: result.status,
    result: result as Prisma.InputJsonObject,
  };
}

/** Résultat d'une mutation déjà enregistrée (rejeu). */
function replay(
  ctx: SyncContext,
  m: Mutation,
  prior: { companyId: string; result: unknown },
): MutationResult {
  // Un identifiant de mutation appartenant à une autre entreprise : refus sans rien révéler.
  if (prior.companyId !== ctx.companyId) return rejected(m, 'conflict');
  return prior.result as MutationResult;
}

/** Code d'erreur Prisma lié aux données (contrainte, valeur invalide), s'il y en a un. */
function prismaDataErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  const { code } = error;
  return typeof code === 'string' && /^P2\d{3}$/.test(code) ? code : null;
}

/**
 * Traite UNE mutation de façon idempotente.
 *
 * Dans une seule transaction : verrou de l'entreprise → la mutation a-t-elle déjà été traitée ?
 * → application → inscription au registre `sync_mutations`. Si la connexion tombe avant la fin,
 * rien n'est écrit ; si elle tombe après, le rejeu retrouve le résultat enregistré.
 * Dans les deux cas : jamais de doublon, jamais de perte.
 *
 * Lève une exception uniquement pour une erreur PASSAGÈRE (base indisponible…) : le téléphone
 * garde alors la mutation dans sa file et la renverra.
 */
export async function processMutation(
  prisma: PrismaClient,
  ctx: SyncContext,
  m: Mutation,
  attempt = 1,
): Promise<MutationResult> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        await lockCompany(tx, ctx.companyId);

        const prior = await tx.syncMutation.findUnique({ where: { id: m.mutationId } });
        if (prior) return replay(ctx, m, prior);

        const result = await applyMutation(tx, ctx, m);
        const erased =
          m.entity === 'worker' &&
          (await tx.worker.count({ where: { id: m.entityId, anonymizedAt: { not: null } } })) > 0;
        await tx.syncMutation.create({ data: registryEntry(ctx, m, result, erased) });
        return result;
      },
      { timeout: 15_000, maxWait: 15_000 },
    );
  } catch (error) {
    const code = prismaDataErrorCode(error);
    if (!code) throw error; // erreur passagère : au téléphone de réessayer

    // Course rare entre deux requêtes (ex. même mutation envoyée deux fois en parallèle) :
    // un second passage tombe sur le chemin « déjà traitée » ou « doublon logique ».
    if (attempt === 1) return processMutation(prisma, ctx, m, 2);

    // Erreur de données persistante : refus DÉFINITIF, pour ne pas bloquer la file du téléphone.
    const result = rejected(
      m,
      code === 'P2003' ? 'invalid_reference' : code === 'P2002' ? 'conflict' : 'validation',
      code,
    );
    try {
      await prisma.syncMutation.create({ data: registryEntry(ctx, m, result) });
    } catch (registerError) {
      if (!prismaDataErrorCode(registerError)) throw registerError;
      const prior = await prisma.syncMutation.findUnique({ where: { id: m.mutationId } });
      if (prior) return replay(ctx, m, prior);
    }
    return result;
  }
}
