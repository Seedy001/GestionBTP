import {
  type MaterialRequestStatus,
  type RejectionCode,
  type Role,
  type SyncEntity,
  canDecideMaterialRequest,
  canManageClientView,
  materialRequestTransitionError,
} from '@chantier/shared';
import type { Db } from '../../db';

/**
 * Configuration serveur des entités synchronisées.
 * Les schémas de validation et les droits d'écriture sont dans @chantier/shared
 * (ENTITY_DEFINITIONS) ; ici, tout ce qui touche à la base et aux règles de conflit.
 */

/** Colonnes techniques communes à toutes les tables synchronisées. */
export interface DbRow extends Record<string, unknown> {
  id: string;
  companyId: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  createdBy: string | null;
  serverSeq: bigint;
}

/** Sous-ensemble des opérations Prisma dont le moteur de synchro a besoin. */
export interface Repository {
  findFirst(args: { where: Record<string, unknown> }): Promise<DbRow | null>;
  findMany(args: {
    where: Record<string, unknown>;
    orderBy?: Record<string, 'asc' | 'desc'>;
    take?: number;
  }): Promise<DbRow[]>;
  create(args: { data: Record<string, unknown> }): Promise<DbRow>;
  update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<DbRow>;
}

type ModelKey =
  | 'project'
  | 'lot'
  | 'projectMember'
  | 'worker'
  | 'projectWorker'
  | 'attendance'
  | 'dailyReport'
  | 'photo'
  | 'punchItem'
  | 'progressEntry'
  | 'material'
  | 'supplier'
  | 'materialRequest'
  | 'stockMovement'
  | 'user';

/**
 * Accès générique à une table.
 * Le moteur traite toutes les entités de la même façon ; les types générés par Prisma sont
 * propres à chaque modèle, d'où ce transtypage unique et volontaire vers `Repository`.
 * La sécurité vient de la validation zod en amont (schémas stricts, champs connus).
 */
export function repository(db: Db, model: ModelKey): Repository {
  return db[model] as unknown as Repository;
}

export interface MergeOutcome {
  /** Valeurs à écrire sur la ligne conservée. */
  data: Record<string, unknown>;
  /** Vrai si la fusion a remplacé une valeur différente (à signaler à l'utilisateur). */
  needsReview: boolean;
}

/** Contexte d'une écriture, pour les contrôles propres à une entité. */
export interface CheckArgs {
  db: Db;
  companyId: string;
  userId: string;
  role: Role;
  op: 'create' | 'update' | 'delete';
  /** Ligne avant l'écriture ; `null` pour une création. */
  before: DbRow | null;
  /** Champs écrits (création ou modification) ; vide pour une suppression. */
  data: Record<string, unknown>;
}

export interface CheckRefusal {
  code: RejectionCode;
  message: string;
}

export interface ServerEntityConfig {
  model: Exclude<ModelKey, 'user'>;
  /** Champs « date sans heure » (AAAA-MM-JJ côté téléphone, DATE côté base). */
  dateOnlyFields: readonly string[];
  /** Champs date et heure (ISO 8601 côté téléphone, TIMESTAMPTZ côté base). */
  dateTimeFields?: readonly string[];
  /** Champs gérés par le serveur mais visibles du téléphone (jamais modifiables par lui). */
  serverFields?: readonly string[];
  /**
   * Références à vérifier : la ligne visée doit exister DANS LA MÊME ENTREPRISE, et, si elle
   * appartient à un chantier, dans le MÊME CHANTIER que la ligne écrite.
   */
  references: Readonly<Record<string, ModelKey>>;
  /**
   * Références souples (hypothèse n° 22) : pas de clé étrangère ni de contrôle d'existence (la
   * ligne visée peut arriver plus tard), mais un identifiant fusionné par le serveur (doublon
   * logique) est remplacé par celui de la ligne conservée.
   */
  softReferences?: Readonly<Record<string, SyncEntity>>;
  /** Champs calculés par le serveur à chaque écriture (ex. heure de levée d'une réserve). */
  derive?: (before: DbRow | null, data: Record<string, unknown>) => Record<string, unknown>;
  /**
   * Clé métier unique. Si une création vise une clé déjà prise par une autre ligne
   * (doublon logique : deux téléphones ont saisi la même chose hors ligne), on fusionne.
   */
  naturalKey?: readonly string[];
  merge?: (existing: DbRow, incoming: Record<string, unknown>) => MergeOutcome;
  /** Élément verrouillé : modification refusée sauf rôle autorisé, avec trace d'audit. */
  isLocked?: (row: DbRow) => boolean;
  /** Contrôle métier propre à l'entité (qui peut faire quoi, références dans un JSON…). */
  check?: (args: CheckArgs) => Promise<CheckRefusal | null>;
}

/**
 * Catalogue de l'entreprise (matériaux, fournisseurs) : tout rôle de terrain ajoute ce qui
 * manque ; seul le bureau modifie ou supprime ce qu'un autre a saisi.
 */
async function catalogCheck({ role, userId, op, before }: CheckArgs): Promise<CheckRefusal | null> {
  if (op === 'create' || canDecideMaterialRequest(role)) return null;
  return before?.createdBy === userId
    ? null
    : { code: 'forbidden', message: 'catalogue géré par le bureau' };
}

/** Demande de matériaux : transitions permises au rôle, et matériaux demandés existants. */
async function materialRequestCheck(args: CheckArgs): Promise<CheckRefusal | null> {
  const { db, companyId, role, op, before, data } = args;
  const refusal = materialRequestTransitionError(
    role,
    before ? { status: before.status as MaterialRequestStatus } : null,
    data,
    op,
  );
  if (refusal) return refusal;

  const items = data.items as readonly { materialId: string }[] | undefined;
  if (items) {
    const ids = [...new Set(items.map((item) => item.materialId))];
    const found = await db.material.count({
      where: { id: { in: ids }, companyId, deletedAt: null },
    });
    if (found !== ids.length) return { code: 'invalid_reference', message: 'items' };
  }
  return null;
}

/** Photo montrée au client : seul le bureau (patron, conducteur de travaux) la choisit. */
async function photoCheck({ role, data }: CheckArgs): Promise<CheckRefusal | null> {
  if ('clientVisible' in data && !canManageClientView(role)) {
    return { code: 'forbidden', message: 'photos du client choisies par le bureau' };
  }
  return null;
}

/** Quantité d'un relevé, ou `null` (relevé en %). */
function quantityOf(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

/** Texte du journal : les deux saisies sont gardées, l'une sous l'autre. */
function joinTexts(existing: unknown, incoming: unknown): string | null {
  const a = typeof existing === 'string' ? existing.trim() : '';
  const b = typeof incoming === 'string' ? incoming.trim() : '';
  if (!a) return b || null;
  if (!b || a === b || a.includes(b)) return a;
  return `${a}\n— ${b}`.slice(0, 4000);
}

const DAILY_REPORT_TEXTS = ['workDone', 'incidents', 'observations'] as const;

/** Réactive une affectation supprimée ; sinon ne change rien. */
const reviveOnly = (): MergeOutcome => ({ data: { deletedAt: null }, needsReview: false });

export const SERVER_ENTITIES: Record<SyncEntity, ServerEntityConfig> = {
  project: {
    model: 'project',
    dateOnlyFields: ['plannedStart', 'plannedEnd'],
    references: {},
  },
  lot: {
    model: 'lot',
    // Planning simple : dates prévues de début et de fin (étape 5).
    dateOnlyFields: ['plannedStart', 'plannedEnd'],
    references: { projectId: 'project' },
  },
  projectMember: {
    model: 'projectMember',
    dateOnlyFields: [],
    references: { projectId: 'project', userId: 'user' },
    naturalKey: ['projectId', 'userId'],
    merge: reviveOnly,
  },
  worker: {
    model: 'worker',
    dateOnlyFields: ['informedAt'],
    references: {},
  },
  projectWorker: {
    model: 'projectWorker',
    dateOnlyFields: [],
    references: { projectId: 'project', workerId: 'worker' },
    naturalKey: ['projectId', 'workerId'],
    merge: reviveOnly,
  },
  attendance: {
    model: 'attendance',
    dateOnlyFields: ['date'],
    serverFields: ['needsReview', 'validatedAt'],
    references: { projectId: 'project', workerId: 'worker', lotId: 'lot' },
    // Un seul pointage par ouvrier, par chantier et par jour.
    naturalKey: ['workerId', 'projectId', 'date'],
    /**
     * Fusion déterministe de deux pointages du même ouvrier, le même jour, sur le même chantier
     * (cas typique : deux chefs de chantier ont pointé hors ligne chacun de leur côté).
     * - la ligne arrivée en premier garde son identifiant ;
     * - le statut est celui de la dernière saisie arrivée ;
     * - les heures supplémentaires (et leur part de nuit) prennent le maximum (on ne perd jamais
     *   d'heures déclarées) ; la durée d'un retard aussi ;
     * - si les deux saisies différaient, la ligne est marquée « à vérifier ».
     */
    merge: (existing, incoming) => {
      const revived = existing.deletedAt !== null;
      const existingOvertime = Number(existing.overtimeHours);
      const incomingOvertime = Number(incoming.overtimeHours ?? 0);
      const existingNight = Number(existing.nightHours ?? 0);
      const incomingNight = Number(incoming.nightHours ?? 0);
      const existingLate = (existing.lateMinutes as number | null | undefined) ?? null;
      const incomingLate = (incoming.lateMinutes as number | null | undefined) ?? null;
      const differs =
        !revived &&
        (existing.status !== incoming.status ||
          existingOvertime !== incomingOvertime ||
          existingNight !== incomingNight ||
          existingLate !== incomingLate);
      const overtimeHours = revived
        ? incomingOvertime
        : Math.max(existingOvertime, incomingOvertime);
      return {
        data: {
          status: incoming.status,
          overtimeHours,
          // Les heures de nuit sont une part des heures supplémentaires : jamais au-delà.
          nightHours: Math.min(
            overtimeHours,
            revived ? incomingNight : Math.max(existingNight, incomingNight),
          ),
          // La durée du retard n'a de sens qu'avec le statut « retard » ; on garde la plus longue.
          lateMinutes:
            incoming.status !== 'retard'
              ? null
              : revived || existingLate === null
                ? incomingLate
                : Math.max(existingLate, incomingLate ?? 0),
          lotId: incoming.lotId ?? existing.lotId,
          deletedAt: null,
          needsReview: revived ? false : existing.needsReview === true || differs,
        },
        needsReview: differs,
      };
    },
    // Un pointage validé par le conducteur de travaux est verrouillé.
    isLocked: (row) => row.validatedAt != null,
  },
  dailyReport: {
    model: 'dailyReport',
    dateOnlyFields: ['date'],
    references: { projectId: 'project' },
    // Un journal par chantier et par jour.
    naturalKey: ['projectId', 'date'],
    /**
     * Deux journaux du même jour (deux téléphones hors ligne) : rien n'est perdu. Les textes sont
     * mis bout à bout, l'effectif garde le plus grand, la météo est celle de la dernière saisie.
     */
    merge: (existing, incoming) => {
      if (existing.deletedAt !== null) {
        return { data: { ...incoming, deletedAt: null }, needsReview: false };
      }
      const data: Record<string, unknown> = { deletedAt: null };
      for (const field of DAILY_REPORT_TEXTS) {
        if (field in incoming) data[field] = joinTexts(existing[field], incoming[field]);
      }
      if (incoming.weather != null) data.weather = incoming.weather;
      if (incoming.headcount != null) {
        data.headcount = Math.max(Number(existing.headcount ?? 0), Number(incoming.headcount));
      }
      const needsReview = DAILY_REPORT_TEXTS.some(
        (field) => !!existing[field] && !!incoming[field] && existing[field] !== incoming[field],
      );
      return { data, needsReview };
    },
  },
  photo: {
    model: 'photo',
    dateOnlyFields: [],
    dateTimeFields: ['takenAt'],
    // Arrivée du fichier : écrite par la route d'envoi, jamais par le téléphone.
    serverFields: ['uploadStatus'],
    references: { projectId: 'project', lotId: 'lot' },
    softReferences: { dailyReportId: 'dailyReport', punchItemId: 'punchItem' },
    check: photoCheck,
  },
  punchItem: {
    model: 'punchItem',
    dateOnlyFields: ['dueDate'],
    serverFields: ['resolvedAt'],
    references: { projectId: 'project', lotId: 'lot' },
    softReferences: { beforePhotoId: 'photo', afterPhotoId: 'photo' },
    // Heure de levée posée par le serveur ; effacée si la réserve est rouverte.
    derive: (before, data) => {
      if (!('status' in data)) return {};
      if (data.status === 'levee') {
        return before?.status === 'levee' ? {} : { resolvedAt: new Date() };
      }
      return { resolvedAt: null };
    },
  },
  progressEntry: {
    model: 'progressEntry',
    dateOnlyFields: ['date'],
    // Étape 7 : « à vérifier » et validation par le bureau, jamais écrits par le téléphone.
    serverFields: ['needsReview', 'validatedAt'],
    references: { projectId: 'project', lotId: 'lot' },
    // Un relevé par lot et par jour.
    naturalKey: ['lotId', 'date'],
    /**
     * Deux relevés du même lot le même jour : on garde le plus avancé (avancement cumulé), en %
     * comme en quantité. S'ils différaient, le relevé est « à vérifier » : le bureau le confirme
     * avant de pouvoir le valider (même règle que les pointages, hypothèse n° 10).
     */
    merge: (existing, incoming) => {
      const revived = existing.deletedAt !== null;
      const before = Number(existing.percent);
      const after = Number(incoming.percent);
      const quantityBefore = quantityOf(existing.quantity);
      const quantityAfter = quantityOf(incoming.quantity);
      const differs =
        !revived &&
        (before !== after || (quantityAfter !== null && quantityBefore !== quantityAfter));
      const quantity = revived
        ? quantityAfter
        : quantityAfter === null
          ? quantityBefore
          : quantityBefore === null
            ? quantityAfter
            : Math.max(quantityBefore, quantityAfter);
      return {
        data: {
          percent: revived ? after : Math.max(before, after),
          quantity,
          note: joinTexts(revived ? null : existing.note, incoming.note),
          deletedAt: null,
          needsReview: revived ? false : existing.needsReview === true || differs,
        },
        needsReview: differs,
      };
    },
    // Un relevé validé par le bureau est verrouillé (le bureau le corrige, avec trace d'audit).
    isLocked: (row) => row.validatedAt != null,
  },
  // Étape 6 : matériaux du chantier. Les colonnes de prix (prix indicatif, prix unitaire) ne
  // font partie d'aucun schéma : elles ne sont ni reçues ni envoyées.
  material: {
    model: 'material',
    dateOnlyFields: [],
    references: {},
    check: catalogCheck,
  },
  supplier: {
    model: 'supplier',
    dateOnlyFields: [],
    references: {},
    check: catalogCheck,
  },
  materialRequest: {
    model: 'materialRequest',
    dateOnlyFields: ['neededBy'],
    serverFields: ['decidedAt'],
    references: { projectId: 'project' },
    check: materialRequestCheck,
    // Heure de la décision du bureau ; effacée si la demande revient à « demandée ».
    derive: (before, data) => {
      if (!('status' in data) || data.status === before?.status) return {};
      if (data.status === 'validee' || data.status === 'refusee') return { decidedAt: new Date() };
      if (data.status === 'demandee') return { decidedAt: null };
      return {};
    },
  },
  stockMovement: {
    model: 'stockMovement',
    dateOnlyFields: ['date'],
    references: {
      projectId: 'project',
      materialId: 'material',
      supplierId: 'supplier',
      lotId: 'lot',
      materialRequestId: 'materialRequest',
    },
    softReferences: { voucherPhotoId: 'photo' },
  },
};
