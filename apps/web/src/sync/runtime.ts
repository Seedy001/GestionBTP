import {
  type FetchRowsRequest,
  type FetchRowsResponse,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  fetchRowsResponseSchema,
  pullResponseSchema,
  pushResponseSchema,
} from '@chantier/shared';
import { type SyncTransport, LocalDb, SyncClient, TransportError } from '@chantier/sync-client';
import { liveQuery } from 'dexie';
import { SessionStore } from './session';

/** Base locale, session et moteur de synchronisation : une seule instance pour toute l'application. */
export const db = new LocalDb();
export const session = new SessionStore();

/** Transport HTTP du moteur : valide les réponses (zod) et classe les erreurs. */
class HttpTransport implements SyncTransport {
  constructor(private readonly deviceId: () => Promise<string>) {}

  private async call(path: string, init: RequestInit): Promise<unknown> {
    const response = await session.fetch(path, init, await this.deviceId());
    if (response.status === 403) throw new TransportError('auth', 'accès refusé');
    if (!response.ok) throw new TransportError('server', `HTTP ${response.status}`);
    return response.json();
  }

  async push(request: PushRequest): Promise<PushResponse> {
    const body = await this.call('/sync/push', { method: 'POST', body: JSON.stringify(request) });
    return pushResponseSchema.parse(body);
  }

  async pull(cursor: number, limit: number): Promise<PullResponse> {
    const body = await this.call(`/sync/pull?cursor=${cursor}&limit=${limit}`, { method: 'GET' });
    return pullResponseSchema.parse(body);
  }

  async fetchRows(request: FetchRowsRequest): Promise<FetchRowsResponse> {
    const body = await this.call('/sync/fetch', { method: 'POST', body: JSON.stringify(request) });
    return fetchRowsResponseSchema.parse(body);
  }

  /** Envoi du fichier d'une photo (la fiche est déjà sur le serveur). */
  async uploadPhoto(id: string, data: ArrayBuffer, type: string): Promise<void> {
    const response = await session.fetch(
      `/photos/${id}/file`,
      { method: 'PUT', body: data, headers: { 'Content-Type': type } },
      await this.deviceId(),
    );
    if (response.status === 403) throw new TransportError('auth', 'accès refusé');
    if (!response.ok) throw new TransportError('server', `HTTP ${response.status}`);
  }

  async downloadPhoto(id: string): Promise<{ data: ArrayBuffer; type: string }> {
    const response = await session.fetch(
      `/photos/${id}/file`,
      { method: 'GET' },
      await this.deviceId(),
    );
    if (!response.ok) throw new TransportError('server', `HTTP ${response.status}`);
    return {
      data: await response.arrayBuffer(),
      type: response.headers.get('Content-Type') ?? 'image/jpeg',
    };
  }
}

export const syncClient: SyncClient = new SyncClient(
  db,
  new HttpTransport(() => syncClient.deviceId()),
);

const BASE_DELAY_MS = 5_000;
const MAX_DELAY_MS = 5 * 60_000;
const PERIODIC_MS = 2 * 60_000;
const AFTER_WRITE_MS = 1_200;

/**
 * Synchronisation automatique.
 * Déclencheurs : retour du réseau, retour au premier plan, nouvelle saisie, et un passage
 * périodique tant que l'application est visible. Après un échec, les essais s'espacent
 * (5 s, 10 s, 20 s… jusqu'à 5 min) pour ménager la batterie et le forfait.
 */
export function startAutoSync(): () => void {
  let delay = BASE_DELAY_MS;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let writeTimer: ReturnType<typeof setTimeout> | undefined;
  let lastPending = 0;

  const run = async () => {
    clearTimeout(retryTimer);
    if (!navigator.onLine || session.getState().status !== 'authenticated') return;
    await syncClient.sync();
    const { lastError } = syncClient.getStatus();
    if (lastError === 'network' || lastError === 'server') {
      retryTimer = setTimeout(() => void run(), delay);
      delay = Math.min(delay * 2, MAX_DELAY_MS);
    } else {
      delay = BASE_DELAY_MS;
    }
  };

  const onOnline = () => {
    delay = BASE_DELAY_MS;
    void run();
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') void run();
  };

  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  const periodic = setInterval(() => {
    if (document.visibilityState === 'visible') void run();
  }, PERIODIC_MS);

  // Une nouvelle saisie part peu après, le temps de regrouper une série d'appuis.
  const outboxWatch = liveQuery(() =>
    db.outbox.where('status').equals('pending').count(),
  ).subscribe((pending) => {
    if (pending > lastPending) {
      clearTimeout(writeTimer);
      writeTimer = setTimeout(() => void run(), AFTER_WRITE_MS);
    }
    lastPending = pending;
  });

  const sessionWatch = session.subscribe(() => {
    if (session.getState().status === 'authenticated') void run();
  });

  void syncClient.init().then(run);

  return () => {
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisible);
    clearInterval(periodic);
    clearTimeout(retryTimer);
    clearTimeout(writeTimer);
    outboxWatch.unsubscribe();
    sessionWatch();
  };
}
