import type {
  AttendanceRow,
  LotRow,
  MutationOp,
  ProjectMemberRow,
  ProjectRow,
  ProjectWorkerRow,
  RejectionCode,
  SyncEntity,
  WorkerRow,
} from '@chantier/shared';
import Dexie, { type Table } from 'dexie';

/**
 * Élément de la file d'attente locale (« outbox »).
 * Toute écriture faite sur le téléphone y est inscrite, dans la même transaction que la
 * donnée elle-même, puis envoyée au serveur dès que le réseau le permet.
 */
export interface OutboxEntry {
  /** Ordre local d'enregistrement (auto-incrémenté) : c'est l'ordre d'envoi. */
  localSeq?: number;
  mutationId: string;
  entity: SyncEntity;
  op: MutationOp;
  entityId: string;
  payload: Record<string, unknown>;
  baseSeq: number | null;
  clientTimestamp: string;
  /**
   * Heure d'entrée dans la file. Contrairement à `clientTimestamp`, elle ne bouge pas quand
   * des corrections sont regroupées : elle dit depuis combien de temps une saisie attend.
   * Absente sur les éléments créés par une version précédente de l'application.
   */
  queuedAt?: string;
  /**
   * pending : à envoyer.
   * error   : refusée définitivement par le serveur. Conservée et visible, jamais supprimée
   *           en silence.
   */
  status: 'pending' | 'error';
  /**
   * Date du premier envoi. Une mutation déjà partie ne doit plus JAMAIS être modifiée :
   * le serveur l'a peut-être appliquée même si sa réponse s'est perdue.
   */
  sentAt?: string;
  attempts: number;
  lastError?: { code: RejectionCode | 'network' | 'server'; message?: string };
}

export interface MetaEntry {
  key: string;
  value: unknown;
}

export interface LocalDbOptions {
  /** Implémentations IndexedDB de remplacement (tests sous Node). */
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof IDBKeyRange;
}

/** Base locale du téléphone (IndexedDB). */
export class LocalDb extends Dexie {
  project!: Table<ProjectRow, string>;
  lot!: Table<LotRow, string>;
  projectMember!: Table<ProjectMemberRow, string>;
  worker!: Table<WorkerRow, string>;
  projectWorker!: Table<ProjectWorkerRow, string>;
  attendance!: Table<AttendanceRow, string>;
  outbox!: Table<OutboxEntry, number>;
  meta!: Table<MetaEntry, string>;

  constructor(name = 'chantierfacile', options: LocalDbOptions = {}) {
    super(name, options);
    // Seuls les champs servant à FILTRER sont indexés ; les autres sont stockés tels quels.
    // Tout changement d'index passe par une nouvelle `version(n)` (migration Dexie).
    this.version(1).stores({
      project: 'id, status',
      lot: 'id, projectId',
      projectMember: 'id, projectId, userId',
      worker: 'id, name',
      projectWorker: 'id, projectId, workerId',
      attendance: 'id, [projectId+date], [workerId+projectId+date]',
      outbox: '++localSeq, &mutationId, status, [entity+entityId]',
      meta: 'key',
    });
  }

  /** Table d'une entité synchronisée, typée de façon générique pour le moteur. */
  entityTable(entity: SyncEntity): Table<Record<string, unknown> & { id: string }, string> {
    return this.table(entity);
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await this.meta.get(key))?.value as T | undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.meta.put({ key, value });
  }
}
