import { formatDate, formatTime } from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, LogOut, RefreshCw, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import pkg from '../../../package.json';
import { Button, Card, ConfirmDialog, PageTitle } from '../../components/ui';
import { type TextScale, getTextScale, setTextScale, TEXT_SCALES } from '../../lib/textScale';
import { useOutboxCounts, useSession, useSyncStatus } from '../../sync/hooks';
import { db, session, syncClient } from '../../sync/runtime';

/** Export de secours de la file locale : partage (WhatsApp, e-mail) si possible, sinon téléchargement. */
async function exportOutbox(fileName: string): Promise<void> {
  const dump = await syncClient.exportOutbox();
  const file = new File([JSON.stringify(dump, null, 2)], fileName, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: fileName });
      return;
    } catch {
      // Partage annulé ou refusé : on propose le téléchargement.
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function SyncPanel() {
  const { t } = useTranslation();
  const status = useSyncStatus();
  const failed = useLiveQuery(() => db.outbox.where('status').equals('error').toArray()) ?? [];

  return (
    <Card>
      <h2 className="text-xl font-bold">{t('sync.panelTitle')}</h2>
      <p className="mt-1 text-base text-ink-soft">
        {status.lastSyncedAt
          ? t('sync.lastSynced', {
              date: formatDate(status.lastSyncedAt),
              time: formatTime(status.lastSyncedAt),
            })
          : t('sync.neverSynced')}
      </p>

      <div className="mt-3 grid gap-3">
        <Button
          icon={RefreshCw}
          onClick={() => void syncClient.sync()}
          disabled={status.phase === 'syncing'}
        >
          {status.phase === 'syncing' ? t('sync.syncing') : t('sync.force')}
        </Button>
        <Button
          variant="secondary"
          icon={Download}
          onClick={() =>
            void exportOutbox(t('sync.exportName', { date: new Date().toISOString().slice(0, 10) }))
          }
        >
          {t('sync.export')}
        </Button>
        <p className="-mt-1 text-sm text-muted">{t('sync.exportHelp')}</p>
      </div>

      {failed.length > 0 && (
        <div className="mt-4 border-t-2 border-line pt-4">
          <h3 className="text-lg font-bold text-danger">{t('sync.errorsTitle')}</h3>
          <p className="text-sm text-muted">{t('sync.errorsHelp')}</p>
          <ul className="mt-2 space-y-2">
            {failed.map((entry) => (
              <li key={entry.localSeq} className="rounded-xl bg-danger-soft p-3">
                <p className="text-base font-bold">
                  {t(`sync.ops.${entry.op}`)} · {t(`sync.entities.${entry.entity}`)}
                </p>
                <p className="text-sm text-ink-soft">
                  {formatDate(entry.clientTimestamp)} {formatTime(entry.clientTimestamp)} —{' '}
                  {t(`sync.reasons.${entry.lastError?.code ?? 'validation'}`)}
                </p>
                <Button
                  variant="secondary"
                  icon={RotateCcw}
                  className="mt-2"
                  onClick={() =>
                    void syncClient.retryFailed(entry.localSeq!).then(() => syncClient.sync())
                  }
                >
                  {t('sync.retryItem')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

export function MorePage() {
  const { t } = useTranslation();
  const { user } = useSession();
  const { pending, errors } = useOutboxCounts();
  const [scale, setScale] = useState<TextScale>(getTextScale);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const unsent = pending + errors;

  return (
    <>
      <PageTitle>{t('more.title')}</PageTitle>
      <div className="space-y-4">
        {user && (
          <Card>
            <h2 className="text-sm font-bold text-muted uppercase">{t('more.account')}</h2>
            <p className="mt-1 text-xl font-bold">{user.name}</p>
            <p className="text-base text-ink-soft">
              {t(`roles.${user.role}`)} · {user.phone}
            </p>
          </Card>
        )}

        <SyncPanel />

        <Card>
          <fieldset>
            <legend className="text-xl font-bold">{t('more.textSize')}</legend>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {(Object.keys(TEXT_SCALES) as TextScale[]).map((option) => (
                <label
                  key={option}
                  className={`flex min-h-14 cursor-pointer items-center justify-center rounded-xl border-2 px-2 text-center text-base font-bold has-focus-visible:outline-3 has-focus-visible:outline-ink ${
                    scale === option ? 'border-ink bg-ink text-white' : 'border-line bg-paper'
                  }`}
                >
                  <input
                    type="radio"
                    name="text-scale"
                    value={option}
                    checked={scale === option}
                    onChange={() => {
                      setTextScale(option);
                      setScale(option);
                    }}
                    className="sr-only"
                  />
                  {t(`more.textSizes.${option}`)}
                </label>
              ))}
            </div>
          </fieldset>
        </Card>

        <Button variant="secondary" icon={LogOut} onClick={() => setConfirmingLogout(true)}>
          {t('more.logout')}
        </Button>

        <p className="text-center text-sm text-muted">
          {t('more.version', { version: pkg.version })}
        </p>
      </div>

      {confirmingLogout && (
        <ConfirmDialog
          title={t('more.logoutConfirmTitle')}
          confirmLabel={t('more.logout')}
          cancelLabel={t('common.cancel')}
          onConfirm={() => void session.logout()}
          onCancel={() => setConfirmingLogout(false)}
        >
          <p>{t('more.logoutConfirmBody')}</p>
          {unsent > 0 && (
            <p className="font-bold text-danger">{t('more.logoutPending', { count: unsent })}</p>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
