import { canValidateAttendance, formatDate, todayInDakar } from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  type LucideIcon,
  Camera,
  ClipboardCheck,
  HardHat,
  NotebookPen,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { EmptyState, PageTitle } from '../../components/ui';
import { setActiveProjectId, useActiveProject } from '../../lib/activeProject';
import { useSession } from '../../sync/hooks';
import { db } from '../../sync/runtime';

/** Actions des phases suivantes : visibles (l'utilisateur voit ce qui arrive) mais inactives. */
const UPCOMING: { key: string; icon: LucideIcon }[] = [
  { key: 'today.actions.report', icon: NotebookPen },
  { key: 'today.actions.delivery', icon: Truck },
  { key: 'today.actions.photo', icon: Camera },
];

/** Écran d'accueil : les actions du jour pour le chantier actif, à un appui. */
export function TodayPage() {
  const { t } = useTranslation();
  const { projects, active } = useActiveProject();
  const { user } = useSession();
  const today = todayInDakar();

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

        {UPCOMING.map(({ key, icon: ActionIcon }, index) => (
          <div
            key={key}
            aria-disabled="true"
            className={`flex min-h-24 flex-col items-center justify-center gap-1 rounded-2xl border-2 border-line bg-paper text-muted ${
              index === 2 ? 'col-span-2' : ''
            }`}
          >
            <ActionIcon aria-hidden="true" className="size-8" strokeWidth={2} />
            <span className="text-lg font-bold">{t(key)}</span>
            <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-semibold">
              {t('common.soon')}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}
