import {
  type LotRow,
  type PhotoRow,
  type PunchItemRow,
  formatDate,
  isDueSoon,
  isPunchItemOverdue,
  todayInDakar,
} from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { CheckCircle2, ListChecks, Plus, RotateCcw, Wrench } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, SelectField, TextField } from '../../components/form';
import { Button, Card, EmptyState, PageTitle } from '../../components/ui';
import { useActiveProject } from '../../lib/activeProject';
import type { PreparedPhoto } from '../../lib/photos';
import { db, syncClient } from '../../sync/runtime';
import { useCanWrite } from './access';
import { PhotoCaptureButton, PhotoThumb, PhotoViewer } from './photoParts';

type Filter = 'open' | 'all';

const STATUS_STYLES = {
  ouverte: 'bg-danger-soft text-danger',
  en_cours: 'bg-warn-soft text-warn',
  levee: 'bg-ok-soft text-ok',
} as const;

interface NewItem {
  description: string;
  location: string;
  lotId: string;
  assignee: string;
  dueDate: string;
  photo: PreparedPhoto | null;
}

const EMPTY: NewItem = {
  description: '',
  location: '',
  lotId: '',
  assignee: '',
  dueDate: '',
  photo: null,
};

/** Ajoute une photo rattachée à une réserve ; renvoie son identifiant. */
async function addPunchPhoto(
  item: { id: string; projectId: string; lotId?: string | null },
  photo: PreparedPhoto,
) {
  return syncClient.addPhoto(
    {
      projectId: item.projectId,
      lotId: item.lotId ?? null,
      punchItemId: item.id,
      takenAt: new Date().toISOString(),
      width: photo.width,
      height: photo.height,
    },
    photo,
  );
}

function PunchItemCard({
  item,
  lot,
  photos,
  today,
  canWrite,
  onView,
}: {
  item: PunchItemRow;
  lot: LotRow | undefined;
  photos: Map<string, PhotoRow>;
  today: string;
  canWrite: boolean;
  onView: (photo: PhotoRow) => void;
}) {
  const { t } = useTranslation();
  const status = item.status ?? 'ouverte';
  const overdue = isPunchItemOverdue(item, today);
  const soon = !overdue && status !== 'levee' && isDueSoon(item.dueDate, today);
  const before = item.beforePhotoId ? photos.get(item.beforePhotoId) : undefined;
  const after = item.afterPhotoId ? photos.get(item.afterPhotoId) : undefined;

  const resolveWithPhoto = async (photo: PreparedPhoto) => {
    const photoId = await addPunchPhoto(item, photo);
    await syncClient.update('punchItem', item.id, { afterPhotoId: photoId, status: 'levee' });
  };

  return (
    <Card className={overdue ? 'border-danger' : ''}>
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-lg font-bold">{item.description}</h3>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-sm font-bold ${STATUS_STYLES[status]}`}
        >
          {t(`punch.statuses.${status}`)}
        </span>
      </div>
      <dl className="mt-1 space-y-0.5 text-base text-ink-soft">
        {item.location && (
          <div>
            <dt className="inline font-semibold">{t('punch.location')} : </dt>
            <dd className="inline">{item.location}</dd>
          </div>
        )}
        {lot && (
          <div>
            <dt className="inline font-semibold">{t('punch.lot')} : </dt>
            <dd className="inline">{lot.name}</dd>
          </div>
        )}
        {item.assignee && (
          <div>
            <dt className="inline font-semibold">{t('punch.assignee')} : </dt>
            <dd className="inline">{item.assignee}</dd>
          </div>
        )}
        {item.dueDate && (
          <div className={overdue ? 'font-bold text-danger' : soon ? 'font-bold text-warn' : ''}>
            <dt className="inline font-semibold">{t('punch.dueDate')} : </dt>
            <dd className="inline">
              {formatDate(item.dueDate)}
              {overdue && ` · ${t('punch.overdue')}`}
              {soon && ` · ${t('punch.dueSoon')}`}
            </dd>
          </div>
        )}
        {status === 'levee' && item.resolvedAt && (
          <div>
            <dt className="inline font-semibold">{t('punch.resolvedAt')} : </dt>
            <dd className="inline">{formatDate(item.resolvedAt.slice(0, 10))}</dd>
          </div>
        )}
      </dl>

      {(before || after) && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <figure>
            {before ? (
              <PhotoThumb photo={before} onOpen={() => onView(before)} />
            ) : (
              <div className="aspect-[4/3] rounded-xl border-2 border-dashed border-line" />
            )}
            <figcaption className="mt-1 text-sm font-semibold text-muted">
              {t('punch.before')}
            </figcaption>
          </figure>
          <figure>
            {after ? (
              <PhotoThumb photo={after} onOpen={() => onView(after)} />
            ) : (
              <div className="aspect-[4/3] rounded-xl border-2 border-dashed border-line" />
            )}
            <figcaption className="mt-1 text-sm font-semibold text-muted">
              {t('punch.after')}
            </figcaption>
          </figure>
        </div>
      )}

      {canWrite && (
        <div className="mt-3 grid gap-2">
          {status === 'ouverte' && (
            <Button
              variant="secondary"
              icon={Wrench}
              onClick={() => void syncClient.update('punchItem', item.id, { status: 'en_cours' })}
            >
              {t('punch.start')}
            </Button>
          )}
          {status !== 'levee' && (
            <>
              <PhotoCaptureButton
                label={t('punch.resolveWithPhoto')}
                onCaptured={resolveWithPhoto}
              />
              <Button
                variant="secondary"
                icon={CheckCircle2}
                onClick={() => void syncClient.update('punchItem', item.id, { status: 'levee' })}
              >
                {t('punch.resolve')}
              </Button>
            </>
          )}
          {status === 'levee' && (
            <Button
              variant="secondary"
              icon={RotateCcw}
              onClick={() => void syncClient.update('punchItem', item.id, { status: 'ouverte' })}
            >
              {t('punch.reopen')}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

/**
 * Réserves du chantier : ce qui reste à reprendre, avec photo avant et photo après.
 * Les réserves en retard (date limite passée) remontent en premier.
 */
export function PunchListPage() {
  const { t } = useTranslation();
  const { projects, active } = useActiveProject();
  const canWrite = useCanWrite('punchItem');
  const projectId = active?.id;
  const today = todayInDakar();
  const [filter, setFilter] = useState<Filter>('open');
  const [form, setForm] = useState<NewItem | null>(null);
  const [error, setError] = useState(false);
  const [viewing, setViewing] = useState<PhotoRow | null>(null);

  const data = useLiveQuery(async () => {
    if (!projectId) return undefined;
    const [items, lots, photos] = await Promise.all([
      db.punchItem.where('projectId').equals(projectId).toArray(),
      db.lot.where('projectId').equals(projectId).toArray(),
      db.photo.where('projectId').equals(projectId).toArray(),
    ]);
    return {
      items: items.filter((i) => !i.deletedAt),
      lots: lots
        .filter((l) => !l.deletedAt)
        .sort(
          (a, b) => (a.position ?? 0) - (b.position ?? 0) || a.name.localeCompare(b.name, 'fr'),
        ),
      photos: new Map(photos.filter((p) => !p.deletedAt).map((p) => [p.id, p])),
    };
  }, [projectId]);

  if (projects === undefined || (projectId && data === undefined)) return null;
  if (!active || !data) {
    return (
      <>
        <PageTitle>{t('punch.title')}</PageTitle>
        <EmptyState icon={ListChecks} title={t('today.noProjectTitle')}>
          {t('today.noProjectBody')}
        </EmptyState>
      </>
    );
  }

  const lotsById = new Map(data.lots.map((l) => [l.id, l]));
  const rank = (item: PunchItemRow) =>
    item.status === 'levee' ? 3 : isPunchItemOverdue(item, today) ? 0 : item.dueDate ? 1 : 2;
  const shown = data.items
    .filter((i) => filter === 'all' || i.status !== 'levee')
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
        b.createdAt.localeCompare(a.createdAt),
    );
  const openCount = data.items.filter((i) => i.status !== 'levee').length;

  const create = async () => {
    if (!form) return;
    if (!form.description.trim()) {
      setError(true);
      return;
    }
    const input = {
      projectId: active.id,
      description: form.description.trim(),
      location: form.location.trim() || null,
      lotId: form.lotId || null,
      assignee: form.assignee.trim() || null,
      dueDate: form.dueDate || null,
      status: 'ouverte' as const,
    };
    const id = await syncClient.create('punchItem', input);
    if (form.photo) {
      const photoId = await addPunchPhoto(
        { id, projectId: active.id, lotId: input.lotId },
        form.photo,
      );
      await syncClient.update('punchItem', id, { beforePhotoId: photoId });
    }
    setForm(null);
    setError(false);
  };

  return (
    <>
      <PageTitle aside={active.name}>{t('punch.title')}</PageTitle>

      {canWrite && !form && (
        <Button icon={Plus} className="mb-4" onClick={() => setForm({ ...EMPTY })}>
          {t('punch.add')}
        </Button>
      )}

      {form && (
        <Card className="mb-5 space-y-3">
          <h2 className="text-lg font-bold">{t('punch.newTitle')}</h2>
          <TextField
            label={t('punch.description')}
            value={form.description}
            maxLength={500}
            error={error && !form.description.trim() ? t('punch.descriptionRequired') : null}
            onChange={(event) => setForm({ ...form, description: event.target.value })}
          />
          <TextField
            label={t('punch.location')}
            value={form.location}
            maxLength={120}
            placeholder={t('punch.locationPlaceholder')}
            onChange={(event) => setForm({ ...form, location: event.target.value })}
          />
          {data.lots.length > 0 && (
            <SelectField
              label={t('punch.lot')}
              value={form.lotId}
              onChange={(event) => setForm({ ...form, lotId: event.target.value })}
            >
              <option value="">{t('photos.noLot')}</option>
              {data.lots.map((lot) => (
                <option key={lot.id} value={lot.id}>
                  {lot.name}
                </option>
              ))}
            </SelectField>
          )}
          <TextField
            label={t('punch.assignee')}
            value={form.assignee}
            maxLength={120}
            placeholder={t('punch.assigneePlaceholder')}
            onChange={(event) => setForm({ ...form, assignee: event.target.value })}
          />
          <TextField
            label={t('punch.dueDate')}
            type="date"
            min={today}
            value={form.dueDate}
            onChange={(event) => setForm({ ...form, dueDate: event.target.value })}
          />
          {form.photo ? (
            <Alert tone="ok">{t('punch.photoReady')}</Alert>
          ) : (
            <PhotoCaptureButton
              label={t('punch.beforePhoto')}
              variant="secondary"
              onCaptured={(photo) =>
                setForm((current) => (current ? { ...current, photo } : current))
              }
            />
          )}
          <Button onClick={() => void create()}>{t('common.save')}</Button>
          <Button variant="secondary" onClick={() => setForm(null)}>
            {t('common.cancel')}
          </Button>
        </Card>
      )}

      <div role="group" aria-label={t('punch.filter')} className="mb-4 grid grid-cols-2 gap-2">
        {(['open', 'all'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
            className={`min-h-12 rounded-xl border-2 text-base font-bold ${
              filter === value ? 'border-ink bg-ink text-white' : 'border-line bg-paper'
            }`}
          >
            {value === 'open' ? t('punch.filterOpen', { count: openCount }) : t('punch.filterAll')}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={ListChecks} title={t('punch.emptyTitle')}>
          {t('punch.emptyBody')}
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {shown.map((item) => (
            <PunchItemCard
              key={item.id}
              item={item}
              lot={item.lotId ? lotsById.get(item.lotId) : undefined}
              photos={data.photos}
              today={today}
              canWrite={canWrite}
              onView={setViewing}
            />
          ))}
        </div>
      )}

      {viewing && <PhotoViewer photo={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}
