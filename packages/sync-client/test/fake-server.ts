import type {
  Change,
  FetchRowsRequest,
  FetchRowsResponse,
  MutationResult,
  PullResponse,
  PushRequest,
  PushResponse,
  RejectionCode,
  SyncEntity,
} from '@chantier/shared';
import { type SyncTransport, TransportError } from '../src';

interface StoredRow {
  entity: SyncEntity;
  id: string;
  seq: number;
  deleted: boolean;
  data: Record<string, unknown>;
}

/**
 * Faux serveur en mémoire pour tester le moteur client seul.
 * Il respecte le protocole (idempotence par mutationId, curseur croissant) et sait simuler
 * des pannes. Les vraies règles serveur sont testées dans apps/api.
 */
export class FakeServer implements SyncTransport {
  readonly rows = new Map<string, StoredRow>();
  readonly seen = new Map<string, MutationResult>();
  /** Nombre de mutations réellement appliquées (hors rejeux). */
  appliedCount = 0;
  pushCalls = 0;
  private seq = 0;

  /** 'before' : la requête n'arrive pas. 'after' : le serveur applique mais la réponse se perd. */
  failNextPush: 'before' | 'after' | null = null;
  failNextPull = false;
  /** Refuse définitivement les mutations de cette entité. */
  rejectEntity: { entity: SyncEntity; code: RejectionCode } | null = null;
  /** Simule un doublon logique : la création de cet identifiant est fusionnée dans `into`. */
  mergeInto = new Map<string, string>();
  /** Empreinte du périmètre renvoyée par le pull (`undefined` : ancien serveur, sans empreinte). */
  scope: string | undefined = undefined;
  /** Lignes masquées au compte (hors de son périmètre). */
  hidden = new Set<string>();
  failNextFetch = false;
  /** Fichiers des photos reçus. */
  readonly files = new Map<string, { data: ArrayBuffer; type: string }>();
  failNextUpload: 'network' | 'server' | null = null;

  async push(request: PushRequest): Promise<PushResponse> {
    this.pushCalls += 1;
    if (this.failNextPush === 'before') {
      this.failNextPush = null;
      throw new TransportError('network');
    }

    const results = request.mutations.map((m): MutationResult => {
      const prior = this.seen.get(m.mutationId);
      if (prior) return prior;

      let result: MutationResult;
      if (this.rejectEntity?.entity === m.entity) {
        result = {
          mutationId: m.mutationId,
          status: 'rejected',
          error: { code: this.rejectEntity.code },
        };
      } else {
        const targetId = this.mergeInto.get(m.entityId) ?? m.entityId;
        const key = `${m.entity}:${targetId}`;
        const existing = this.rows.get(key);
        const seq = ++this.seq;
        this.appliedCount += 1;
        this.rows.set(key, {
          entity: m.entity,
          id: targetId,
          seq,
          deleted: m.op === 'delete',
          data: {
            ...existing?.data,
            ...m.payload,
            id: targetId,
            serverSeq: seq,
            deletedAt: m.op === 'delete' ? m.clientTimestamp : null,
          },
        });
        result =
          targetId === m.entityId
            ? { mutationId: m.mutationId, status: 'applied', serverSeq: seq }
            : { mutationId: m.mutationId, status: 'merged', canonicalId: targetId, serverSeq: seq };
      }
      this.seen.set(m.mutationId, result);
      return result;
    });

    if (this.failNextPush === 'after') {
      this.failNextPush = null;
      throw new TransportError('network');
    }
    return { results };
  }

  async pull(cursor: number, limit: number): Promise<PullResponse> {
    if (this.failNextPull) {
      this.failNextPull = false;
      throw new TransportError('network');
    }
    const all = [...this.rows.values()]
      .filter((r) => r.seq > cursor && !this.hidden.has(r.id))
      .sort((a, b) => a.seq - b.seq);
    const page = all.slice(0, limit);
    const changes: Change[] = page.map((r) => ({
      entity: r.entity,
      id: r.id,
      serverSeq: r.seq,
      deleted: r.deleted,
      data: r.data,
    }));
    const hasMore = all.length > limit;
    return {
      changes,
      nextCursor: hasMore ? page[page.length - 1]!.seq : this.seq,
      hasMore,
      ...(this.scope !== undefined ? { scope: this.scope } : {}),
    };
  }

  async fetchRows(request: FetchRowsRequest): Promise<FetchRowsResponse> {
    if (this.failNextFetch) {
      this.failNextFetch = false;
      throw new TransportError('network');
    }
    const changes: Change[] = [];
    for (const id of request.ids) {
      const row = this.rows.get(`${request.entity}:${id}`);
      if (!row || this.hidden.has(id)) continue;
      changes.push({
        entity: row.entity,
        id: row.id,
        serverSeq: row.seq,
        deleted: row.deleted,
        data: row.data,
      });
    }
    return { changes };
  }

  async uploadPhoto(id: string, data: ArrayBuffer, type: string): Promise<void> {
    if (this.failNextUpload) {
      const kind = this.failNextUpload;
      this.failNextUpload = null;
      throw new TransportError(kind);
    }
    if (!this.rows.has(`photo:${id}`)) throw new TransportError('server', 'not_found');
    this.files.set(id, { data, type });
    // Comme le vrai serveur : la fiche passe « envoyée », avec un nouveau numéro.
    this.remoteWrite('photo', id, { uploadStatus: 'envoyee' });
  }

  async downloadPhoto(id: string): Promise<{ data: ArrayBuffer; type: string }> {
    const file = this.files.get(id);
    if (!file) throw new TransportError('server', 'not_found');
    return file;
  }

  /** Écriture faite par « un autre téléphone ». */
  remoteWrite(entity: SyncEntity, id: string, data: Record<string, unknown>): void {
    const key = `${entity}:${id}`;
    const seq = ++this.seq;
    this.rows.set(key, {
      entity,
      id,
      seq,
      deleted: false,
      data: { ...this.rows.get(key)?.data, ...data, id, serverSeq: seq, deletedAt: null },
    });
  }
}
