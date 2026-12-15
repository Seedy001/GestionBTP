import { canSeeAmounts } from '@chantier/shared';
import { ChevronRight, HandCoins, Lock, Package, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Card, EmptyState, PageTitle } from '../../components/ui';
import { useSession } from '../../sync/hooks';

/** Onglet Stock : module de la Phase 3. */
export function StockPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageTitle>{t('stock.title')}</PageTitle>
      <EmptyState icon={Package} title={t('stock.emptyTitle')}>
        {t('stock.emptyBody')}
      </EmptyState>
    </>
  );
}

/**
 * Onglet Finances : la paie des ouvriers (étape 2), puis les modules des Phases 4 et 5.
 * Jamais de montant pour le chef de chantier.
 */
export function FinancesPage() {
  const { t } = useTranslation();
  const { user } = useSession();
  const allowed = user ? canSeeAmounts(user.role) : false;
  return (
    <>
      <PageTitle>{t('finances.title')}</PageTitle>
      {allowed ? (
        <div className="space-y-4">
          <Card>
            <Link to="/paie" className="flex min-h-14 items-center gap-3 text-lg font-bold">
              <HandCoins aria-hidden="true" className="size-6 shrink-0" strokeWidth={2.25} />
              <span className="flex-1">
                <span className="block">{t('finances.payroll')}</span>
                <span className="block text-sm font-normal text-ink-soft">
                  {t('finances.payrollHelp')}
                </span>
              </span>
              <ChevronRight aria-hidden="true" className="size-6 text-muted" />
            </Link>
          </Card>
          <EmptyState icon={Wallet} title={t('finances.emptyTitle')}>
            {t('finances.emptyBody')}
          </EmptyState>
        </div>
      ) : (
        <EmptyState icon={Lock} title={t('finances.restrictedTitle')}>
          {t('finances.restrictedBody')}
        </EmptyState>
      )}
    </>
  );
}
