import { AlertTriangle, Check, CloudOff, RefreshCw, UploadCloud } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { type SyncIndicatorState, useSyncIndicator } from '../sync/hooks';
import { syncClient } from '../sync/runtime';

const STYLES: Record<SyncIndicatorState, string> = {
  synced: 'bg-ok text-white',
  syncing: 'bg-ink-soft text-white',
  pending: 'bg-signal text-ink',
  offline: 'bg-signal text-ink',
  error: 'bg-danger text-white',
};

/**
 * Indicateur de synchronisation, toujours visible en haut de l'écran.
 * Un appui lance une synchronisation (« Forcer la synchronisation »).
 */
export function SyncIndicator() {
  const { t } = useTranslation();
  const { state, pending } = useSyncIndicator();

  const label =
    state === 'synced'
      ? t('sync.synced')
      : state === 'syncing'
        ? t('sync.syncing')
        : state === 'error'
          ? t('sync.error')
          : state === 'offline'
            ? pending > 0
              ? t('sync.offlinePending', { count: pending })
              : t('sync.offline')
            : t('sync.pending', { count: pending });

  const Icon =
    state === 'synced'
      ? Check
      : state === 'syncing'
        ? RefreshCw
        : state === 'error'
          ? AlertTriangle
          : state === 'offline'
            ? CloudOff
            : UploadCloud;

  return (
    <button
      type="button"
      onClick={() => void syncClient.sync()}
      disabled={state === 'syncing'}
      data-testid="sync-indicator"
      data-state={state}
      className={`on-dark flex min-h-12 w-full items-center justify-center gap-2 px-4 py-2 text-base font-semibold ${STYLES[state]}`}
    >
      <Icon
        aria-hidden="true"
        className={`size-5 shrink-0 ${state === 'syncing' ? 'animate-spin' : ''}`}
        strokeWidth={2.5}
      />
      {/* Annoncé aux lecteurs d'écran à chaque changement d'état. */}
      <span role="status" aria-live="polite">
        {label}
      </span>
    </button>
  );
}
