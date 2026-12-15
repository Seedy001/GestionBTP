import { type AttendanceRow, type WorkerRow, formatDate, todayInDakar } from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, ArrowLeft, CheckCheck, Lock, SlidersHorizontal, Users } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ExportButtons } from '../../components/ExportButtons';
import { TextField } from '../../components/form';
import { Button, Card, EmptyState, PageTitle } from '../../components/ui';
import { useActiveProject } from '../../lib/activeProject';
import { db, syncClient } from '../../sync/runtime';
import { addDays, mondayOf } from '../validation/dates';
import { AttendanceEditor } from './AttendanceEditor';

/** Jours passés que l'on peut encore pointer ou corriger depuis le téléphone. */
export const MAX_DAYS_BACK = 14;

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
 * Pointage d'une journée (aujourd'hui par défaut, ou un jour récent à rattraper).
 * Un appui : présent. Un second appui : absent. « Tous présents » puis correction des exceptions.
 * Le bouton « Détail » d'une ligne donne la demi-journée, le retard, les heures sup et de nuit.
 * Tout est écrit dans la base locale ; l'envoi au serveur se fait tout seul, plus tard.
 */
export function AttendancePage() {
  const { t } = useTranslation();
  const { projects, active } = useActiveProject();
  const realToday = todayInDakar();
  const [day, setDay] = useState(realToday);
  // Le jour choisi reste dans la fenêtre autorisée (l'heure peut passer minuit écran ouvert).
  const today = day > realToday ? realToday : day;
  const [editing, setEditing] = useState<string | null>(null);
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
          // La durée d'un retard ne reste pas sur un pointage qui n'est plus « retard ».
          ...(existing.lateMinutes ? { lateMinutes: null } : {}),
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
      <PageTitle aside={formatDate(today)}>
        {today === realToday ? t('attendance.title') : t('attendance.titlePast')}
      </PageTitle>
      <p className="-mt-2 mb-3 text-lg font-bold">{active!.name}</p>
      <div className="mb-3">
        <TextField
          label={t('attendance.day')}
          type="date"
          value={today}
          min={addDays(realToday, -MAX_DAYS_BACK)}
          max={realToday}
          onChange={(e) => {
            const value = e.target.value;
            if (value && value <= realToday && value >= addDays(realToday, -MAX_DAYS_BACK)) {
              setDay(value);
            }
          }}
        />
      </div>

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
            <li key={worker.id} className="flex gap-2">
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
                className={`flex min-h-16 min-w-0 flex-1 items-center justify-between gap-3 rounded-xl border-2 px-4 py-2 text-left ${ROW_STYLES[status]}`}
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
                  {attendance?.status === 'retard' && attendance.lateMinutes ? (
                    <span className="text-xs font-bold text-ink-soft">
                      {t('attendance.lateShort', { minutes: attendance.lateMinutes })}
                    </span>
                  ) : null}
                  {attendance && (attendance.overtimeHours ?? 0) > 0 && (
                    <span className="text-xs font-bold text-ink-soft">
                      {t('attendance.overtimeShort', {
                        hours: attendance.overtimeHours,
                        night: attendance.nightHours ?? 0,
                      })}
                    </span>
                  )}
                  {locked && (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-ink-soft">
                      <Lock aria-hidden="true" className="size-3.5" strokeWidth={2.5} />
                      {t('attendance.locked')}
                    </span>
                  )}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setEditing(worker.id)}
                disabled={locked}
                aria-label={t('attendance.detailFor', { name: worker.name })}
                className="flex w-16 shrink-0 flex-col items-center justify-center rounded-xl border-2 border-ink bg-paper text-xs font-bold disabled:border-line disabled:text-muted"
              >
                <SlidersHorizontal aria-hidden="true" className="size-6" strokeWidth={2.25} />
                {t('attendance.detail')}
              </button>
            </li>
          );
        })}
      </ul>

      <Card className="mt-6">
        <h2 className="mb-1 text-lg font-bold">{t('attendance.sheetTitle')}</h2>
        <p className="mb-3 text-sm text-muted">
          {t('attendance.sheetHelp', {
            from: formatDate(mondayOf(today)),
            to: formatDate(addDays(mondayOf(today), 6)),
          })}
        </p>
        <ExportButtons
          path={`/exports/attendance?projectId=${projectId}&from=${mondayOf(today)}&to=${addDays(mondayOf(today), 6)}`}
          title={t('exports.sheetName', {
            from: formatDate(mondayOf(today)),
            to: formatDate(addDays(mondayOf(today), 6)),
          })}
        />
      </Card>

      {editing && (
        <AttendanceEditor
          key={`${editing}-${today}`}
          worker={lines.find((l) => l.worker.id === editing)!.worker}
          attendance={lines.find((l) => l.worker.id === editing)?.attendance}
          projectId={projectId!}
          date={today}
          enqueue={enqueue}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
