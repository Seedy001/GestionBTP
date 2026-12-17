import {
  LOT_UNITS,
  type LotRow,
  type LotUnit,
  type ProgressConfirmResponse,
  type ProgressEntryRow,
  type ProgressValidateResponse,
  type ScheduleState,
  canManageClientView,
  formatDate,
  formatQuantity,
  lastQuantity,
  lotSchedule,
  percentFromQuantity,
  progressPoints,
  todayInDakar,
  tracksQuantity,
} from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarRange, CheckCheck, ChevronRight, Link2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ExportButtons } from '../../components/ExportButtons';
import { Alert, SelectField, TextField } from '../../components/form';
import { Button, Card, EmptyState, PageTitle } from '../../components/ui';
import { apiSend, errorCode } from '../../lib/api';
import { useActiveProject } from '../../lib/activeProject';
import { useCompanySettings } from '../../lib/settings';
import { useOnline, useSession } from '../../sync/hooks';
import { db, syncClient } from '../../sync/runtime';
import { parseQuantity } from '../stock/stockData';
import { useCanWrite } from './access';
import {
  type ReadingState,
  UNIT_SYMBOLS,
  pendingReadings,
  readingState,
  readingText,
} from './progressData';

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

const READING_STYLES: Record<ReadingState, string> = {
  validated: 'text-ok',
  pending: 'text-muted',
  review: 'text-danger',
};

/** Quantité saisie valable : lisible, positive, pas plus de 3 décimales, plafond de la base. */
function quantityValid(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 99_999_999;
}

function LotCard({
  lot,
  entries,
  today,
  threshold,
  canPlan,
  canRecord,
  office,
}: {
  lot: LotRow;
  entries: ProgressEntryRow[];
  today: string;
  threshold: number;
  canPlan: boolean;
  canRecord: boolean;
  /** Patron, conducteur de travaux : peuvent corriger un relevé déjà validé. */
  office: boolean;
}) {
  const { t } = useTranslation();
  // Lot suivi en quantités : l'avancement de chaque relevé vient de la quantité faite.
  const quantityMode = tracksQuantity(lot);
  const schedule = lotSchedule(lot, progressPoints(lot, entries), today, threshold);
  const done = lastQuantity(lot, entries, today);
  const unit = lot.unit ? UNIT_SYMBOLS[lot.unit] : '';
  const kept = entries.filter((e) => !e.deletedAt && e.date <= today);
  const lastEntry = kept.sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  const todayEntry = entries.find((e) => e.date === today && !e.deletedAt);
  // Relevé du jour validé : verrouillé pour le chef de chantier (le bureau peut le corriger).
  const lockedToday = !!todayEntry?.validatedAt && !office;

  const [percent, setPercent] = useState(String(todayEntry?.percent ?? schedule.percent));
  const [quantity, setQuantity] = useState(
    String(todayEntry?.quantity ?? (done !== null ? formatQuantity(done) : '')),
  );
  const [start, setStart] = useState(lot.plannedStart ?? '');
  const [end, setEnd] = useState(lot.plannedEnd ?? '');
  const [unitChoice, setUnitChoice] = useState<LotUnit | ''>(lot.unit ?? '');
  const [planned, setPlanned] = useState(
    lot.plannedQuantity != null ? String(lot.plannedQuantity) : '',
  );
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const value = Number(percent);
  const percentInvalid = percent.trim() === '' || !(value >= 0 && value <= 100);
  const quantityValue = parseQuantity(quantity);
  const quantityInvalid = !quantityValid(quantityValue);
  const datesInvalid = !!start && !!end && end < start;
  const plannedValue = parseQuantity(planned);
  // Quantité prévue : obligatoire avec une unité, strictement positive.
  const plannedInvalid = unitChoice !== '' && !(quantityValid(plannedValue) && plannedValue > 0);

  const record = async () => {
    const payload = quantityMode
      ? {
          quantity: quantityValue,
          percent: percentFromQuantity(quantityValue, lot.plannedQuantity!),
        }
      : { percent: value };
    if (quantityMode ? quantityInvalid : percentInvalid) return;
    if (todayEntry) {
      if (
        todayEntry.percent !== payload.percent ||
        (quantityMode && todayEntry.quantity !== quantityValue)
      ) {
        await syncClient.update('progressEntry', todayEntry.id, payload);
      }
    } else {
      await syncClient.create('progressEntry', {
        projectId: lot.projectId,
        lotId: lot.id,
        date: today,
        ...payload,
      });
    }
    setMessage(
      quantityMode
        ? t('planning.recordedQuantity', { quantity: formatQuantity(quantityValue), unit })
        : t('planning.recorded', { percent: value }),
    );
  };

  const savePlan = async () => {
    if (datesInvalid || plannedInvalid) return;
    const changes: {
      plannedStart?: string | null;
      plannedEnd?: string | null;
      unit?: LotUnit | null;
      plannedQuantity?: number | null;
    } = {};
    if ((lot.plannedStart ?? '') !== start) changes.plannedStart = start || null;
    if ((lot.plannedEnd ?? '') !== end) changes.plannedEnd = end || null;
    const nextUnit = unitChoice || null;
    const nextPlanned = unitChoice ? plannedValue : null;
    if ((lot.unit ?? null) !== nextUnit) changes.unit = nextUnit;
    if ((lot.plannedQuantity ?? null) !== nextPlanned) changes.plannedQuantity = nextPlanned;
    if (Object.keys(changes).length > 0) await syncClient.update('lot', lot.id, changes);
    setEditing(false);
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
      {quantityMode && done !== null && (
        <p className="mt-1 text-base font-semibold">
          {t('planning.quantityDone', {
            done: formatQuantity(done),
            planned: formatQuantity(lot.plannedQuantity!),
            unit,
          })}
        </p>
      )}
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
          {lastEntry && (
            <>
              {' · '}
              <span className={`font-bold ${READING_STYLES[readingState(lastEntry)]}`}>
                {t(`planning.reading.${readingState(lastEntry)}`)}
              </span>
            </>
          )}
        </p>
      )}

      {canRecord && lockedToday && (
        <p className="mt-4 text-base text-ink-soft">{t('planning.lockedToday')}</p>
      )}

      {canRecord && !lockedToday && quantityMode && (schedule.state !== 'done' || todayEntry) && (
        <div className="mt-4 space-y-2">
          <TextField
            label={t('planning.todayQuantity', { unit })}
            hint={t('planning.todayQuantityHelp', {
              planned: formatQuantity(lot.plannedQuantity!),
              unit,
            })}
            inputMode="decimal"
            value={quantity}
            error={quantityInvalid ? t('planning.quantityInvalid') : null}
            onChange={(event) => {
              setQuantity(event.target.value);
              setMessage(null);
            }}
          />
          <Button disabled={quantityInvalid} onClick={() => void record()}>
            {t('planning.record')}
          </Button>
          {message && <Alert tone="ok">{message}</Alert>}
        </div>
      )}

      {canRecord && !lockedToday && !quantityMode && schedule.state !== 'done' && (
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
        (editing ? (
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
            <SelectField
              label={t('planning.unit')}
              value={unitChoice}
              onChange={(event) => setUnitChoice(event.target.value as LotUnit | '')}
            >
              <option value="">{t('planning.unitPercent')}</option>
              {LOT_UNITS.map((u) => (
                <option key={u} value={u}>
                  {t(`planning.units.${u}`)}
                </option>
              ))}
            </SelectField>
            {unitChoice !== '' && (
              <TextField
                label={t('planning.plannedQuantity', { unit: UNIT_SYMBOLS[unitChoice] })}
                inputMode="decimal"
                value={planned}
                error={plannedInvalid ? t('planning.plannedQuantityInvalid') : null}
                onChange={(event) => setPlanned(event.target.value)}
              />
            )}
            <Button disabled={datesInvalid || plannedInvalid} onClick={() => void savePlan()}>
              {t('common.save')}
            </Button>
            <Button variant="secondary" onClick={() => setEditing(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        ) : (
          <Button variant="secondary" className="mt-3" onClick={() => setEditing(true)}>
            {t('planning.editPlan')}
          </Button>
        ))}
    </Card>
  );
}

/**
 * Relevés à valider (patron, conducteur de travaux). En ligne : un relevé validé devient
 * visible du client et se verrouille pour le chef de chantier. Un relevé « à vérifier » se
 * confirme d'abord (règle « à vérifier bloque la validation »).
 */
function ValidationPanel({ lots, entries }: { lots: LotRow[]; entries: ProgressEntryRow[] }) {
  const { t } = useTranslation();
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const pending = pendingReadings(lots, entries);
  if (pending.length === 0) return null;
  const ready = pending.filter((r) => r.state === 'pending').map((r) => r.entry.id);

  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await action();
      setMessage({ tone: 'ok', text });
      // Les téléphones (et celui-ci) reçoivent le nouvel état par la synchronisation.
      void syncClient.sync();
    } catch (error) {
      setMessage({
        tone: 'danger',
        text: t(`planning.validation.errors.${errorCode(error)}`, {
          defaultValue: t('planning.validation.errors.unknown'),
        }),
      });
    } finally {
      setBusy(false);
    }
  };

  const validate = () =>
    run(async () => {
      const result = await apiSend<ProgressValidateResponse>('POST', '/progress/validate', {
        ids: ready.slice(0, 200),
      });
      return t('planning.validation.validated', { count: result.validated });
    });

  const confirm = (id: string) =>
    run(async () => {
      await apiSend<ProgressConfirmResponse>('POST', '/progress/confirm', { ids: [id] });
      return t('planning.validation.confirmed');
    });

  return (
    <Card className="mb-4">
      <h2 className="text-xl font-bold">
        {t('planning.validation.title', { count: pending.length })}
      </h2>
      <p className="mt-1 text-base text-ink-soft">{t('planning.validation.help')}</p>
      <ul className="mt-3 divide-y-2 divide-line">
        {pending.slice(0, 20).map(({ entry, lot, state }) => (
          <li key={entry.id} className="py-2">
            <p className="text-base font-bold">
              {lot.name} · {formatDate(entry.date)}
            </p>
            <p className="text-base">{readingText(lot, entry)}</p>
            {entry.note && <p className="text-sm text-ink-soft">{entry.note}</p>}
            {state === 'review' && (
              <div className="mt-1 space-y-2">
                <p className="text-base font-bold text-danger">{t('planning.validation.review')}</p>
                <Button
                  variant="secondary"
                  disabled={!online || busy}
                  onClick={() => void confirm(entry.id)}
                >
                  {t('planning.validation.confirm')}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {pending.length > 20 && (
        <p className="text-sm text-muted">
          {t('planning.validation.more', { count: pending.length - 20 })}
        </p>
      )}
      {ready.length > 0 && (
        <Button
          icon={CheckCheck}
          className="mt-3"
          disabled={!online || busy}
          onClick={() => void validate()}
        >
          {t('planning.validation.validate', { count: Math.min(ready.length, 200) })}
        </Button>
      )}
      {!online && <p className="mt-2 text-sm text-muted">{t('planning.validation.offline')}</p>}
      {message && (
        <div className="mt-3">
          <Alert tone={message.tone}>{message.text}</Alert>
        </div>
      )}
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
  const { user } = useSession();
  const office = user ? canManageClientView(user.role) : false;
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
      {office && <ValidationPanel lots={data.lots} entries={data.entries} />}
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
              office={office}
            />
          ))}
        </div>
      )}

      {data.lots.length > 0 && user?.role !== 'viewer' && (
        <section className="mt-6 space-y-3">
          <h2 className="text-xl font-bold">{t('planning.share.title')}</h2>
          <p className="text-base text-ink-soft">{t('planning.share.help')}</p>
          <ExportButtons
            path={`/exports/progress?projectId=${active.id}`}
            title={t('planning.share.fileTitle', { name: active.name })}
            formats={['pdf']}
          />
          {office && (
            <Card>
              <Link
                to="/suivi-client"
                className="flex min-h-14 items-center gap-3 text-lg font-bold"
              >
                <Link2 aria-hidden="true" className="size-6 shrink-0" strokeWidth={2.25} />
                <span className="flex-1">
                  <span className="block">{t('planning.share.clientLinks')}</span>
                  <span className="block text-sm font-normal text-ink-soft">
                    {t('planning.share.clientLinksHelp')}
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="size-6 text-muted" />
              </Link>
            </Card>
          )}
        </section>
      )}
    </>
  );
}
