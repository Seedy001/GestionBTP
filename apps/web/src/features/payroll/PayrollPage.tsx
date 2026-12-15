import {
  type PayPeriodDetail,
  type PayPeriodSummary,
  type PayrollLine,
  type PayrollPreview,
  formatDate,
  formatFcfa,
  todayInDakar,
} from '@chantier/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Lock,
  LockOpen,
  Settings,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ExportButtons } from '../../components/ExportButtons';
import { Alert, SelectField, TextField } from '../../components/form';
import { Button, Card, ConfirmDialog, EmptyState, PageTitle } from '../../components/ui';
import { useActiveProject } from '../../lib/activeProject';
import { apiGet, apiSend, errorCode } from '../../lib/api';
import { useCompanySettings } from '../../lib/settings';
import { useOnline, useSession } from '../../sync/hooks';
import { addDays, mondayOf } from '../validation/dates';

/** Première période proposée : la semaine en cours (paie à 7 jours) ou les N derniers jours. */
export function defaultPeriod(today: string, days: number): { from: string; to: string } {
  const from = days === 7 ? mondayOf(today) : addDays(today, 1 - days);
  return { from, to: addDays(from, days - 1) };
}

function hoursText(
  t: (key: string, options?: Record<string, unknown>) => string,
  line: PayrollLine,
) {
  const parts = [t('payroll.days', { count: line.daysWorked })];
  if (line.overtimeHours > 0) parts.push(t('payroll.overtime', { count: line.overtimeHours }));
  if (line.nightHours > 0) parts.push(t('payroll.night', { count: line.nightHours }));
  const special = line.hours.sunday + line.hours.sundayNight;
  if (special > 0) parts.push(t('payroll.sunday', { count: special }));
  const holiday = line.hours.holiday + line.hours.holidayNight;
  if (holiday > 0) parts.push(t('payroll.holiday', { count: holiday }));
  // Retards payés en entier : affichés pour que le comptable décide d'une éventuelle retenue.
  if (line.lateDays > 0) {
    parts.push(
      line.lateMinutes > 0
        ? t('payroll.lateMinutes', { count: line.lateDays, minutes: line.lateMinutes })
        : t('payroll.late', { count: line.lateDays }),
    );
  }
  return parts.join(' · ');
}

/** Lignes d'une paie (aperçu ou paie clôturée). */
function PayrollLines({ payroll }: { payroll: PayrollPreview }) {
  const { t } = useTranslation();
  if (payroll.lines.length === 0) {
    return <p className="text-base text-muted">{t('payroll.noLines')}</p>;
  }
  return (
    <>
      <ul className="divide-y-2 divide-line" data-testid="payroll-lines">
        {payroll.lines.map((line) => (
          <li key={line.workerId} className="py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-lg font-bold">{line.name}</p>
                <p className="text-sm text-ink-soft">{line.trade}</p>
              </div>
              <p className="shrink-0 text-lg font-extrabold">
                {line.excluded ? t('payroll.excluded') : formatFcfa(line.gross)}
              </p>
            </div>
            {line.excluded ? (
              <p className="mt-1 text-sm text-muted">{t('payroll.tacheronNote')}</p>
            ) : (
              <p className="mt-1 text-sm text-ink-soft">
                {hoursText(t, line)}
                {line.premiums > 0 &&
                  ` · ${t('payroll.premiums', { amount: formatFcfa(line.premiums) })}`}
              </p>
            )}
            {line.belowSmig && (
              <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-warn px-2 py-0.5 text-xs font-bold text-white">
                <AlertTriangle aria-hidden="true" className="size-3.5" strokeWidth={2.5} />
                {t('payroll.belowSmig')}
              </p>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-3 flex justify-between border-t-2 border-ink pt-3 text-xl font-extrabold">
        <span>{t('payroll.total')}</span>
        <span data-testid="payroll-total">{formatFcfa(payroll.total)}</span>
      </p>
      {payroll.holidays.length > 0 && (
        <p className="mt-2 text-sm text-ink-soft">
          {t('payroll.holidaysInPeriod')}{' '}
          {payroll.holidays.map((h) => `${formatDate(h.date)} (${h.name})`).join(', ')}
        </p>
      )}
    </>
  );
}

/**
 * Paie des ouvriers d'un chantier : aperçu de la période, clôture (qui verrouille les pointages),
 * paies déjà clôturées. Réservé aux profils qui voient les montants ; en ligne uniquement.
 */
export function PayrollPage() {
  const { t } = useTranslation();
  const online = useOnline();
  const { user } = useSession();
  const settings = useCompanySettings();
  const { projects, active } = useActiveProject();
  const queryClient = useQueryClient();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [range, setRange] = useState(() => defaultPeriod(todayInDakar(), settings.payPeriodDays));
  const [confirming, setConfirming] = useState<'close' | 'reopen' | null>(null);
  const [openPeriodId, setOpenPeriodId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);

  const selectedId = projectId ?? active?.id ?? null;
  const isOwner = user?.role === 'owner';
  const query = selectedId ? `projectId=${selectedId}&from=${range.from}&to=${range.to}` : '';

  const preview = useQuery({
    queryKey: ['payroll', 'preview', selectedId, range.from, range.to],
    queryFn: () => apiGet<PayrollPreview>(`/payroll/preview?${query}`),
    enabled: online && !!selectedId && range.from <= range.to,
    retry: false,
  });
  const periods = useQuery({
    queryKey: ['payroll', 'periods', selectedId],
    queryFn: () =>
      apiGet<{ periods: PayPeriodSummary[] }>(`/payroll/periods?projectId=${selectedId}`),
    enabled: online && !!selectedId,
  });
  const detail = useQuery({
    queryKey: ['payroll', 'period', openPeriodId],
    queryFn: () => apiGet<PayPeriodDetail>(`/payroll/periods/${openPeriodId}`),
    enabled: online && !!openPeriodId,
  });

  const errorText = (error: unknown) =>
    t(`payroll.errors.${errorCode(error)}`, { defaultValue: t('payroll.errors.unknown') });

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['payroll'] });

  const close = useMutation({
    mutationFn: () =>
      apiSend<PayPeriodDetail>('POST', '/payroll/close', { projectId: selectedId, ...range }),
    onSuccess: (closed) => {
      setMessage({ tone: 'ok', text: t('payroll.closed') });
      setOpenPeriodId(closed.id);
      refresh();
    },
    onError: (error) => setMessage({ tone: 'danger', text: errorText(error) }),
  });
  const reopen = useMutation({
    mutationFn: (id: string) => apiSend('POST', `/payroll/periods/${id}/reopen`),
    onSuccess: () => {
      setMessage({ tone: 'ok', text: t('payroll.reopened') });
      setOpenPeriodId(null);
      refresh();
    },
    onError: (error) => setMessage({ tone: 'danger', text: errorText(error) }),
  });

  const shift = (direction: 1 | -1) => {
    const days = settings.payPeriodDays * direction;
    setRange((r) => ({ from: addDays(r.from, days), to: addDays(r.to, days) }));
    setMessage(null);
  };

  const back = (
    <Link to="/finances" className="mb-2 inline-flex min-h-12 items-center gap-2 font-bold">
      <ArrowLeft aria-hidden="true" className="size-5" /> {t('common.back')}
    </Link>
  );

  if (!online) {
    return (
      <>
        {back}
        <PageTitle>{t('payroll.title')}</PageTitle>
        <Alert tone="warn">{t('common.onlineOnly')}</Alert>
      </>
    );
  }
  if (projects !== undefined && projects.length === 0) {
    return (
      <>
        {back}
        <PageTitle>{t('payroll.title')}</PageTitle>
        <EmptyState icon={Lock} title={t('payroll.noProjectTitle')}>
          {t('payroll.noProjectBody')}
        </EmptyState>
      </>
    );
  }

  const data = preview.data;
  const canClose = !!data && data.unvalidated === 0 && data.lines.some((l) => !l.excluded);
  const openDetail = detail.data;

  return (
    <>
      {back}
      <PageTitle>{t('payroll.title')}</PageTitle>

      <div className="space-y-4">
        <Card className="space-y-3">
          <SelectField
            label={t('payroll.project')}
            value={selectedId ?? ''}
            onChange={(e) => {
              setProjectId(e.target.value);
              setOpenPeriodId(null);
              setMessage(null);
            }}
          >
            {(projects ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </SelectField>
          <div className="grid grid-cols-2 gap-3">
            <TextField
              label={t('payroll.from')}
              type="date"
              value={range.from}
              onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
            />
            <TextField
              label={t('payroll.to')}
              type="date"
              value={range.to}
              onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Button variant="secondary" icon={ChevronLeft} onClick={() => shift(-1)}>
              {t('payroll.previous')}
            </Button>
            <Button variant="secondary" icon={ChevronRight} onClick={() => shift(1)}>
              {t('payroll.next')}
            </Button>
          </div>
        </Card>

        {message && <Alert tone={message.tone}>{message.text}</Alert>}

        <Card>
          <h2 className="mb-2 text-xl font-bold">{t('payroll.preview')}</h2>
          {preview.isError && <Alert>{errorText(preview.error)}</Alert>}
          {preview.isPending && <p className="text-base text-muted">{t('common.loading')}</p>}
          {data && (
            <>
              {data.unvalidated > 0 && (
                <div className="mb-3">
                  <Alert tone="warn">{t('payroll.unvalidated', { count: data.unvalidated })}</Alert>
                </div>
              )}
              <PayrollLines payroll={data} />
              <div className="mt-4">
                <Button
                  icon={Lock}
                  disabled={!canClose || close.isPending}
                  onClick={() => setConfirming('close')}
                >
                  {t('payroll.close')}
                </Button>
                <p className="mt-2 text-sm text-muted">{t('payroll.closeHelp')}</p>
              </div>
            </>
          )}
        </Card>

        <Card>
          <h2 className="mb-2 text-xl font-bold">{t('payroll.closedTitle')}</h2>
          {periods.data && periods.data.periods.length === 0 && (
            <p className="text-base text-muted">{t('payroll.noClosed')}</p>
          )}
          <ul className="divide-y-2 divide-line">
            {periods.data?.periods.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => setOpenPeriodId(openPeriodId === p.id ? null : p.id)}
                  aria-expanded={openPeriodId === p.id}
                  className="flex min-h-14 w-full items-center justify-between gap-3 py-2 text-left"
                >
                  <span>
                    <span className="block text-base font-bold">
                      {t('payroll.periodLabel', { from: formatDate(p.from), to: formatDate(p.to) })}
                    </span>
                    <span className="block text-sm text-ink-soft">
                      {t(`payroll.status.${p.status}`)} ·{' '}
                      {t('payroll.workers', { count: p.workers })}
                    </span>
                  </span>
                  <span className="shrink-0 text-lg font-extrabold">{formatFcfa(p.total)}</span>
                </button>
                {openPeriodId === p.id && openDetail && (
                  <div className="pb-4">
                    <PayrollLines payroll={openDetail} />
                    <div className="mt-3 space-y-3">
                      <ExportButtons
                        path={`/exports/payroll/${openDetail.id}`}
                        title={t('payroll.exportTitle', {
                          from: formatDate(openDetail.from),
                          to: formatDate(openDetail.to),
                        })}
                      />
                      {isOwner && openDetail.status === 'cloturee' && (
                        <Button
                          variant="secondary"
                          icon={LockOpen}
                          onClick={() => setConfirming('reopen')}
                        >
                          {t('payroll.reopen')}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>

        {selectedId && range.from <= range.to && (
          <Card>
            <h2 className="mb-1 text-xl font-bold">{t('payroll.sheetTitle')}</h2>
            <p className="mb-3 text-sm text-muted">{t('payroll.sheetHelp')}</p>
            <ExportButtons
              path={`/exports/attendance?${query}`}
              title={t('exports.sheetName', {
                from: formatDate(range.from),
                to: formatDate(range.to),
              })}
            />
          </Card>
        )}

        {isOwner && (
          <Link
            to="/entreprise"
            className="flex min-h-14 items-center gap-2 text-base font-bold text-ink-soft"
          >
            <Settings aria-hidden="true" className="size-5" /> {t('payroll.settingsLink')}
          </Link>
        )}
      </div>

      {confirming === 'close' && data && (
        <ConfirmDialog
          title={t('payroll.closeConfirmTitle')}
          confirmLabel={t('payroll.close')}
          cancelLabel={t('common.cancel')}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            setConfirming(null);
            setMessage(null);
            close.mutate();
          }}
        >
          <p>
            {t('payroll.closeConfirmBody', {
              from: formatDate(data.from),
              to: formatDate(data.to),
              total: formatFcfa(data.total),
            })}
          </p>
        </ConfirmDialog>
      )}
      {confirming === 'reopen' && openDetail && (
        <ConfirmDialog
          title={t('payroll.reopenConfirmTitle')}
          confirmLabel={t('payroll.reopen')}
          cancelLabel={t('common.cancel')}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            setConfirming(null);
            setMessage(null);
            reopen.mutate(openDetail.id);
          }}
        >
          <p>{t('payroll.reopenConfirmBody')}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
