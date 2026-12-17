import {
  type Role,
  ENTITY_DEFINITIONS,
  canManageClientView,
  canManageUsers,
  canValidateAttendance,
  formatDate,
  formatTime,
} from '@chantier/shared';
import { TransportError } from '@chantier/sync-client';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  type LucideIcon,
  AlertTriangle,
  Building2,
  CalendarDays,
  ChevronRight,
  Download,
  HardDrive,
  Link2,
  LogOut,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Smartphone,
  Undo2,
  UserCog,
  Users,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import pkg from '../../../package.json';
import { Button, Card, ConfirmDialog, PageTitle } from '../../components/ui';
import { promptInstall, useInstallState } from '../../lib/install';
import { formatMegabytes, requestPersistence, useStorageInfo } from '../../lib/storage';
import { type TextScale, getTextScale, setTextScale, TEXT_SCALES } from '../../lib/textScale';
import { useOutboxCounts, useSession, useStalePending, useSyncStatus } from '../../sync/hooks';
import { db, session, syncClient } from '../../sync/runtime';
import { MyDataPanel } from '../privacy/MyDataPanel';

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
  const { since, stale } = useStalePending();
  const [discarding, setDiscarding] = useState<number | null>(null);
  const [discardError, setDiscardError] = useState<number | null>(null);

  /** Abandonne la modification refusée : le téléphone reprend la version du serveur. */
  const discard = async (localSeq: number) => {
    setDiscarding(null);
    setDiscardError(null);
    try {
      await syncClient.discardFailed(localSeq);
    } catch (error) {
      if (error instanceof TransportError) setDiscardError(localSeq);
      else throw error;
    }
  };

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

      {stale && since && (
        <p className="mt-4 flex gap-2 rounded-xl bg-warn-soft p-3 text-base font-semibold">
          <AlertTriangle aria-hidden="true" className="size-6 shrink-0 text-warn" />
          {t('sync.staleSince', { date: formatDate(since), time: formatTime(since) })}
        </p>
      )}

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
                <Button
                  variant="secondary"
                  icon={Undo2}
                  className="mt-2"
                  onClick={() => setDiscarding(entry.localSeq!)}
                >
                  {t('sync.discardItem')}
                </Button>
                {discardError === entry.localSeq && (
                  <p role="alert" className="mt-2 text-sm font-bold text-danger">
                    {t('sync.discardOffline')}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {discarding !== null && (
        <ConfirmDialog
          title={t('sync.discardConfirmTitle')}
          confirmLabel={t('sync.discardItem')}
          cancelLabel={t('common.cancel')}
          onConfirm={() => void discard(discarding)}
          onCancel={() => setDiscarding(null)}
        >
          <p>{t('sync.discardConfirmBody')}</p>
        </ConfirmDialog>
      )}
    </Card>
  );
}

/** État du stockage du téléphone et invitation à installer l'application. */
function StoragePanel() {
  const { t } = useTranslation();
  const [info, reload] = useStorageInfo();
  const install = useInstallState();

  const protect = async () => {
    await requestPersistence();
    reload();
  };

  return (
    <Card>
      <h2 className="flex items-center gap-2 text-xl font-bold">
        <HardDrive aria-hidden="true" className="size-6" strokeWidth={2.25} />
        {t('storage.title')}
      </h2>
      {info && (
        <div data-testid="storage-state">
          <p
            className={`mt-2 text-base font-semibold ${info.persisted ? 'text-ok' : 'text-danger'}`}
          >
            {info.persisted === true
              ? t('storage.protected')
              : info.persisted === false
                ? t('storage.notProtected')
                : t('storage.unknown')}
          </p>
          {info.usedBytes !== null && info.quotaBytes !== null && (
            <p className="text-sm text-muted">
              {t('storage.usage', {
                used: formatMegabytes(info.usedBytes),
                quota: formatMegabytes(info.quotaBytes),
              })}
            </p>
          )}
          {info.persisted === false && (
            <>
              <p className="mt-1 text-sm text-ink-soft">{t('storage.notProtectedHelp')}</p>
              <Button variant="secondary" className="mt-3" onClick={() => void protect()}>
                {t('storage.protect')}
              </Button>
            </>
          )}
        </div>
      )}

      {install !== 'installed' && install !== 'unavailable' && (
        <div className="mt-4 border-t-2 border-line pt-4">
          <h3 className="flex items-center gap-2 text-lg font-bold">
            <Smartphone aria-hidden="true" className="size-6" strokeWidth={2.25} />
            {t('storage.installTitle')}
          </h3>
          <p className="mt-1 text-base text-ink-soft">{t('storage.installWhy')}</p>
          {install === 'available' ? (
            <Button className="mt-3" onClick={() => void promptInstall()}>
              {t('storage.install')}
            </Button>
          ) : (
            <p className="mt-2 text-base font-semibold">{t('storage.installIos')}</p>
          )}
        </div>
      )}
      {install === 'installed' && (
        <p className="mt-3 text-sm text-muted">{t('storage.installed')}</p>
      )}
    </Card>
  );
}

interface ManagementLink {
  to: string;
  key: string;
  icon: LucideIcon;
  visible: (role: Role) => boolean;
}

/** Écrans de gestion, montrés selon le rôle. */
const MANAGEMENT_LINKS: ManagementLink[] = [
  {
    to: '/ouvriers',
    key: 'more.links.workers',
    icon: Users,
    visible: (role) => ENTITY_DEFINITIONS.worker.writeRoles.includes(role),
  },
  { to: '/comptes', key: 'more.links.accounts', icon: UserCog, visible: canManageUsers },
  { to: '/entreprise', key: 'more.links.company', icon: Building2, visible: canManageUsers },
  {
    to: '/jours-feries',
    key: 'more.links.holidays',
    icon: CalendarDays,
    visible: canValidateAttendance,
  },
  {
    to: '/suivi-client',
    key: 'more.links.clientLinks',
    icon: Link2,
    visible: canManageClientView,
  },
  {
    to: '/saisies-refusees',
    key: 'more.links.rejections',
    icon: ShieldAlert,
    visible: canValidateAttendance,
  },
];

function ManagementPanel({ role }: { role: Role }) {
  const { t } = useTranslation();
  const links = MANAGEMENT_LINKS.filter((link) => link.visible(role));
  if (links.length === 0) return null;
  return (
    <Card>
      <h2 className="text-xl font-bold">{t('more.management')}</h2>
      <ul className="mt-2 divide-y-2 divide-line">
        {links.map(({ to, key, icon: Icon }) => (
          <li key={to}>
            <Link to={to} className="flex min-h-14 items-center gap-3 text-lg font-bold">
              <Icon aria-hidden="true" className="size-6 shrink-0" strokeWidth={2.25} />
              <span className="flex-1">{t(key)}</span>
              <ChevronRight aria-hidden="true" className="size-6 text-muted" />
            </Link>
          </li>
        ))}
      </ul>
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
            {/* Session gardée par une version précédente : le nom arrive au prochain renouvellement. */}
            {user.username && (
              <p className="text-base text-ink-soft">
                {t('more.username', { username: user.username })}
              </p>
            )}
          </Card>
        )}

        {user && <ManagementPanel role={user.role} />}

        <SyncPanel />

        <StoragePanel />

        <MyDataPanel />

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
