import { useTranslation } from 'react-i18next';
import { PageTitle } from '../../components/ui';
import { PrivacyNotice } from './PrivacyNotice';

/** Page de la note, consultable à tout moment depuis « Plus » ou la fiche d'un ouvrier. */
export function PrivacyNoticePage({ kind }: { kind: 'account' | 'worker' }) {
  const { t } = useTranslation();
  return (
    <>
      <PageTitle>{t(kind === 'account' ? 'privacy.title' : 'privacy.workerTitle')}</PageTitle>
      <PrivacyNotice kind={kind} />
    </>
  );
}
