import {
  type DailyReportRow,
  type PhotoRow,
  type Weather,
  WEATHERS,
  formatDate,
  todayInDakar,
} from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { Cloud, CloudRain, NotebookPen, Sun } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExportButtons } from '../../components/ExportButtons';
import { Alert, TextField, inputClass } from '../../components/form';
import { Button, Card, EmptyState, PageTitle } from '../../components/ui';
import { useActiveProject } from '../../lib/activeProject';
import type { PreparedPhoto } from '../../lib/photos';
import { db, syncClient } from '../../sync/runtime';
import { addDays } from '../validation/dates';
import { dayOf, useCanWrite } from './access';
import { PhotoCaptureButton, PhotoThumb, PhotoViewer } from './photoParts';

const WEATHER_ICONS = { ensoleille: Sun, nuageux: Cloud, pluie: CloudRain } as const;
const TEXT_FIELDS = ['workDone', 'incidents', 'observations'] as const;
type TextFieldName = (typeof TEXT_FIELDS)[number];

/** Jours passés que l'on peut encore compléter depuis le téléphone. */
const MAX_DAYS_BACK = 14;

interface Draft {
  weather: Weather | null;
  headcount: string;
  workDone: string;
  incidents: string;
  observations: string;
}

function draftOf(report: DailyReportRow | undefined): Draft {
  return {
    weather: report?.weather ?? null,
    headcount: report?.headcount == null ? '' : String(report.headcount),
    workDone: report?.workDone ?? '',
    incidents: report?.incidents ?? '',
    observations: report?.observations ?? '',
  };
}

function LongText({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-base font-bold">
        {label}
      </label>
      <textarea
        id={id}
        rows={4}
        maxLength={2000}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className={`${inputClass} py-3 font-normal`}
      />
    </div>
  );
}

/**
 * Journal du chantier : un par jour. Météo, effectif (proposé depuis le pointage), travaux faits,
 * incidents, observations et photos du jour. Tout est gardé sur le téléphone, puis synchronisé ;
 * le PDF à partager se prépare en ligne.
 */
export function JournalPage() {
  const { t } = useTranslation();
  const { projects, active } = useActiveProject();
  const canWrite = useCanWrite('dailyReport');
  const realToday = todayInDakar();
  const [day, setDay] = useState(realToday);
  const date = day > realToday ? realToday : day;
  const projectId = active?.id;
  const [viewing, setViewing] = useState<PhotoRow | null>(null);

  const data = useLiveQuery(async () => {
    if (!projectId) return undefined;
    const [reports, attendances, photos] = await Promise.all([
      db.dailyReport.where('[projectId+date]').equals([projectId, date]).toArray(),
      db.attendance.where('[projectId+date]').equals([projectId, date]).toArray(),
      db.photo.where('projectId').equals(projectId).toArray(),
    ]);
    const report = reports.find((r) => !r.deletedAt);
    const present = attendances.filter((a) => !a.deletedAt && a.status !== 'absent').length;
    const dayPhotos = photos
      .filter(
        (p) =>
          !p.deletedAt &&
          !p.punchItemId &&
          ((report && p.dailyReportId === report.id) || dayOf(p.takenAt) === date),
      )
      .sort((a, b) => a.takenAt.localeCompare(b.takenAt));
    return { report, present, photos: dayPhotos };
  }, [projectId, date]);

  // Saisie en cours, liée au chantier et au jour : sans saisie, on affiche ce qui est enregistré
  // (et qui peut changer à la synchronisation) ; changer de jour abandonne la saisie.
  const scope = `${projectId}:${date}`;
  const [editing, setEditing] = useState<{ scope: string; draft: Draft } | null>(null);
  const [savedScope, setSavedScope] = useState<string | null>(null);
  const dirty = editing?.scope === scope;
  const draft = dirty ? editing.draft : draftOf(data?.report);
  const saved = savedScope === scope && !dirty;

  if (projects === undefined || (projectId && data === undefined)) return null;
  if (!active || !data) {
    return (
      <>
        <PageTitle>{t('journal.title')}</PageTitle>
        <EmptyState icon={NotebookPen} title={t('today.noProjectTitle')}>
          {t('today.noProjectBody')}
        </EmptyState>
      </>
    );
  }

  const edit = (changes: Partial<Draft>) => {
    setEditing({ scope, draft: { ...draft, ...changes } });
    setSavedScope(null);
  };

  const headcount = draft.headcount.trim() === '' ? null : Number(draft.headcount);
  const headcountInvalid =
    headcount !== null && (!Number.isInteger(headcount) || headcount < 0 || headcount > 9999);

  /** Enregistre le journal (le crée au besoin) ; renvoie son identifiant. */
  const save = async (): Promise<string> => {
    const values = {
      weather: draft.weather,
      headcount: headcountInvalid ? (data.report?.headcount ?? null) : headcount,
      workDone: draft.workDone.trim() || null,
      incidents: draft.incidents.trim() || null,
      observations: draft.observations.trim() || null,
    };
    const current = await db.dailyReport
      .where('[projectId+date]')
      .equals([active.id, date])
      .filter((r) => !r.deletedAt)
      .first();
    let id: string;
    if (current) {
      id = current.id;
      const changes = Object.fromEntries(
        Object.entries(values).filter(
          ([key, value]) => (current as unknown as Record<string, unknown>)[key] !== value,
        ),
      );
      if (Object.keys(changes).length > 0) await syncClient.update('dailyReport', id, changes);
    } else {
      id = await syncClient.create('dailyReport', { projectId: active.id, date, ...values });
    }
    setEditing(null);
    setSavedScope(scope);
    return id;
  };

  const addPhoto = async (photo: PreparedPhoto) => {
    const reportId = data.report?.id ?? (await save());
    await syncClient.addPhoto(
      {
        projectId: active.id,
        dailyReportId: reportId,
        takenAt: new Date().toISOString(),
        width: photo.width,
        height: photo.height,
      },
      photo,
    );
  };

  const disabled = !canWrite;
  const oldest = addDays(realToday, -MAX_DAYS_BACK);

  return (
    <>
      <PageTitle aside={active.name}>{t('journal.title')}</PageTitle>

      <div className="mb-4 flex items-end gap-3">
        <div className="flex-1">
          <TextField
            label={t('journal.date')}
            type="date"
            value={date}
            min={oldest}
            max={realToday}
            onChange={(event) => event.target.value && setDay(event.target.value)}
          />
        </div>
      </div>
      <p className="-mt-2 mb-4 text-base font-semibold text-muted">{formatDate(date)}</p>

      {!canWrite && <Alert tone="warn">{t('journal.readOnly')}</Alert>}

      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <fieldset>
          <legend className="text-base font-bold">{t('journal.weather')}</legend>
          <div className="mt-1 grid grid-cols-3 gap-2">
            {WEATHERS.map((weather) => {
              const Icon = WEATHER_ICONS[weather];
              const selected = draft.weather === weather;
              return (
                <button
                  key={weather}
                  type="button"
                  aria-pressed={selected}
                  disabled={disabled}
                  onClick={() => edit({ weather: selected ? null : weather })}
                  className={`flex min-h-16 flex-col items-center justify-center rounded-xl border-2 text-base font-bold ${
                    selected ? 'border-ink bg-ink text-white' : 'border-line bg-paper'
                  }`}
                >
                  <Icon aria-hidden="true" className="size-6" />
                  {t(`journal.weathers.${weather}`)}
                </button>
              );
            })}
          </div>
        </fieldset>

        <TextField
          label={t('journal.headcount')}
          inputMode="numeric"
          value={draft.headcount}
          disabled={disabled}
          error={headcountInvalid ? t('journal.headcountInvalid') : null}
          hint={t('journal.headcountHint', { count: data.present })}
          onChange={(event) => edit({ headcount: event.target.value.replace(/\D/g, '') })}
        />
        {draft.headcount === '' && data.present > 0 && !disabled && (
          <Button variant="secondary" onClick={() => edit({ headcount: String(data.present) })}>
            {t('journal.usePresent', { count: data.present })}
          </Button>
        )}

        {TEXT_FIELDS.map((field: TextFieldName) => (
          <LongText
            key={field}
            label={t(`journal.fields.${field}`)}
            value={draft[field]}
            disabled={disabled}
            onChange={(value) => edit({ [field]: value })}
          />
        ))}

        {canWrite && (
          <Button type="submit" disabled={!dirty || headcountInvalid}>
            {t('common.save')}
          </Button>
        )}
        {saved && !dirty && <Alert tone="ok">{t('common.offlineSaved')}</Alert>}
      </form>

      <h2 className="mt-8 mb-3 text-xl font-extrabold">
        {t('journal.photos', { count: data.photos.length })}
      </h2>
      {data.photos.length > 0 ? (
        <div className="mb-3 grid grid-cols-3 gap-2">
          {data.photos.map((photo) => (
            <PhotoThumb key={photo.id} photo={photo} onOpen={() => setViewing(photo)} />
          ))}
        </div>
      ) : (
        <p className="mb-3 text-base text-muted">{t('journal.noPhoto')}</p>
      )}
      {canWrite && (
        <PhotoCaptureButton label={t('photos.take')} variant="secondary" onCaptured={addPhoto} />
      )}

      <Card className="mt-8">
        <h2 className="mb-1 text-lg font-bold">{t('journal.shareTitle')}</h2>
        <p className="mb-3 text-base text-muted">{t('journal.shareHint')}</p>
        <ExportButtons
          path={`/exports/daily-report?projectId=${active.id}&date=${date}`}
          title={t('journal.fileTitle', { project: active.name, date: formatDate(date) })}
          formats={['pdf']}
        />
      </Card>

      {viewing && <PhotoViewer photo={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}
