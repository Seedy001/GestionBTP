import {
  type Role,
  type WorkerRow,
  canErasePersonalData,
  canExportWorkerData,
} from '@chantier/shared';
import { Download, UserX } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Alert } from '../../components/form';
import { Button, ConfirmDialog } from '../../components/ui';
import { apiSend, errorCode } from '../../lib/api';
import { useOnline } from '../../sync/hooks';
import { syncClient } from '../../sync/runtime';
import { downloadPersonalData } from './privacyApi';

/**
 * Droits de l'ouvrier sur ses données : export (patron, conducteur, comptable) et effacement
 * (patron seulement). Les deux demandent du réseau : c'est le serveur qui fait foi.
 */
export function WorkerPrivacySection({ worker, role }: { worker: WorkerRow; role: Role }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const online = useOnline();
  const canExport = canExportWorkerData(role);
  const canErase = canErasePersonalData(role);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);

  if (!canExport && !canErase) return null;

  const exportData = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const name = await downloadPersonalData(
        `/privacy/workers/${worker.id}/export`,
        'donnees-ouvrier.json',
      );
      setMessage({ tone: 'ok', text: t('privacy.downloaded', { name }) });
    } catch {
      setMessage({ tone: 'danger', text: t('privacy.exportError') });
    } finally {
      setBusy(false);
    }
  };

  const erase = async () => {
    setConfirming(false);
    setBusy(true);
    setMessage(null);
    try {
      await apiSend('POST', `/privacy/workers/${worker.id}/erase`);
      // Le téléphone reçoit l'effacement par la synchronisation, comme les autres appareils.
      await syncClient.sync();
      void navigate('/ouvriers');
    } catch (error) {
      const code = errorCode(error);
      setMessage({
        tone: 'danger',
        text: t(`privacy.errors.${code}`, { defaultValue: t('privacy.errors.unknown') }),
      });
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 border-t-2 border-line pt-4">
      <h2 className="text-lg font-bold">{t('privacy.workerSection')}</h2>
      {canExport && (
        <Button
          variant="secondary"
          icon={Download}
          onClick={() => void exportData()}
          disabled={!online || busy}
        >
          {t('privacy.exportWorker')}
        </Button>
      )}
      {canErase && (
        <Button
          variant="secondary"
          icon={UserX}
          onClick={() => setConfirming(true)}
          disabled={!online || busy}
        >
          {t('privacy.eraseWorker')}
        </Button>
      )}
      {!online && <p className="text-sm text-muted">{t('privacy.offline')}</p>}
      {message && <Alert tone={message.tone}>{message.text}</Alert>}

      {confirming && (
        <ConfirmDialog
          title={t('privacy.eraseWorkerTitle', { name: worker.name })}
          confirmLabel={t('privacy.eraseWorker')}
          cancelLabel={t('common.cancel')}
          onConfirm={() => void erase()}
          onCancel={() => setConfirming(false)}
        >
          <p>{t('privacy.eraseWorkerBody')}</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
