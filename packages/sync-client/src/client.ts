import {
  type Change,
  type EntityRowMap,
  type Mutation,
  type MutationResult,
  type RowMeta,
  type SyncEntity,
  DEFAULT_PULL_LIMIT,
  ENTITY_DEFINITIONS,
  SYNC_ENTITIES,
  uuidv7,
} from '@chantier/shared';
import type { LocalDb, OutboxEntry } from './db';
import {
  type SyncTransport,
  type TransportErrorKind,
  toTransportError,
  TransportError,
} from './transport';

/** Champs fournis par l'application à la création (sans les colonnes techniques). */
export type CreateInput<E extends SyncEntity> = Omit<
  EntityRowMap[E],
  keyof RowMeta | 'needsReview' | 'validatedAt'
>;

export interface SyncStatus {
  phase: 'idle' | 'syncing';
  /** Dernier échec de synchronisation ; `null` si la dernière tentative a réussi. */
  lastError: TransportErrorKind | null;
  lastSyncedAt: string | null;
}

export interface SyncReport {
  /** Mutations acceptées par le serveur (appliquées ou fusionnées). */
  pushed: number;
  merged: number;
  rejected: number;
  /** Changements reçus du serveur. */
  pulled: number;
  /** Fichiers de photos envoyés. */
  photosUploaded: number;
}

export interface SyncClientOptions {
  /** Mutations par requête : volontairement petit pour passer sur une 3G instable. */
  pushBatchSize?: number;
  pullLimit?: number;
  now?: () => Date;
}

/** Levée quand on tente de changer de compte alors que des saisies ne sont pas encore envoyées. */
export class PendingDataError extends Error {
  constructor(public readonly pending: number) {
    super(`${pending} élément(s) non synchronisé(s) appartiennent à un autre compte`);
    this.name = 'PendingDataError';
  }
}

const META_CURSOR = 'cursor';
const META_DEVICE = 'deviceId';
const META_USER = 'userId';
const META_LAST_SYNC = 'lastSyncedAt';
const META_SCOPE = 'scope';

/** Photos déjà envoyées gardées en cache pour l'affichage hors ligne (les plus récentes). */
export const PHOTO_CACHE_LIMIT = 150;

/** Au-delà, une saisie qui attend l'envoi est signalée : le téléphone doit retrouver du réseau. */
export const PENDING_ALERT_MS = 24 * 60 * 60 * 1000;

/**
 * Moteur offline-first.
 *
 * Écriture : la donnée ET sa mutation sont enregistrées ensemble dans IndexedDB (une seule
 * transaction). L'écran se met à jour tout de suite ; le réseau n'intervient jamais ici.
 *
 * Synchronisation : PUSH des mutations dans l'ordre, puis PULL des changements du serveur.
 * En cas d'échec, rien n'est supprimé : tout reste en local et repartira au prochain essai.
 */
export class SyncClient {
  private running: Promise<SyncReport> | null = null;
  private readonly listeners = new Set<(status: SyncStatus) => void>();
  private status: SyncStatus = { phase: 'idle', lastError: null, lastSyncedAt: null };
  private readonly pushBatchSize: number;
  private readonly pullLimit: number;
  private readonly now: () => Date;

  constructor(
    readonly db: LocalDb,
    private readonly transport: SyncTransport,
    options: SyncClientOptions = {},
  ) {
    this.pushBatchSize = options.pushBatchSize ?? 25;
    this.pullLimit = options.pullLimit ?? DEFAULT_PULL_LIMIT;
    this.now = options.now ?? (() => new Date());
  }

  // -------------------------------------------------------------------------
  // État observable (indicateur de synchronisation)
  // -------------------------------------------------------------------------

  getStatus = (): SyncStatus => this.status;

  subscribe = (listener: (status: SyncStatus) => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private setStatus(patch: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const listener of this.listeners) listener(this.status);
  }

  /** Recharge l'état persistant (à appeler une fois au démarrage). */
  async init(): Promise<void> {
    const lastSyncedAt = (await this.db.getMeta<string>(META_LAST_SYNC)) ?? null;
    this.setStatus({ lastSyncedAt });
  }

  // -------------------------------------------------------------------------
  // Identité de l'appareil et du compte
  // -------------------------------------------------------------------------

  async deviceId(): Promise<string> {
    const existing = await this.db.getMeta<string>(META_DEVICE);
    if (existing) return existing;
    const created = uuidv7();
    await this.db.setMeta(META_DEVICE, created);
    return created;
  }

  /**
   * Rattache la base locale à un compte.
   * - Même compte qu'avant : rien ne change.
   * - Autre compte et file vide : la base locale est vidée puis resynchronisée (les droits,
   *   donc les données visibles, dépendent du compte).
   * - Autre compte et saisies en attente : refus (PendingDataError). On ne supprime jamais des
   *   saisies non envoyées, et on ne les envoie pas sous l'identité de quelqu'un d'autre.
   */
  async bindUser(userId: string): Promise<'same' | 'wiped'> {
    const current = await this.db.getMeta<string>(META_USER);
    if (current === userId) return 'same';
    if (current) {
      const pending =
        (await this.db.outbox.count()) +
        (await this.db.photoFile.where('uploaded').equals(0).count());
      if (pending > 0) throw new PendingDataError(pending);
    }
    await this.db.transaction('rw', this.db.tables, async () => {
      for (const entity of SYNC_ENTITIES) await this.db.entityTable(entity).clear();
      await this.db.photoFile.clear();
      await this.db.meta.delete(META_CURSOR);
      await this.db.meta.delete(META_LAST_SYNC);
      await this.db.meta.delete(META_SCOPE);
      await this.db.setMeta(META_USER, userId);
    });
    this.setStatus({ lastSyncedAt: null, lastError: null });
    return current ? 'wiped' : 'same';
  }

  // -------------------------------------------------------------------------
  // Écritures locales
  // -------------------------------------------------------------------------

  /** Crée une ligne en local et l'inscrit dans la file d'envoi. Renvoie son identifiant. */
  async create<E extends SyncEntity>(
    entity: E,
    input: CreateInput<E>,
    options: { id?: string } = {},
  ): Promise<string> {
    // Validation à la frontière : une donnée invalide n'entre jamais dans la file.
    const payload = ENTITY_DEFINITIONS[entity].create.parse(input);
    const id = options.id ?? uuidv7();
    const timestamp = this.now().toISOString();
    const createdBy = (await this.db.getMeta<string>(META_USER)) ?? null;

    await this.db.transaction('rw', [this.db.entityTable(entity), this.db.outbox], async () => {
      await this.db.entityTable(entity).put({
        ...payload,
        id,
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null,
        createdBy,
        serverSeq: null,
      });
      await this.enqueue({ entity, op: 'create', entityId: id, payload, baseSeq: null }, timestamp);
    });
    return id;
  }

  /**
   * Enregistre une photo prise sur le téléphone : sa fiche (synchronisée comme le reste) et son
   * fichier (envoyé à part, une fois la fiche acceptée par le serveur), dans une seule transaction.
   */
  async addPhoto(
    input: CreateInput<'photo'>,
    file: { data: ArrayBuffer; type: string },
    options: { id?: string } = {},
  ): Promise<string> {
    const id = options.id ?? uuidv7();
    await this.db.transaction(
      'rw',
      [this.db.photo, this.db.photoFile, this.db.outbox, this.db.meta],
      async () => {
        await this.create('photo', input, { id });
        await this.db.photoFile.put({
          id,
          data: file.data,
          type: file.type,
          uploaded: 0,
          storedAt: this.now().toISOString(),
        });
      },
    );
    return id;
  }

  /**
   * Fichier d'une photo : celui du téléphone s'il est là, sinon téléchargé puis gardé en cache.
   * Renvoie null hors ligne ou si le fichier n'est pas encore arrivé sur le serveur.
   */
  async photoFile(id: string): Promise<{ data: ArrayBuffer; type: string } | null> {
    const local = await this.db.photoFile.get(id);
    if (local) return { data: local.data, type: local.type };
    if (!this.transport.downloadPhoto) return null;
    try {
      const file = await this.transport.downloadPhoto(id);
      await this.db.photoFile.put({
        id,
        ...file,
        uploaded: 1,
        storedAt: this.now().toISOString(),
      });
      return file;
    } catch {
      return null;
    }
  }

  /** Nombre de photos prises ici et pas encore envoyées. */
  async pendingPhotoCount(): Promise<number> {
    return this.db.photoFile.where('uploaded').equals(0).count();
  }

  /** Modifie une ligne : seuls les champs fournis sont changés (et envoyés). */
  async update<E extends SyncEntity>(
    entity: E,
    id: string,
    changes: Partial<CreateInput<E>>,
  ): Promise<void> {
    const schema = ENTITY_DEFINITIONS[entity].patch;
    if (!schema) throw new Error(`L'entité « ${entity} » n'est pas modifiable`);
    const patch = schema.parse(changes);
    const timestamp = this.now().toISOString();

    await this.db.transaction('rw', [this.db.entityTable(entity), this.db.outbox], async () => {
      const table = this.db.entityTable(entity);
      const row = await table.get(id);
      if (!row) throw new Error(`Ligne introuvable : ${entity} ${id}`);
      await table.put({ ...row, ...patch, updatedAt: timestamp });

      // Regroupement : tant que la dernière mutation de cette ligne n'est jamais partie, on y
      // ajoute les nouveaux champs au lieu d'empiler (moins de données à envoyer en 3G).
      // Interdit dès qu'elle a été envoyée une fois : voir OutboxEntry.sentAt.
      const last = await this.db.outbox.where('[entity+entityId]').equals([entity, id]).last();
      if (last && last.status === 'pending' && !last.sentAt && last.op !== 'delete') {
        await this.db.outbox.update(last.localSeq!, {
          payload: { ...last.payload, ...patch },
          clientTimestamp: timestamp,
        });
        return;
      }
      const baseSeq = typeof row.serverSeq === 'number' ? row.serverSeq : null;
      await this.enqueue(
        { entity, op: 'update', entityId: id, payload: patch, baseSeq },
        timestamp,
      );
    });
  }

  /** Suppression logique : la ligne est masquée en local et la suppression part au serveur. */
  async remove(entity: SyncEntity, id: string): Promise<void> {
    const timestamp = this.now().toISOString();
    await this.db.transaction('rw', [this.db.entityTable(entity), this.db.outbox], async () => {
      const table = this.db.entityTable(entity);
      const row = await table.get(id);
      if (!row) return;
      await table.put({ ...row, deletedAt: timestamp, updatedAt: timestamp });
      const baseSeq = typeof row.serverSeq === 'number' ? row.serverSeq : null;
      await this.enqueue({ entity, op: 'delete', entityId: id, payload: {}, baseSeq }, timestamp);
    });
  }

  private async enqueue(
    mutation: Pick<Mutation, 'entity' | 'op' | 'entityId' | 'payload' | 'baseSeq'>,
    timestamp: string,
  ): Promise<void> {
    await this.db.outbox.add({
      ...mutation,
      mutationId: uuidv7(),
      clientTimestamp: timestamp,
      queuedAt: timestamp,
      status: 'pending',
      attempts: 0,
    });
  }

  // -------------------------------------------------------------------------
  // Synchronisation
  // -------------------------------------------------------------------------

  /**
   * Lance une synchronisation complète (push puis pull).
   * Un seul passage à la fois : les appels simultanés partagent le passage en cours.
   * Ne lève jamais d'exception : l'échec est porté par `status.lastError`.
   */
  sync(): Promise<SyncReport> {
    this.running ??= this.runExclusive().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Un seul onglet synchronise à la fois (Web Locks), quand le navigateur le permet. */
  private async runExclusive(): Promise<SyncReport> {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (!locks) return this.runSync();
    return locks.request('chantierfacile-sync', () => this.runSync());
  }

  private async runSync(): Promise<SyncReport> {
    const report: SyncReport = { pushed: 0, merged: 0, rejected: 0, pulled: 0, photosUploaded: 0 };
    this.setStatus({ phase: 'syncing' });
    try {
      await this.pushAll(report);
      await this.pullAll(report);
      await this.uploadPhotos(report);
      const lastSyncedAt = this.now().toISOString();
      await this.db.setMeta(META_LAST_SYNC, lastSyncedAt);
      this.setStatus({ phase: 'idle', lastError: null, lastSyncedAt });
    } catch (error) {
      // Rien n'est perdu : les mutations non confirmées restent dans la file.
      this.setStatus({ phase: 'idle', lastError: toTransportError(error).kind });
    }
    return report;
  }

  private async pushAll(report: SyncReport): Promise<void> {
    const deviceId = await this.deviceId();

    for (;;) {
      // L'index « status » est trié par (status, localSeq) : on obtient l'ordre de saisie.
      const batch = await this.db.outbox
        .where('status')
        .equals('pending')
        .limit(this.pushBatchSize)
        .toArray();
      if (batch.length === 0) return;

      // Marquées « envoyées » AVANT l'appel réseau : à partir d'ici, elles sont figées.
      const sentAt = this.now().toISOString();
      await this.db.outbox
        .where('localSeq')
        .anyOf(batch.map((entry) => entry.localSeq!))
        .modify((entry) => {
          entry.sentAt ??= sentAt;
          entry.attempts += 1;
        });

      let results: MutationResult[];
      try {
        const response = await this.transport.push({
          deviceId,
          mutations: batch.map(
            ({ mutationId, entity, op, entityId, payload, baseSeq, clientTimestamp }) => ({
              mutationId,
              entity,
              op,
              entityId,
              payload,
              baseSeq,
              clientTimestamp,
            }),
          ),
        });
        results = response.results;
      } catch (error) {
        const failure = toTransportError(error);
        if (failure.kind !== 'auth') {
          await this.db.outbox
            .where('localSeq')
            .anyOf(batch.map((entry) => entry.localSeq!))
            .modify((entry) => {
              entry.lastError = { code: failure.kind as 'network' | 'server' };
            });
        }
        throw failure;
      }

      await this.db.transaction('rw', this.db.tables, async () => {
        for (const result of results) {
          const entry = batch.find((candidate) => candidate.mutationId === result.mutationId);
          if (entry) await this.settle(entry, result, report);
        }
      });

      // Le serveur s'est arrêté en cours de lot (erreur passagère) : on réessaiera plus tard,
      // sans jamais envoyer la suite avant ce qui précède.
      if (results.length < batch.length) {
        throw new TransportError('server', 'lot partiellement traité');
      }
    }
  }

  /** Prend acte du résultat d'une mutation. */
  private async settle(
    entry: OutboxEntry,
    result: MutationResult,
    report: SyncReport,
  ): Promise<void> {
    if (result.status === 'rejected') {
      // Refus définitif : on garde la saisie, avec un motif lisible. Jamais de suppression muette.
      await this.db.outbox.update(entry.localSeq!, {
        status: 'error',
        lastError: result.error ?? { code: 'validation' },
      });
      report.rejected += 1;
      return;
    }

    await this.db.outbox.delete(entry.localSeq!);
    report.pushed += 1;
    if (result.status === 'merged') report.merged += 1;

    // Le serveur a conservé une autre ligne (doublon logique) : la copie locale disparaît — la
    // ligne conservée arrive au prochain pull — et les mutations en attente sont redirigées.
    const canonicalId = result.canonicalId;
    if (canonicalId && canonicalId !== entry.entityId) {
      await this.db.entityTable(entry.entity).delete(entry.entityId);
      await this.db.outbox
        .where('[entity+entityId]')
        .equals([entry.entity, entry.entityId])
        .modify({ entityId: canonicalId });
    }
  }

  /**
   * Envoie les fichiers des photos prises ici, une par une (une photo à la fois en 3G).
   * Une photo n'est envoyée qu'une fois sa fiche acceptée par le serveur ; tant que ce n'est pas
   * le cas (hors ligne, fiche refusée), le fichier reste sur le téléphone.
   */
  private async uploadPhotos(report: SyncReport): Promise<void> {
    const upload = this.transport.uploadPhoto?.bind(this.transport);
    if (upload) {
      const waiting = await this.db.photoFile.where('uploaded').equals(0).toArray();
      for (const file of waiting) {
        const row = await this.db.photo.get(file.id);
        if (!row) {
          // Fiche fusionnée ou disparue sans saisie en attente : plus rien à envoyer.
          const queued = await this.db.outbox
            .where('[entity+entityId]')
            .equals(['photo', file.id])
            .count();
          if (queued === 0) await this.db.photoFile.delete(file.id);
          continue;
        }
        if (row.deletedAt || row.uploadStatus === 'envoyee') {
          await this.db.photoFile.update(file.id, { uploaded: 1 });
          continue;
        }
        if (row.serverSeq === null) continue; // fiche pas encore acceptée
        try {
          await upload(file.id, file.data, file.type);
        } catch (error) {
          const failure = toTransportError(error);
          if (failure.kind === 'server') continue; // on réessaiera au prochain passage
          throw failure;
        }
        await this.db.photoFile.update(file.id, { uploaded: 1 });
        report.photosUploaded += 1;
      }
    }
    await this.prunePhotoCache();
  }

  /** Vide le cache des photos déjà envoyées au-delà de PHOTO_CACHE_LIMIT (les plus anciennes). */
  private async prunePhotoCache(): Promise<void> {
    const cached = await this.db.photoFile.where('uploaded').equals(1).count();
    if (cached <= PHOTO_CACHE_LIMIT) return;
    const oldest = await this.db.photoFile
      .orderBy('storedAt')
      .filter((file) => file.uploaded === 1)
      .limit(cached - PHOTO_CACHE_LIMIT)
      .primaryKeys();
    await this.db.photoFile.bulkDelete(oldest);
  }

  private async pullAll(report: SyncReport): Promise<void> {
    let cursor = (await this.db.getMeta<number>(META_CURSOR)) ?? 0;
    let knownScope = await this.db.getMeta<string>(META_SCOPE);
    for (;;) {
      const page = await this.transport.pull(cursor, this.pullLimit);

      // Le périmètre du compte a changé (nouvelle affectation à un chantier, affectation
      // retirée) : des lignes anciennes, donc sous le curseur, sont entrées ou sorties.
      // On repart de zéro, sans jamais toucher aux saisies pas encore confirmées.
      if (page.scope !== undefined && page.scope !== knownScope && cursor > 0) {
        await this.resetForScope(page.scope);
        knownScope = page.scope;
        cursor = 0;
        continue;
      }

      // Les lignes de la page et le nouveau curseur sont enregistrés ensemble : si l'application
      // est fermée au milieu, on reprendra exactement où on en était.
      await this.db.transaction('rw', this.db.tables, async () => {
        for (const change of page.changes) await this.applyChange(change);
        await this.db.setMeta(META_CURSOR, page.nextCursor);
        if (page.scope !== undefined) await this.db.setMeta(META_SCOPE, page.scope);
      });
      if (page.scope !== undefined) knownScope = page.scope;
      report.pulled += page.changes.length;
      cursor = page.nextCursor;
      if (!page.hasMore) return;
    }
  }

  /**
   * Vide les données reçues du serveur pour les recevoir à nouveau depuis le début.
   * Les lignes qui ont une saisie dans la file (en attente ou refusée) sont gardées.
   */
  private async resetForScope(scope: string): Promise<void> {
    await this.db.transaction('rw', this.db.tables, async () => {
      const queued = await this.db.outbox.toArray();
      const keep = new Set(queued.map((entry) => `${entry.entity}:${entry.entityId}`));
      for (const entity of SYNC_ENTITIES) {
        const table = this.db.entityTable(entity);
        const ids = (await table.toCollection().primaryKeys()) as string[];
        await table.bulkDelete(ids.filter((id) => !keep.has(`${entity}:${id}`)));
      }
      // Fichiers en cache des photos sorties du périmètre (jamais ceux pas encore envoyés).
      const cached = (await this.db.photoFile
        .where('uploaded')
        .equals(1)
        .primaryKeys()) as string[];
      await this.db.photoFile.bulkDelete(cached.filter((id) => !keep.has(`photo:${id}`)));
      await this.db.setMeta(META_CURSOR, 0);
      await this.db.setMeta(META_SCOPE, scope);
    });
  }

  /**
   * Applique un changement venu du serveur SANS écraser les saisies locales en attente :
   * on part de la version serveur, puis on rejoue par-dessus les mutations pas encore confirmées.
   */
  private async applyChange(change: Change): Promise<void> {
    const table = this.db.entityTable(change.entity);
    const pending = await this.db.outbox
      .where('[entity+entityId]')
      .equals([change.entity, change.id])
      .filter((entry) => entry.status === 'pending')
      .sortBy('localSeq');

    if (change.deleted && pending.length === 0) {
      await table.delete(change.id);
      return;
    }

    const row: Record<string, unknown> & { id: string } = { ...change.data, id: change.id };
    for (const entry of pending) {
      if (entry.op === 'delete') {
        row.deletedAt = entry.clientTimestamp;
      } else {
        Object.assign(row, entry.payload);
      }
      row.updatedAt = entry.clientTimestamp;
    }
    await table.put(row);
  }

  // -------------------------------------------------------------------------
  // Support : erreurs et export de secours
  // -------------------------------------------------------------------------

  /**
   * Renvoie une mutation refusée (après correction de la cause : droits rendus, chantier
   * recréé…). Elle repart avec un nouvel identifiant : l'ancien est mémorisé « refusé » côté
   * serveur.
   */
  async retryFailed(localSeq: number): Promise<void> {
    await this.db.outbox.update(localSeq, {
      status: 'pending',
      mutationId: uuidv7(),
      sentAt: undefined,
      lastError: undefined,
    });
  }

  /**
   * Annule une modification refusée : la saisie quitte la file et la ligne revient à la
   * version du serveur. Si le serveur n'a pas (ou plus) cette ligne, elle disparaît du
   * téléphone avec les autres saisies qui la visent (elles seraient refusées à leur tour).
   *
   * Demande le réseau (la version serveur est relue) : lève une TransportError sinon,
   * sans rien changer.
   */
  async discardFailed(localSeq: number): Promise<void> {
    const entry = await this.db.outbox.get(localSeq);
    if (!entry || entry.status !== 'error') return;

    let server: Change | undefined;
    try {
      const { changes } = await this.transport.fetchRows({
        entity: entry.entity,
        ids: [entry.entityId],
      });
      server = changes.find((change) => change.id === entry.entityId);
    } catch (error) {
      throw toTransportError(error);
    }

    await this.db.transaction('rw', this.db.tables, async () => {
      const table = this.db.entityTable(entry.entity);
      if (!server) {
        await this.db.outbox
          .where('[entity+entityId]')
          .equals([entry.entity, entry.entityId])
          .delete();
        await table.delete(entry.entityId);
        return;
      }
      await this.db.outbox.delete(localSeq);
      // Version serveur, puis les saisies encore en attente rejouées par-dessus.
      await this.applyChange(server);
    });
  }

  /**
   * Heure d'entrée dans la file de la plus ancienne saisie pas encore envoyée, ou `null`.
   * Au-delà de PENDING_ALERT_MS, l'application prévient l'utilisateur.
   */
  async oldestPendingAt(): Promise<string | null> {
    const oldest = await this.db.outbox.where('status').equals('pending').first();
    return oldest ? (oldest.queuedAt ?? oldest.clientTimestamp) : null;
  }

  /** Export JSON de la file locale, à transmettre au support en cas de problème. */
  async exportOutbox(): Promise<{
    exportedAt: string;
    deviceId: string;
    userId: string | null;
    cursor: number;
    outbox: OutboxEntry[];
  }> {
    return {
      exportedAt: this.now().toISOString(),
      deviceId: await this.deviceId(),
      userId: (await this.db.getMeta<string>(META_USER)) ?? null,
      cursor: (await this.db.getMeta<number>(META_CURSOR)) ?? 0,
      outbox: await this.db.outbox.orderBy('localSeq').toArray(),
    };
  }
}
