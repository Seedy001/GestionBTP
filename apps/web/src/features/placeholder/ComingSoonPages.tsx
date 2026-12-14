import { canSeeAmounts } from '@chantier/shared';
import { Lock, Package, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { EmptyState, PageTitle } from '../../components/ui';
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

/** Onglet Finances : modules des Phases 4 et 5. Jamais de montant pour le chef de chantier. */
export function FinancesPage() {
  const { t } = useTranslation();
  const { user } = useSession();
  const allowed = user ? canSeeAmounts(user.role) : false;
  return (
    <>
      <PageTitle>{t('finances.title')}</PageTitle>
      {allowed ? (
        <EmptyState icon={Wallet} title={t('finances.emptyTitle')}>
          {t('finances.emptyBody')}
        </EmptyState>
      ) : (
        <EmptyState icon={Lock} title={t('finances.restrictedTitle')}>
          {t('finances.restrictedBody')}
        </EmptyState>
      )}
    </>
  );
}
