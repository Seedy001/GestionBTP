import type { SyncStatus } from '@chantier/sync-client';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSyncExternalStore } from 'react';
import { db, session, syncClient } from './runtime';
import type { SessionState } from './session';

export function useSession(): SessionState {
  return useSyncExternalStore(session.subscribe, session.getState);
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(syncClient.subscribe, syncClient.getStatus);
}

function subscribeOnline(listener: () => void): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine);
}

/** Nombre d'éléments en attente d'envoi et d'éléments refusés (mis à jour en direct). */
export function useOutboxCounts(): { pending: number; errors: number } {
  const counts = useLiveQuery(async () => ({
    pending: await db.outbox.where('status').equals('pending').count(),
    errors: await db.outbox.where('status').equals('error').count(),
  }));
  return counts ?? { pending: 0, errors: 0 };
}

export type SyncIndicatorState = 'synced' | 'syncing' | 'pending' | 'offline' | 'error';

/**
 * État affiché par l'indicateur de synchronisation, par ordre de priorité :
 * en cours → erreur (élément refusé ou serveur en panne) → hors ligne → en attente → à jour.
 */
export function useSyncIndicator(): { state: SyncIndicatorState; pending: number; errors: number } {
  const status = useSyncStatus();
  const online = useOnline();
  const { pending, errors } = useOutboxCounts();

  let state: SyncIndicatorState;
  if (status.phase === 'syncing') state = 'syncing';
  else if (errors > 0 || status.lastError === 'server') state = 'error';
  else if (!online || status.lastError === 'network') state = 'offline';
  else if (pending > 0) state = 'pending';
  else state = 'synced';

  return { state, pending, errors };
}
