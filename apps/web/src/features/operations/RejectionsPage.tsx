import { type RejectionReport, formatDate, formatTime } from '@chantier/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Alert } from '../../components/form';
import { Card, PageTitle } from '../../components/ui';
import { apiGet } from '../../lib/api';
import { useOnline } from '../../sync/hooks';

const PERIODS = [7, 30, 90] as const;

/**
 * Saisies refusées par le serveur, toutes équipes confondues : le patron voit si un téléphone
 * ou un chef de chantier a besoin d'aide (rôle, élément clôturé, ouvrier supprimé…).
 */
export function RejectionsPage() {
  const { t } = useTranslation();
  const online = useOnline();
  const [days, setDays] = useState<(typeof PERIODS)[number]>(7);

  const report = useQuery({
    queryKey: ['rejections', days],
    queryFn: () => apiGet<RejectionReport>(`/operations/rejections?days=${days}`),
    enabled: online,
  });

  return (
    <>
      <Link to="/plus" className="mb-2 inline-flex min-h-12 items-center gap-2 font-bold">
        <ArrowLeft aria-hidden="true" className="size-5" /> {t('common.back')}
      </Link>
      <PageTitle>{t('rejections.title')}</PageTitle>
      <p className="mb-4 text-base text-ink-soft">{t('rejections.intro')}</p>

      {!online ? (
        <Alert tone="warn">{t('common.onlineOnly')}</Alert>
      ) : (
        <div className="space-y-4">
          <div role="group" aria-label={t('rejections.period')} className="grid grid-cols-3 gap-2">
            {PERIODS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={days === value}
                onClick={() => setDays(value)}
                className={`min-h-12 rounded-xl border-2 text-base font-bold ${
                  days === value ? 'border-ink bg-ink text-white' : 'border-line'
                }`}
              >
                {t('rejections.days', { count: value })}
              </button>
            ))}
          </div>

          {report.isError && <Alert tone="danger">{t('rejections.loadError')}</Alert>}

          {report.data && (
            <>
              <Card>
                <p className="text-lg font-bold">
                  {t('rejections.summary', {
                    rejected: report.data.rejected,
                    count: report.data.received,
                  })}
                </p>
                {report.data.byCode.length > 0 && (
                  <ul className="mt-2 space-y-1">
                    {report.data.byCode.map(({ code, count }) => (
                      <li key={code} className="flex justify-between gap-3 text-base">
                        <span>{t(`sync.reasons.${code}`)}</span>
                        <span className="font-bold">{count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              {report.data.latest.length === 0 ? (
                <p className="text-base text-muted">{t('rejections.empty')}</p>
              ) : (
                <Card>
                  <h2 className="text-xl font-bold">{t('rejections.latest')}</h2>
                  <ul className="mt-2 divide-y-2 divide-line">
                    {report.data.latest.map((item) => (
                      <li key={item.mutationId} className="py-3">
                        <p className="text-base font-bold">
                          {t(`sync.ops.${item.op}`)} ·{' '}
                          {t(`sync.entities.${item.entity}`, { defaultValue: item.entity })}
                        </p>
                        <p className="text-base">{t(`sync.reasons.${item.code}`)}</p>
                        <p className="text-sm text-ink-soft">
                          {t('rejections.by', {
                            name: item.userName,
                            date: formatDate(item.receivedAt),
                            time: formatTime(item.receivedAt),
                          })}
                        </p>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
