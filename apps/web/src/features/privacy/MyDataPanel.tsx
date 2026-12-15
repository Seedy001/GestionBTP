import { ChevronRight, Download, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Alert } from '../../components/form';
import { Button, Card } from '../../components/ui';
import { useOnline } from '../../sync/hooks';
import { downloadPersonalData } from './privacyApi';

/** « Mes données » : relire la note et télécharger ce que l'application garde sur soi. */
export function MyDataPanel() {
  const { t } = useTranslation();
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);

  const download = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const name = await downloadPersonalData('/privacy/me/export', 'mes-donnees.json');
      setMessage({ tone: 'ok', text: t('privacy.downloaded', { name }) });
    } catch {
      setMessage({ tone: 'danger', text: t('privacy.exportError') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <h2 className="flex items-center gap-2 text-xl font-bold">
        <ShieldCheck aria-hidden="true" className="size-6" strokeWidth={2.25} />
        {t('privacy.panelTitle')}
      </h2>
      <ul className="mt-2 divide-y-2 divide-line">
        <li>
          <Link
            to="/confidentialite"
            className="flex min-h-14 items-center gap-3 text-lg font-bold"
          >
            <span className="flex-1">{t('privacy.readNotice')}</span>
            <ChevronRight aria-hidden="true" className="size-6 text-muted" />
          </Link>
        </li>
        <li>
          <Link
            to="/confidentialite/ouvriers"
            className="flex min-h-14 items-center gap-3 text-lg font-bold"
          >
            <span className="flex-1">{t('privacy.workerNotice')}</span>
            <ChevronRight aria-hidden="true" className="size-6 text-muted" />
          </Link>
        </li>
      </ul>
      <div className="mt-3 grid gap-3">
        <Button
          variant="secondary"
          icon={Download}
          onClick={() => void download()}
          disabled={!online || busy}
        >
          {t('privacy.downloadMine')}
        </Button>
        {!online && <p className="-mt-1 text-sm text-muted">{t('privacy.offline')}</p>}
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
      </div>
    </Card>
  );
}
