import type { SyncEntity } from '@chantier/shared';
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
  'project' | 'lot' | 'projectMember' | 'worker' | 'projectWorker' | 'attendance' | 'user';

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

export interface ServerEntityConfig {
  model: Exclude<ModelKey, 'user'>;
  /** Champs « date sans heure » (AAAA-MM-JJ côté téléphone, DATE côté base). */
  dateOnlyFields: readonly string[];
  /** Champs gérés par le serveur mais visibles du téléphone (jamais modifiables par lui). */
  serverFields?: readonly string[];
  /** Références à vérifier : la ligne visée doit exister DANS LA MÊME ENTREPRISE. */
  references: Readonly<Record<string, ModelKey>>;
  /**
   * Clé métier unique. Si une création vise une clé déjà prise par une autre ligne
   * (doublon logique : deux téléphones ont saisi la même chose hors ligne), on fusionne.
   */
  naturalKey?: readonly string[];
  merge?: (existing: DbRow, incoming: Record<string, unknown>) => MergeOutcome;
  /** Élément verrouillé : modification refusée sauf rôle autorisé, avec trace d'audit. */
  isLocked?: (row: DbRow) => boolean;
}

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
    dateOnlyFields: [],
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
};
