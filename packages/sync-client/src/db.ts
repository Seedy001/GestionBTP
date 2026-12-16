import type {
  AttendanceRow,
  DailyReportRow,
  LotRow,
  MaterialRequestRow,
  MaterialRow,
  MutationOp,
  ProjectMemberRow,
  ProjectRow,
  PhotoRow,
  ProgressEntryRow,
  ProjectWorkerRow,
  PunchItemRow,
  RejectionCode,
  StockMovementRow,
  SupplierRow,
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

/**
 * Fichier d'une photo, gardé sur le téléphone.
 * - uploaded = 0 : prise sur ce téléphone, pas encore envoyée. Jamais supprimée avant l'envoi.
 * - uploaded = 1 : envoyée, ou téléchargée pour l'affichage (cache, peut être vidé).
 * Stockée en ArrayBuffer (plus fiable que Blob dans IndexedDB sur les vieux téléphones).
 */
export interface PhotoFileEntry {
  /** Identifiant de la photo (photo.id). */
  id: string;
  data: ArrayBuffer;
  type: string;
  uploaded: 0 | 1;
  storedAt: string;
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
  dailyReport!: Table<DailyReportRow, string>;
  photo!: Table<PhotoRow, string>;
  punchItem!: Table<PunchItemRow, string>;
  progressEntry!: Table<ProgressEntryRow, string>;
  material!: Table<MaterialRow, string>;
  supplier!: Table<SupplierRow, string>;
  materialRequest!: Table<MaterialRequestRow, string>;
  stockMovement!: Table<StockMovementRow, string>;
  photoFile!: Table<PhotoFileEntry, string>;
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
    // Étape 5 : journal du jour, photos (fiches et fichiers), réserves, relevés d'avancement.
    this.version(2).stores({
      dailyReport: 'id, [projectId+date]',
      photo: 'id, projectId, dailyReportId, punchItemId',
      punchItem: 'id, projectId, status',
      progressEntry: 'id, projectId, lotId',
      photoFile: 'id, uploaded, storedAt',
    });
    // Étape 6 : catalogue des matériaux et fournisseurs, demandes, mouvements de stock.
    this.version(3).stores({
      material: 'id, name',
      supplier: 'id, name',
      materialRequest: 'id, projectId, status',
      stockMovement: 'id, projectId, materialId, materialRequestId',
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
