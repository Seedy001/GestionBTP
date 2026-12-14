import {
  type AttendanceRow,
  apiErrorSchema,
  attendanceConfirmResponseSchema,
  attendanceValidateResponseSchema,
  canValidateAttendance,
  formatDate,
  todayInDakar,
} from '@chantier/shared';
import { TransportError } from '@chantier/sync-client';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, ArrowLeft, ChevronLeft, ChevronRight, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router';
import { Button, Card, EmptyState, PageTitle } from '../../components/ui';
import { useActiveProject } from '../../lib/activeProject';
import { useOnline, useSession } from '../../sync/hooks';
import { db, session, syncClient } from '../../sync/runtime';
import { type Period, addDays, periodRange } from './dates';

interface ReviewLine {
  attendance: AttendanceRow;
  workerName: string;
}

type Feedback =
  | { kind: 'validated'; count: number }
  | { kind: 'confirmed'; count: number }
  | { kind: 'error'; key: string };

/** Appel en ligne uniquement : la validation engage la paie, elle se fait avec le serveur. */
async function post(path: string, body: unknown): Promise<unknown> {
  const response = await session.fetch(
    path,
    { method: 'POST', body: JSON.stringify(body) },
    await syncClient.deviceId(),
  );
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsed = apiErrorSchema.safeParse(json);
    throw new Error(parsed.success ? parsed.data.error.code : `http_${response.status}`);
  }
  return json;
}

/**
 * Validation des pointages par le conducteur de travaux (ou le gérant), au jour ou à la semaine.
 * Un pointage validé ne peut plus être changé par le chef de chantier ; c'est la base de la paie.
 * Les pointages « à vérifier » (deux saisies différentes fusionnées) bloquent la validation de
 * leur période tant qu'un responsable ne les a pas confirmés ou corrigés.
 */
export function ValidationPage() {
  const { t } = useTranslation();
  const { user } = useSession();
  const online = useOnline();
  const { projects, active } = useActiveProject();
  const [period, setPeriod] = useState<Period>('week');
  const [anchor, setAnchor] = useState(todayInDakar);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const { from, to } = periodRange(period, anchor);
  const projectId = active?.id;

  const summary = useLiveQuery(async () => {
    if (!projectId) return undefined;
    const rows = (
      await db.attendance
        .where('[projectId+date]')
        .between([projectId, from], [projectId, to], true, true)
        .toArray()
    ).filter((row) => !row.deletedAt);
    const open = rows.filter((row) => !row.validatedAt);
    const toReview = open.filter((row) => row.needsReview);
    const workers = await db.worker.bulkGet(toReview.map((row) => row.workerId));
    const review: ReviewLine[] = toReview
      .map((attendance, index) => ({
        attendance,
        workerName: workers[index]?.name ?? '—',
      }))
      .sort(
        (a, b) =>
          a.attendance.date.localeCompare(b.attendance.date) ||
          a.workerName.localeCompare(b.workerName, 'fr'),
      );
    return { total: rows.length, open: open.length, review };
  }, [projectId, from, to]);

  if (!user || !canValidateAttendance(user.role)) return <Navigate to="/" replace />;
  if (projects === undefined) return null;

  const move = (direction: -1 | 1) => {
    setFeedback(null);
    setAnchor((current) => addDays(current, direction * (period === 'week' ? 7 : 1)));
  };

  const run = async (action: () => Promise<Feedback>) => {
    setBusy(true);
    setFeedback(null);
    try {
      setFeedback(await action());
      await syncClient.sync();
    } catch (error) {
      const key =
        error instanceof TransportError
          ? error.kind === 'network'
            ? 'offline'
            : 'server'
          : error instanceof Error && ['needs_review', 'not_found'].includes(error.message)
            ? error.message
            : 'server';
      setFeedback({ kind: 'error', key });
    } finally {
      setBusy(false);
    }
  };

  const validate = () =>
    run(async () => {
      const body = attendanceValidateResponseSchema.parse(
        await post('/attendance/validate', { projectId, from, to }),
      );
      return { kind: 'validated', count: body.validated };
    });

  const confirm = (ids: string[]) =>
    run(async () => {
      const body = attendanceConfirmResponseSchema.parse(
        await post('/attendance/confirm', { ids }),
      );
      return { kind: 'confirmed', count: body.confirmed };
    });

  const title = (
    <PageTitle>
      <Link to="/" aria-label={t('common.back')} className="mr-2 inline-flex align-middle">
        <ArrowLeft aria-hidden="true" className="size-7" strokeWidth={2.5} />
      </Link>
      {t('validation.title')}
    </PageTitle>
  );

  if (!active) {
    return (
      <>
        {title}
        <EmptyState icon={ShieldCheck} title={t('today.noProjectTitle')}>
          {t('today.noProjectBody')}
        </EmptyState>
      </>
    );
  }

  const review = summary?.review ?? [];
  const canValidate = online && !busy && review.length === 0 && (summary?.open ?? 0) > 0;

  return (
    <>
      {title}
      <p className="-mt-2 mb-4 text-xl font-bold">{active.name}</p>

      <div className="mb-3 grid grid-cols-2 gap-2" role="group" aria-label={t('validation.period')}>
        {(['week', 'day'] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={period === option}
            onClick={() => {
              setPeriod(option);
              setFeedback(null);
            }}
            className={`min-h-14 rounded-xl border-2 text-lg font-bold ${
              period === option ? 'border-ink bg-ink text-white' : 'border-line bg-paper'
            }`}
          >
            {t(`validation.periods.${option}`)}
          </button>
        ))}
      </div>

      <div className="mb-4 flex items-center gap-2">
        <button
          type="button"
          onClick={() => move(-1)}
          aria-label={t('validation.previous')}
          className="flex size-14 shrink-0 items-center justify-center rounded-xl border-2 border-ink bg-paper"
        >
          <ChevronLeft aria-hidden="true" className="size-7" strokeWidth={2.5} />
        </button>
        <p className="flex-1 text-center text-lg font-bold" data-testid="validation-range">
          {from === to
            ? formatDate(from)
            : t('validation.range', { from: formatDate(from), to: formatDate(to) })}
        </p>
        <button
          type="button"
          onClick={() => move(1)}
          aria-label={t('validation.next')}
          className="flex size-14 shrink-0 items-center justify-center rounded-xl border-2 border-ink bg-paper"
        >
          <ChevronRight aria-hidden="true" className="size-7" strokeWidth={2.5} />
        </button>
      </div>

      <Card>
        <p className="text-lg font-bold" data-testid="validation-summary">
          {t('validation.summary', {
            open: summary?.open ?? 0,
            validated: (summary?.total ?? 0) - (summary?.open ?? 0),
          })}
        </p>
        <p className="mt-1 text-sm text-muted">{t('validation.localNote')}</p>

        {review.length > 0 && (
          <div className="mt-4 border-t-2 border-line pt-4">
            <h2 className="flex items-center gap-2 text-lg font-bold text-warn">
              <AlertTriangle aria-hidden="true" className="size-6" />
              {t('validation.reviewTitle', { count: review.length })}
            </h2>
            <p className="text-sm text-ink-soft">{t('validation.reviewHelp')}</p>
            <ul className="mt-2 space-y-2">
              {review.map(({ attendance, workerName }) => (
                <li key={attendance.id} className="rounded-xl bg-warn-soft p-3">
                  <p className="text-base font-bold">
                    {workerName} · {formatDate(attendance.date)}
                  </p>
                  <p className="text-sm text-ink-soft">
                    {t(`attendance.status.${attendance.status}`)}
                  </p>
                  <Button
                    variant="secondary"
                    className="mt-2"
                    disabled={!online || busy}
                    onClick={() => void confirm([attendance.id])}
                  >
                    {t('validation.confirmOne')}
                  </Button>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-sm text-muted">{t('validation.fixHint')}</p>
          </div>
        )}

        <Button
          icon={ShieldCheck}
          className="mt-4"
          disabled={!canValidate}
          onClick={() => void validate()}
        >
          {t(period === 'week' ? 'validation.validateWeek' : 'validation.validateDay')}
        </Button>
        {!online && <p className="mt-2 text-sm font-bold text-danger">{t('validation.offline')}</p>}
      </Card>

      {feedback && (
        <p
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`mt-4 rounded-xl p-3 text-base font-semibold ${
            feedback.kind === 'error' ? 'bg-danger-soft text-danger' : 'bg-ok-soft text-ok'
          }`}
        >
          {feedback.kind === 'error'
            ? t(`validation.errors.${feedback.key}`)
            : t(`validation.${feedback.kind}`, { count: feedback.count })}
        </p>
      )}
    </>
  );
}
