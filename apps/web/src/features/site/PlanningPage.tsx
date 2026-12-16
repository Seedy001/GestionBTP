import {
  type LotRow,
  type ProgressEntryRow,
  type ScheduleState,
  formatDate,
  lotSchedule,
  todayInDakar,
} from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarRange } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, TextField } from '../../components/form';
import { Button, Card, EmptyState, PageTitle } from '../../components/ui';
import { useActiveProject } from '../../lib/activeProject';
import { useCompanySettings } from '../../lib/settings';
import { db, syncClient } from '../../sync/runtime';
import { useCanWrite } from './access';

const STATE_STYLES: Record<ScheduleState, string> = {
  unplanned: 'bg-surface text-muted',
  upcoming: 'bg-surface text-ink-soft',
  on_track: 'bg-ok-soft text-ok',
  late: 'bg-danger-soft text-danger',
  done: 'bg-ok text-white',
};

const BAR_STYLES: Record<ScheduleState, string> = {
  unplanned: 'bg-ink-soft',
  upcoming: 'bg-ink-soft',
  on_track: 'bg-ok',
  late: 'bg-danger',
  done: 'bg-ok',
};

/** Pas proposés pour l'avancement (un appui), le champ libre reste possible. */
const QUICK_STEPS = [0, 25, 50, 75, 100];

function LotCard({
  lot,
  entries,
  today,
  threshold,
  canPlan,
  canRecord,
}: {
  lot: LotRow;
  entries: ProgressEntryRow[];
  today: string;
  threshold: number;
  canPlan: boolean;
  canRecord: boolean;
}) {
  const { t } = useTranslation();
  const schedule = lotSchedule(lot, entries, today, threshold);
  const todayEntry = entries.find((e) => e.date === today && !e.deletedAt);
  const [percent, setPercent] = useState(String(todayEntry?.percent ?? schedule.percent));
  const [start, setStart] = useState(lot.plannedStart ?? '');
  const [end, setEnd] = useState(lot.plannedEnd ?? '');
  const [editingDates, setEditingDates] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const value = Number(percent);
  const percentInvalid = percent.trim() === '' || !(value >= 0 && value <= 100);
  const datesInvalid = !!start && !!end && end < start;

  const record = async () => {
    if (percentInvalid) return;
    if (todayEntry) {
      if (todayEntry.percent !== value) {
        await syncClient.update('progressEntry', todayEntry.id, { percent: value });
      }
    } else {
      await syncClient.create('progressEntry', {
        projectId: lot.projectId,
        lotId: lot.id,
        date: today,
        percent: value,
      });
    }
    setMessage(t('planning.recorded', { percent: value }));
  };

  const saveDates = async () => {
    if (datesInvalid) return;
    const changes: { plannedStart?: string | null; plannedEnd?: string | null } = {};
    if ((lot.plannedStart ?? '') !== start) changes.plannedStart = start || null;
    if ((lot.plannedEnd ?? '') !== end) changes.plannedEnd = end || null;
    if (Object.keys(changes).length > 0) await syncClient.update('lot', lot.id, changes);
    setEditingDates(false);
  };

  const shownPercent = Math.round(schedule.percent);
  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-bold">{lot.name}</h2>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-sm font-bold ${STATE_STYLES[schedule.state]}`}
        >
          {t(`planning.states.${schedule.state}`)}
        </span>
      </div>

      <p className="mt-1 text-base text-ink-soft">
        {lot.plannedStart && lot.plannedEnd
          ? t('planning.dates', {
              start: formatDate(lot.plannedStart),
              end: formatDate(lot.plannedEnd),
            })
          : t('planning.noDates')}
      </p>

      <div
        className="relative mt-3 h-5 overflow-hidden rounded-full bg-surface"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={shownPercent}
        aria-label={t('planning.progressLabel', { name: lot.name })}
      >
        <div
          className={`h-full rounded-full ${BAR_STYLES[schedule.state]}`}
          style={{ width: `${Math.min(100, schedule.percent)}%` }}
        />
        {schedule.expected !== null && schedule.state !== 'done' && (
          <div
            aria-hidden="true"
            className="absolute top-0 h-full w-1 bg-ink"
            style={{ left: `calc(${Math.min(100, schedule.expected)}% - 2px)` }}
          />
        )}
      </div>
      <p className="mt-1 text-base font-semibold">
        {t('planning.percent', { percent: shownPercent })}
        {schedule.expected !== null &&
          schedule.state !== 'done' &&
          ` · ${t('planning.expected', { percent: Math.round(schedule.expected) })}`}
      </p>
      {schedule.daysLate > 0 && (
        <p className="text-base font-bold text-danger">
          {t('planning.daysLate', { count: schedule.daysLate })}
        </p>
      )}
      {schedule.lastDate && (
        <p className="text-sm text-muted">
          {t('planning.lastRecord', { date: formatDate(schedule.lastDate) })}
        </p>
      )}

      {canRecord && schedule.state !== 'done' && (
        <div className="mt-4 space-y-2">
          <TextField
            label={t('planning.todayPercent')}
            inputMode="decimal"
            value={percent}
            error={percentInvalid ? t('planning.percentInvalid') : null}
            onChange={(event) => {
              setPercent(event.target.value.replace(',', '.').replace(/[^\d.]/g, ''));
              setMessage(null);
            }}
          />
          <div className="grid grid-cols-5 gap-1">
            {QUICK_STEPS.map((step) => (
              <button
                key={step}
                type="button"
                aria-pressed={value === step}
                onClick={() => {
                  setPercent(String(step));
                  setMessage(null);
                }}
                className={`min-h-12 rounded-lg border-2 text-base font-bold ${
                  value === step ? 'border-ink bg-ink text-white' : 'border-line bg-paper'
                }`}
              >
                {step} %
              </button>
            ))}
          </div>
          <Button disabled={percentInvalid} onClick={() => void record()}>
            {t('planning.record')}
          </Button>
          {message && <Alert tone="ok">{message}</Alert>}
        </div>
      )}

      {canPlan &&
        (editingDates ? (
          <div className="mt-4 space-y-2">
            <TextField
              label={t('planning.plannedStart')}
              type="date"
              value={start}
              onChange={(event) => setStart(event.target.value)}
            />
            <TextField
              label={t('planning.plannedEnd')}
              type="date"
              value={end}
              min={start || undefined}
              error={datesInvalid ? t('planning.datesInvalid') : null}
              onChange={(event) => setEnd(event.target.value)}
            />
            <Button disabled={datesInvalid} onClick={() => void saveDates()}>
              {t('common.save')}
            </Button>
            <Button variant="secondary" onClick={() => setEditingDates(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        ) : (
          <Button variant="secondary" className="mt-3" onClick={() => setEditingDates(true)}>
            {t('planning.editDates')}
          </Button>
        ))}
    </Card>
  );
}

/**
 * Planning simple par lot : dates prévues (posées par le bureau), avancement relevé sur le
 * chantier, et écart avec l'avancement attendu à ce jour. Aucun montant n'est affiché.
 */
export function PlanningPage() {
  const { t } = useTranslation();
  const { projects, active } = useActiveProject();
  const canPlan = useCanWrite('lot');
  const canRecord = useCanWrite('progressEntry');
  const { budgetAlertThreshold } = useCompanySettings();
  const today = todayInDakar();
  const projectId = active?.id;

  const data = useLiveQuery(async () => {
    if (!projectId) return undefined;
    const [lots, entries] = await Promise.all([
      db.lot.where('projectId').equals(projectId).toArray(),
      db.progressEntry.where('projectId').equals(projectId).toArray(),
    ]);
    return {
      lots: lots
        .filter((l) => !l.deletedAt)
        .sort(
          (a, b) => (a.position ?? 0) - (b.position ?? 0) || a.name.localeCompare(b.name, 'fr'),
        ),
      entries: entries.filter((e) => !e.deletedAt),
    };
  }, [projectId]);

  if (projects === undefined || (projectId && data === undefined)) return null;
  if (!active || !data) {
    return (
      <>
        <PageTitle>{t('planning.title')}</PageTitle>
        <EmptyState icon={CalendarRange} title={t('today.noProjectTitle')}>
          {t('today.noProjectBody')}
        </EmptyState>
      </>
    );
  }

  return (
    <>
      <PageTitle aside={active.name}>{t('planning.title')}</PageTitle>
      <p className="mb-4 text-base text-muted">{t('planning.intro')}</p>
      {data.lots.length === 0 ? (
        <EmptyState icon={CalendarRange} title={t('planning.emptyTitle')}>
          {t('planning.emptyBody')}
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {data.lots.map((lot) => (
            <LotCard
              key={`${lot.id}:${lot.updatedAt}`}
              lot={lot}
              entries={data.entries.filter((e) => e.lotId === lot.id)}
              today={today}
              threshold={budgetAlertThreshold}
              canPlan={canPlan}
              canRecord={canRecord}
            />
          ))}
        </div>
      )}
    </>
  );
}
