import { type PhotoRow, formatDate } from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { Camera } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, SelectField, TextField } from '../../components/form';
import { EmptyState, PageTitle } from '../../components/ui';
import { useActiveProject } from '../../lib/activeProject';
import type { PreparedPhoto } from '../../lib/photos';
import { db, syncClient } from '../../sync/runtime';
import { dayOf, useCanWrite } from './access';
import { PhotoCaptureButton, PhotoThumb, PhotoViewer } from './photoParts';

/** Photos affichées au plus (les plus récentes) : le reste est sur le serveur. */
const SHOWN = 90;

/**
 * Photos du chantier, par jour, les plus récentes d'abord. Une photo prise ici est gardée sur le
 * téléphone et part au serveur quand le réseau le permet (badge « Pas encore envoyée »).
 */
export function PhotosPage() {
  const { t } = useTranslation();
  const { projects, active } = useActiveProject();
  const canWrite = useCanWrite('photo');
  const projectId = active?.id;
  const [caption, setCaption] = useState('');
  const [lotId, setLotId] = useState('');
  const [viewing, setViewing] = useState<PhotoRow | null>(null);
  const [added, setAdded] = useState(false);

  const data = useLiveQuery(async () => {
    if (!projectId) return undefined;
    const [photos, lots, pending] = await Promise.all([
      db.photo.where('projectId').equals(projectId).toArray(),
      db.lot.where('projectId').equals(projectId).toArray(),
      syncClient.pendingPhotoCount(),
    ]);
    const kept = photos
      .filter((p) => !p.deletedAt)
      .sort((a, b) => b.takenAt.localeCompare(a.takenAt));
    const days = new Map<string, PhotoRow[]>();
    for (const photo of kept.slice(0, SHOWN)) {
      const day = dayOf(photo.takenAt);
      days.set(day, [...(days.get(day) ?? []), photo]);
    }
    return {
      days: [...days.entries()],
      total: kept.length,
      lots: lots
        .filter((l) => !l.deletedAt)
        .sort(
          (a, b) => (a.position ?? 0) - (b.position ?? 0) || a.name.localeCompare(b.name, 'fr'),
        ),
      pending,
    };
  }, [projectId]);

  if (projects === undefined || (projectId && data === undefined)) return null;
  if (!active || !data) {
    return (
      <>
        <PageTitle>{t('photos.title')}</PageTitle>
        <EmptyState icon={Camera} title={t('today.noProjectTitle')}>
          {t('today.noProjectBody')}
        </EmptyState>
      </>
    );
  }

  const add = async (photo: PreparedPhoto) => {
    await syncClient.addPhoto(
      {
        projectId: active.id,
        lotId: lotId || null,
        caption: caption.trim() || null,
        takenAt: new Date().toISOString(),
        width: photo.width,
        height: photo.height,
      },
      photo,
    );
    setCaption('');
    setAdded(true);
  };

  return (
    <>
      <PageTitle aside={active.name}>{t('photos.title')}</PageTitle>

      {canWrite && (
        <div className="mb-6 space-y-3">
          <TextField
            label={t('photos.caption')}
            value={caption}
            maxLength={200}
            placeholder={t('photos.captionPlaceholder')}
            onChange={(event) => {
              setCaption(event.target.value);
              setAdded(false);
            }}
          />
          {data.lots.length > 0 && (
            <SelectField
              label={t('photos.lot')}
              value={lotId}
              onChange={(event) => setLotId(event.target.value)}
            >
              <option value="">{t('photos.noLot')}</option>
              {data.lots.map((lot) => (
                <option key={lot.id} value={lot.id}>
                  {lot.name}
                </option>
              ))}
            </SelectField>
          )}
          <PhotoCaptureButton label={t('photos.take')} onCaptured={add} />
          {added && <Alert tone="ok">{t('photos.added')}</Alert>}
        </div>
      )}

      {data.pending > 0 && (
        <Alert tone="warn">{t('photos.pending', { count: data.pending })}</Alert>
      )}

      {data.total === 0 ? (
        <EmptyState icon={Camera} title={t('photos.emptyTitle')}>
          {t('photos.emptyBody')}
        </EmptyState>
      ) : (
        data.days.map(([day, photos]) => (
          <section key={day} className="mt-5">
            <h2 className="mb-2 text-lg font-bold">{formatDate(day)}</h2>
            <div className="grid grid-cols-3 gap-2">
              {photos.map((photo) => (
                <PhotoThumb key={photo.id} photo={photo} onOpen={() => setViewing(photo)} />
              ))}
            </div>
          </section>
        ))
      )}
      {data.total > SHOWN && (
        <p className="mt-4 text-sm text-muted">{t('photos.more', { count: data.total - SHOWN })}</p>
      )}

      {viewing && <PhotoViewer photo={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}
