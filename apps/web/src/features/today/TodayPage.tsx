import { canValidateAttendance, formatDate, todayInDakar } from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  type LucideIcon,
  CalendarRange,
  Camera,
  ClipboardCheck,
  HardHat,
  ListChecks,
  NotebookPen,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { EmptyState, PageTitle } from '../../components/ui';
import { setActiveProjectId, useActiveProject } from '../../lib/activeProject';
import { useCompanySettings } from '../../lib/settings';
import { useSession } from '../../sync/hooks';
import { db } from '../../sync/runtime';
import { type SiteAlert, siteAlerts } from '../site/alerts';
import { useCanWrite } from '../site/access';
import { useIsOffice } from '../stock/stockParts';

/** Actions du chantier, à un appui. */
const SITE_ACTIONS: { key: string; to: string; icon: LucideIcon }[] = [
  { key: 'today.actions.report', to: '/journal', icon: NotebookPen },
  { key: 'today.actions.photo', to: '/photos', icon: Camera },
  { key: 'today.actions.punch', to: '/reserves', icon: ListChecks },
  { key: 'today.actions.planning', to: '/planning', icon: CalendarRange },
];

/** Où mène chaque alerte. */
const ALERT_LINKS: Record<SiteAlert['kind'], string> = {
  lotLate: '/planning',
  lotEndSoon: '/planning',
  punchOverdue: '/reserves',
  punchDueSoon: '/reserves',
  stockNegative: '/stock',
  stockLow: '/stock',
  requestPending: '/stock/demandes',
};

/** Alertes affichées au plus sur l'accueil (les plus urgentes). */
const MAX_ALERTS = 5;

/** Écran d'accueil : les actions du jour pour le chantier actif, à un appui. */
export function TodayPage() {
  const { t } = useTranslation();
  const { projects, active } = useActiveProject();
  const { user } = useSession();
  const today = todayInDakar();
  const { budgetAlertThreshold } = useCompanySettings();
  const office = useIsOffice();
  const canReceive = useCanWrite('stockMovement');

  const progress = useLiveQuery(async () => {
    if (!active) return null;
    const [links, attendances] = await Promise.all([
      db.projectWorker.where('projectId').equals(active.id).toArray(),
      db.attendance.where('[projectId+date]').equals([active.id, today]).toArray(),
    ]);
    return {
      total: links.filter((l) => !l.deletedAt).length,
      done: attendances.filter((a) => !a.deletedAt).length,
    };
  }, [active?.id, today]);

  const alerts = useLiveQuery(async () => {
    if (!active) return [];
    const [lots, entries, punchItems, materials, movements, requests] = await Promise.all([
      db.lot.where('projectId').equals(active.id).toArray(),
      db.progressEntry.where('projectId').equals(active.id).toArray(),
      db.punchItem.where('projectId').equals(active.id).toArray(),
      db.material.toArray(),
      db.stockMovement.where('projectId').equals(active.id).toArray(),
      db.materialRequest.where('projectId').equals(active.id).toArray(),
    ]);
    return siteAlerts({
      lots,
      entries,
      punchItems,
      today,
      threshold: budgetAlertThreshold,
      stock: { materials, movements, requests, office },
    });
  }, [active?.id, today, budgetAlertThreshold, office]);

  if (projects === undefined) return null; // lecture de la base locale (quelques millisecondes)

  if (!active) {
    return (
      <>
        <PageTitle>{t('today.title')}</PageTitle>
        <EmptyState icon={HardHat} title={t('today.noProjectTitle')}>
          {t('today.noProjectBody')}
        </EmptyState>
      </>
    );
  }

  return (
    <>
      <PageTitle aside={formatDate(today)}>{t('today.title')}</PageTitle>

      <label htmlFor="active-project" className="text-sm font-bold text-muted uppercase">
        {t('today.activeProject')}
      </label>
      {projects.length > 1 ? (
        <select
          id="active-project"
          value={active.id}
          onChange={(event) => setActiveProjectId(event.target.value)}
          className="mt-1 mb-5 block min-h-14 w-full rounded-xl border-2 border-ink bg-paper px-3 text-lg font-bold"
        >
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
      ) : (
        <p id="active-project" className="mt-1 mb-5 text-xl font-bold">
          {active.name}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Link
          to="/pointage"
          className="col-span-2 flex min-h-28 items-center gap-4 rounded-2xl bg-ink px-5 text-white active:bg-ink-soft"
        >
          <ClipboardCheck
            aria-hidden="true"
            className="size-12 shrink-0 text-signal"
            strokeWidth={2}
          />
          <span>
            <span className="block text-2xl font-extrabold">{t('today.actions.attendance')}</span>
            {progress && (
              <span className="block text-base font-semibold text-stone-300">
                {t('today.attendanceProgress', progress)}
              </span>
            )}
          </span>
        </Link>

        {user && canValidateAttendance(user.role) && (
          <Link
            to="/validation"
            className="col-span-2 flex min-h-20 items-center gap-4 rounded-2xl border-2 border-ink bg-paper px-5 active:bg-surface"
          >
            <ShieldCheck aria-hidden="true" className="size-9 shrink-0" strokeWidth={2} />
            <span className="text-xl font-extrabold">{t('today.actions.validate')}</span>
          </Link>
        )}

        {SITE_ACTIONS.map(({ key, to, icon: ActionIcon }) => (
          <Link
            key={key}
            to={to}
            className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-2xl border-2 border-ink bg-paper active:bg-surface"
          >
            <ActionIcon aria-hidden="true" className="size-8" strokeWidth={2} />
            <span className="text-lg font-bold">{t(key)}</span>
          </Link>
        ))}

        {canReceive && (
          <Link
            to="/stock/livraison"
            className="col-span-2 flex min-h-20 items-center gap-4 rounded-2xl border-2 border-ink bg-paper px-5 active:bg-surface"
          >
            <Truck aria-hidden="true" className="size-9 shrink-0" strokeWidth={2} />
            <span className="text-xl font-extrabold">{t('today.actions.delivery')}</span>
          </Link>
        )}
      </div>

      {alerts && alerts.length > 0 && (
        <section className="mt-6" aria-labelledby="watch-title">
          <h2 id="watch-title" className="mb-2 text-xl font-extrabold">
            {t('today.watch.title')}
          </h2>
          <ul className="space-y-2">
            {alerts.slice(0, MAX_ALERTS).map((alert) => (
              <li key={`${alert.kind}:${alert.id}`}>
                <Link
                  to={ALERT_LINKS[alert.kind]}
                  className={`flex min-h-14 items-center gap-3 rounded-xl border-2 px-4 py-2 ${
                    alert.kind === 'lotLate' ||
                    alert.kind === 'punchOverdue' ||
                    alert.kind === 'stockNegative'
                      ? 'border-danger bg-danger-soft'
                      : 'border-warn bg-warn-soft'
                  }`}
                >
                  <AlertTriangle aria-hidden="true" className="size-6 shrink-0" />
                  <span className="text-base font-semibold">{alertText(alert, t)}</span>
                </Link>
              </li>
            ))}
          </ul>
          {alerts.length > MAX_ALERTS && (
            <p className="mt-2 text-sm text-muted">
              {t('today.watch.more', { count: alerts.length - MAX_ALERTS })}
            </p>
          )}
        </section>
      )}
    </>
  );
}

function alertText(
  alert: SiteAlert,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  switch (alert.kind) {
    case 'lotLate':
      return alert.daysLate > 0
        ? t('today.watch.lotLateDays', { name: alert.name, count: alert.daysLate })
        : t('today.watch.lotLate', { name: alert.name, gap: Math.abs(Math.round(alert.gap ?? 0)) });
    case 'lotEndSoon':
      return t('today.watch.lotEndSoon', { name: alert.name, date: formatDate(alert.date) });
    case 'punchOverdue':
      return t('today.watch.punchOverdue', { name: alert.name, date: formatDate(alert.date) });
    case 'punchDueSoon':
      return t('today.watch.punchDueSoon', { name: alert.name, date: formatDate(alert.date) });
    case 'stockNegative':
      return t('today.watch.stockNegative', { name: alert.name });
    case 'stockLow':
      return t('today.watch.stockLow', { name: alert.name });
    case 'requestPending':
      return t('today.watch.requestPending', {
        count: alert.count,
        date: formatDate(alert.date),
      });
  }
}
