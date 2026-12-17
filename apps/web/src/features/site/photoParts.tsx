import type { PhotoRow } from '@chantier/shared';
import { Camera, CloudOff, Eye, ImageOff } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type PreparedPhoto, preparePhoto } from '../../lib/photos';
import { syncClient } from '../../sync/runtime';

/**
 * Vignette d'une photo : le fichier du téléphone, ou téléchargé (puis gardé) s'il vient d'un
 * autre téléphone. Hors ligne et pas encore téléchargée : un cadre vide.
 */
export function PhotoThumb({
  photo,
  className = '',
  onOpen,
  shownToClient = false,
}: {
  photo: Pick<PhotoRow, 'id' | 'caption' | 'uploadStatus' | 'serverSeq'>;
  className?: string;
  onOpen?: () => void;
  /** Photo choisie par le bureau pour la page du client (étape 7). */
  shownToClient?: boolean;
}) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const ready = photo.uploadStatus;

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    void syncClient.photoFile(photo.id).then((file) => {
      if (cancelled) return;
      if (!file) {
        setMissing(true);
        return;
      }
      objectUrl = URL.createObjectURL(new Blob([file.data], { type: file.type }));
      setUrl(objectUrl);
      setMissing(false);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // Nouvel essai quand le fichier arrive sur le serveur (statut « envoyée »).
  }, [photo.id, ready]);

  const pending = photo.uploadStatus !== 'envoyee';
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!onOpen || !url}
      className={`relative block aspect-[4/3] w-full overflow-hidden rounded-xl border-2 border-line bg-surface ${className}`}
    >
      {url ? (
        <img
          src={url}
          alt={photo.caption ?? t('photos.photo')}
          className="size-full object-cover"
        />
      ) : (
        <ImageOff
          aria-label={missing ? t('photos.notAvailable') : t('common.loading')}
          className="absolute inset-0 m-auto size-8 text-muted"
        />
      )}
      {shownToClient && (
        <span className="absolute bottom-1 left-1 flex items-center gap-1 rounded-full bg-ink px-2 py-0.5 text-xs font-bold text-white">
          <Eye aria-hidden="true" className="size-3.5" />
          {t('photos.client')}
        </span>
      )}
      {pending && (
        <span className="absolute top-1 right-1 flex items-center gap-1 rounded-full bg-warn px-2 py-0.5 text-xs font-bold text-white">
          <CloudOff aria-hidden="true" className="size-3.5" />
          {t('photos.notSent')}
        </span>
      )}
    </button>
  );
}

/** Photo agrandie, avec sa légende (et, pour le bureau, ses actions). */
export function PhotoViewer({
  photo,
  onClose,
  children,
}: {
  photo: Pick<PhotoRow, 'id' | 'caption' | 'uploadStatus' | 'serverSeq' | 'takenAt'>;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={photo.caption ?? t('photos.photo')}
      className="fixed inset-0 z-30 flex flex-col bg-ink/95 p-4"
    >
      <div className="flex-1 overflow-auto">
        <PhotoThumb photo={photo} className="aspect-auto border-0 bg-transparent" />
      </div>
      {photo.caption && <p className="mt-3 text-lg font-semibold text-white">{photo.caption}</p>}
      {children}
      <button
        type="button"
        onClick={onClose}
        autoFocus
        className="mt-3 min-h-14 rounded-xl bg-paper text-lg font-bold"
      >
        {t('common.close')}
      </button>
    </div>
  );
}

/**
 * Bouton « Prendre une photo » : ouvre l'appareil photo (ou la galerie), réduit l'image et la
 * rend à l'écran, qui l'enregistre. Rien ne part sur le réseau ici.
 */
export function PhotoCaptureButton({
  label,
  onCaptured,
  disabled,
  variant = 'primary',
}: {
  label: string;
  onCaptured: (photo: PreparedPhoto) => Promise<void> | void;
  disabled?: boolean;
  variant?: 'primary' | 'secondary';
}) {
  const { t } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const onChange = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(false);
    try {
      await onCaptured(await preparePhoto(file));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const styles =
    variant === 'primary'
      ? 'bg-ink text-white active:bg-ink-soft'
      : 'border-2 border-ink bg-paper text-ink active:bg-surface';
  return (
    <div>
      <label
        htmlFor={id}
        aria-disabled={disabled || busy ? true : undefined}
        className={`flex min-h-14 w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-5 text-lg font-bold has-focus-visible:outline-3 has-focus-visible:outline-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-50 ${styles}`}
      >
        <Camera aria-hidden="true" className="size-6 shrink-0" strokeWidth={2.5} />
        {busy ? t('photos.preparing') : label}
        <input
          ref={input}
          id={id}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          disabled={disabled || busy}
          onChange={(event) => void onChange(event.target.files?.[0])}
        />
      </label>
      {error && (
        <p role="alert" className="mt-1 text-sm font-semibold text-danger">
          {t('photos.prepareError')}
        </p>
      )}
    </div>
  );
}
