import {
  type WorkerRow,
  ENTITY_DEFINITIONS,
  canSeeAmounts,
  formatFcfa,
  isBelowSmig,
} from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, ArrowLeft, Plus, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Card, EmptyState, PageTitle } from '../../components/ui';
import { useCompanySettings } from '../../lib/settings';
import { useSession } from '../../sync/hooks';
import { db } from '../../sync/runtime';

/** Liste des ouvriers de l'entreprise, avec l'alerte SMIG sur les taux journaliers trop bas. */
export function WorkersPage() {
  const { t } = useTranslation();
  const { user } = useSession();
  const settings = useCompanySettings();
  const role = user?.role ?? 'viewer';
  const canWrite = ENTITY_DEFINITIONS.worker.writeRoles.includes(role);
  const showAmounts = canSeeAmounts(role);

  const workers = useLiveQuery(async () => {
    const [rows, links] = await Promise.all([db.worker.toArray(), db.projectWorker.toArray()]);
    return rows
      .filter((w) => !w.deletedAt)
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
      .map((worker) => ({
        worker,
        sites: links.filter((l) => l.workerId === worker.id && !l.deletedAt).length,
      }));
  });

  if (workers === undefined) return null;

  const belowSmig = (worker: WorkerRow) =>
    showAmounts &&
    worker.payType !== 'tacheron' &&
    typeof worker.dailyRate === 'number' &&
    isBelowSmig(worker.dailyRate, settings.hoursPerDay, settings.payroll);

  return (
    <>
      <Link to="/plus" className="mb-2 inline-flex min-h-12 items-center gap-2 font-bold">
        <ArrowLeft aria-hidden="true" className="size-5" /> {t('common.back')}
      </Link>
      <PageTitle aside={t('workers.count', { count: workers.length })}>
        {t('workers.title')}
      </PageTitle>
      {canWrite && (
        <Link
          to="/ouvriers/nouveau"
          className="mb-4 flex min-h-14 items-center justify-center gap-2 rounded-xl bg-ink px-5 text-lg font-bold text-white"
        >
          <Plus aria-hidden="true" className="size-6" strokeWidth={2.5} />
          {t('workers.add')}
        </Link>
      )}
      {workers.length === 0 ? (
        <EmptyState icon={Users} title={t('workers.emptyTitle')}>
          {t('workers.emptyBody')}
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {workers.map(({ worker, sites }) => (
            <li key={worker.id}>
              <Link to={`/ouvriers/${worker.id}`} className="block">
                <Card>
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="text-xl font-bold">{worker.name}</h2>
                    <span className="shrink-0 rounded-full bg-surface px-3 py-1 text-sm font-bold">
                      {t(`workers.payTypes.${worker.payType ?? 'journalier'}`)}
                    </span>
                  </div>
                  <p className="text-base text-ink-soft">
                    {[worker.trade, worker.phone].filter(Boolean).join(' · ') ||
                      t('workers.noTrade')}
                  </p>
                  {showAmounts && typeof worker.dailyRate === 'number' && (
                    <p className="mt-1 text-lg font-bold">
                      {t('workers.rateValue', { amount: formatFcfa(worker.dailyRate) })}
                    </p>
                  )}
                  <p className="mt-1 text-base font-semibold text-ink-soft">
                    {t('workers.sites', { count: sites })}
                  </p>
                  {belowSmig(worker) && (
                    <p className="mt-2 flex items-center gap-2 text-base font-bold text-danger">
                      <AlertTriangle aria-hidden="true" className="size-5 shrink-0" />
                      {t('workers.belowSmigShort')}
                    </p>
                  )}
                  {!worker.informedAt && (
                    <p className="mt-1 text-sm font-semibold text-muted">
                      {t('privacy.notInformed')}
                    </p>
                  )}
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
