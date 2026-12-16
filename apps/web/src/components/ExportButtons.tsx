import { FileSpreadsheet, Share2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiFile, errorCode } from '../lib/api';
import { useOnline } from '../sync/hooks';
import { Alert } from './form';
import { Button } from './ui';

/** Ce que le téléphone sait faire du fichier : le partager (WhatsApp…) ou le télécharger. */
export function canShareFile(file: File): boolean {
  return typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
}

function download(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * Partage un fichier produit par le serveur. Sur téléphone, la feuille de partage du système
 * propose WhatsApp ; ailleurs (ordinateur, navigateur sans partage de fichiers), il est téléchargé.
 * Renvoie `shared`, `downloaded` ou `cancelled`.
 */
export async function shareOrDownload(
  file: File,
  title: string,
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  if (canShareFile(file)) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
      // Partage refusé par le navigateur : on retombe sur le téléchargement.
    }
  }
  download(file);
  return 'downloaded';
}

/**
 * Deux boutons pour un document : « Partager » (PDF, vers WhatsApp) et « Excel ».
 * `path` est la route d'export sans le format ; `title` sert au partage et au nom de secours.
 */
export function ExportButtons({
  path,
  title,
  formats = ['pdf', 'xlsx'],
}: {
  path: string;
  title: string;
  /** Formats proposés (le journal de chantier n'existe qu'en PDF). */
  formats?: readonly ('pdf' | 'xlsx')[];
}) {
  const { t } = useTranslation();
  const online = useOnline();
  const [busy, setBusy] = useState<'pdf' | 'xlsx' | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);

  const run = async (format: 'pdf' | 'xlsx') => {
    setBusy(format);
    setMessage(null);
    try {
      const separator = path.includes('?') ? '&' : '?';
      const file = await apiFile(`${path}${separator}format=${format}`, `${title}.${format}`);
      const outcome = await shareOrDownload(file, title);
      if (outcome === 'downloaded') {
        setMessage({ tone: 'ok', text: t('exports.downloaded', { name: file.name }) });
      }
    } catch (error) {
      setMessage({
        tone: 'danger',
        text: t(`exports.errors.${errorCode(error)}`, {
          defaultValue: t('exports.errors.unknown'),
        }),
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2">
      <div className={`grid gap-3 ${formats.length > 1 ? 'grid-cols-2' : ''}`}>
        {formats.includes('pdf') && (
          <Button icon={Share2} disabled={!online || busy !== null} onClick={() => void run('pdf')}>
            {busy === 'pdf' ? t('exports.preparing') : t('exports.share')}
          </Button>
        )}
        {formats.includes('xlsx') && (
          <Button
            variant="secondary"
            icon={FileSpreadsheet}
            disabled={!online || busy !== null}
            onClick={() => void run('xlsx')}
          >
            {busy === 'xlsx' ? t('exports.preparing') : t('exports.excel')}
          </Button>
        )}
      </div>
      {!online && <p className="text-sm text-muted">{t('exports.offline')}</p>}
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
    </div>
  );
}
