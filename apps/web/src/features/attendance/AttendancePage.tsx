import { type AttendanceRow, type WorkerRow, formatDate, todayInDakar } from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, ArrowLeft, CheckCheck, Lock, Users } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button, EmptyState, PageTitle } from '../../components/ui';
import { useActiveProject } from '../../lib/activeProject';
import { db, syncClient } from '../../sync/runtime';

interface Line {
  worker: WorkerRow;
  attendance: AttendanceRow | undefined;
}

const ROW_STYLES = {
  none: 'border-line bg-paper',
  present: 'border-ok bg-ok-soft',
  absent: 'border-danger bg-danger-soft',
  demi_journee: 'border-warn bg-warn-soft',
  retard: 'border-warn bg-warn-soft',
} as const;

const PILL_STYLES = {
  none: 'border-2 border-ink-soft text-ink-soft',
  present: 'bg-ok text-white',
  absent: 'bg-danger text-white',
  demi_journee: 'bg-warn text-white',
  retard: 'bg-warn text-white',
} as const;

/**
 * Pointage du jour — version de base (Phase 0), qui sert à valider le fonctionnement hors ligne.
 * Un appui : présent. Un second appui : absent. « Tous présents » puis correction des exceptions.
 * Tout est écrit dans la base locale ; l'envoi au serveur se fait tout seul, plus tard.
 */
export function AttendancePage() {
  const { t } = useTranslation();
  const { projects, active } = useActiveProject();
  const today = todayInDakar();
  const projectId = active?.id;

  // Les appuis sont traités un par un : deux appuis rapides ne créent jamais deux pointages.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = (task: () => Promise<void>) => {
    queue.current = queue.current.then(task, task);
  };

  const lines = useLiveQuery(async (): Promise<Line[] | undefined> => {
    if (!projectId) return undefined;
    const links = await db.projectWorker.where('projectId').equals(projectId).toArray();
    const workers = await db.worker.bulkGet(
      links.filter((l) => !l.deletedAt).map((l) => l.workerId),
    );
    const attendances = await db.attendance
      .where('[projectId+date]')
      .equals([projectId, today])
      .toArray();
    const byWorker = new Map(attendances.filter((a) => !a.deletedAt).map((a) => [a.workerId, a]));
    return workers
      .filter((w): w is WorkerRow => !!w && !w.deletedAt)
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
      .map((worker) => ({ worker, attendance: byWorker.get(worker.id) }));
  }, [projectId, today]);

  if (projects === undefined || (projectId && lines === undefined)) return null;

  /** Relit la base locale au moment d'agir (l'affichage peut avoir un appui de retard). */
  const currentAttendance = (workerId: string) =>
    db.attendance
      .where('[workerId+projectId+date]')
      .equals([workerId, projectId!, today])
      .filter((a) => !a.deletedAt)
      .first();

  const toggle = (workerId: string) =>
    enqueue(async () => {
      const existing = await currentAttendance(workerId);
      if (!existing) {
        await syncClient.create('attendance', {
          projectId: projectId!,
          workerId,
          date: today,
          status: 'present',
        });
      } else if (!existing.validatedAt) {
        await syncClient.update('attendance', existing.id, {
          status: existing.status === 'present' ? 'absent' : 'present',
        });
      }
    });

  const markAllPresent = () =>
    enqueue(async () => {
      for (const { worker } of lines ?? []) {
        if (!(await currentAttendance(worker.id))) {
          await syncClient.create('attendance', {
            projectId: projectId!,
            workerId: worker.id,
            date: today,
            status: 'present',
          });
        }
      }
    });

  const back = (
    <Link
      to="/"
      className="mb-2 inline-flex min-h-12 items-center gap-2 text-base font-bold text-ink-soft"
    >
      <ArrowLeft aria-hidden="true" className="size-5" strokeWidth={2.5} />
      {t('common.back')}
    </Link>
  );

  if (!lines || lines.length === 0) {
    return (
      <>
        {back}
        <PageTitle>{t('attendance.title')}</PageTitle>
        <EmptyState icon={Users} title={t('attendance.emptyTitle')}>
          {t('attendance.emptyBody')}
        </EmptyState>
      </>
    );
  }

  const present = lines.filter((l) => l.attendance && l.attendance.status !== 'absent').length;
  const absent = lines.filter((l) => l.attendance?.status === 'absent').length;
  const remaining = lines.filter((l) => !l.attendance).length;

  return (
    <>
      {back}
      <PageTitle aside={formatDate(today)}>{t('attendance.title')}</PageTitle>
      <p className="-mt-2 mb-3 text-lg font-bold">{active!.name}</p>

      <Button icon={CheckCheck} onClick={markAllPresent} disabled={remaining === 0}>
        {remaining === 0 ? t('attendance.allPresentDone') : t('attendance.allPresent')}
      </Button>

      <p data-testid="attendance-summary" className="mt-3 text-base font-semibold text-ink-soft">
        {t('attendance.summary', { present, absent, remaining })}
      </p>
      <p className="mb-3 text-sm text-muted">{t('attendance.tapHint')}</p>

      <ul className="space-y-2">
        {lines.map(({ worker, attendance }) => {
          const status = attendance?.status ?? 'none';
          const locked = !!attendance?.validatedAt;
          return (
            <li key={worker.id}>
              <button
                type="button"
                onClick={() => toggle(worker.id)}
                disabled={locked}
                data-testid="attendance-row"
                data-status={status}
                aria-label={t('attendance.rowLabel', {
                  name: worker.name,
                  trade: worker.trade ?? '',
                  status: t(`attendance.status.${status}`),
                })}
                className={`flex min-h-16 w-full items-center justify-between gap-3 rounded-xl border-2 px-4 py-2 text-left ${ROW_STYLES[status]}`}
              >
                <span className="min-w-0">
                  <span className="block truncate text-lg font-bold">{worker.name}</span>
                  <span className="block truncate text-sm text-ink-soft">{worker.trade}</span>
                  {attendance?.needsReview && (
                    <span
                      title={t('attendance.needsReviewHelp')}
                      className="mt-1 inline-flex items-center gap-1 rounded-full bg-warn px-2 py-0.5 text-xs font-bold text-white"
                    >
                      <AlertTriangle aria-hidden="true" className="size-3.5" strokeWidth={2.5} />
                      {t('attendance.needsReview')}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span
                    className={`rounded-full px-3 py-1 text-sm font-bold ${PILL_STYLES[status]}`}
                  >
                    {t(`attendance.status.${status}`)}
                  </span>
                  {locked && (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-ink-soft">
                      <Lock aria-hidden="true" className="size-3.5" strokeWidth={2.5} />
                      {t('attendance.locked')}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <p className="mt-4 text-sm text-muted">{t('attendance.phaseNote')}</p>
    </>
  );
}
