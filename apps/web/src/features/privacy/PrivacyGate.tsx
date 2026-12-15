import { PRIVACY_NOTICE_VERSION } from '@chantier/shared';
import { ShieldCheck } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from '../../components/form';
import { Button, PageTitle } from '../../components/ui';
import { useSession } from '../../sync/hooks';
import { PrivacyNotice } from './PrivacyNotice';
import { acceptPrivacyNotice } from './privacyApi';

const LATER_KEY = 'cf.privacyLater';

function postponed(): boolean {
  try {
    return sessionStorage.getItem(LATER_KEY) === PRIVACY_NOTICE_VERSION;
  } catch {
    return false;
  }
}

/**
 * Après la connexion, montre une fois la note sur les données personnelles (et à chaque nouvelle
 * version de la note). « Lire plus tard » ne bloque jamais le travail : la note revient au
 * prochain lancement de l'application.
 */
export function PrivacyGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const [later, setLater] = useState(postponed);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!user || user.privacyNoticeVersion === PRIVACY_NOTICE_VERSION || later) return children;

  const accept = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await acceptPrivacyNotice(user);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const postpone = () => {
    try {
      sessionStorage.setItem(LATER_KEY, PRIVACY_NOTICE_VERSION);
    } catch {
      // Stockage indisponible : la note reviendra au prochain affichage.
    }
    setLater(true);
  };

  return (
    <main className="mx-auto max-w-xl p-4 pb-10">
      <PageTitle>{t('privacy.title')}</PageTitle>
      <PrivacyNotice kind="account" />
      <div className="mt-6 grid gap-3">
        {failed && <Alert>{t('privacy.acceptError')}</Alert>}
        <Button icon={ShieldCheck} onClick={() => void accept()} disabled={busy}>
          {t('privacy.accept')}
        </Button>
        <Button variant="secondary" onClick={postpone}>
          {t('privacy.later')}
        </Button>
      </div>
    </main>
  );
}
