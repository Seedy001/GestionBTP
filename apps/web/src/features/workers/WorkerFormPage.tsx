import {
  type ProjectRow,
  type ProjectWorkerRow,
  type WorkerRow,
  ENTITY_DEFINITIONS,
  PAY_TYPES,
  canSeeAmounts,
  formatDate,
  formatFcfa,
  isBelowSmig,
  smigDailyMinimum,
  todayInDakar,
} from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Save, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert, CheckRow, SelectField, TextField, parseAmount } from '../../components/form';
import { Button, ConfirmDialog, PageTitle } from '../../components/ui';
import { useCompanySettings } from '../../lib/settings';
import { useSession } from '../../sync/hooks';
import { db, syncClient } from '../../sync/runtime';
import { WorkerPrivacySection } from '../privacy/WorkerPrivacySection';

type PayType = (typeof PAY_TYPES)[number];

interface Draft {
  name: string;
  phone: string;
  trade: string;
  payType: PayType;
  dailyRate: string;
  /** Date à laquelle l'ouvrier a été informé (note lue ou remise), null sinon. */
  informedAt: string | null;
  projectIds: Set<string>;
}

function toDraft(worker: WorkerRow | undefined, projectIds: string[]): Draft {
  return {
    name: worker?.name ?? '',
    phone: worker?.phone ?? '',
    trade: worker?.trade ?? '',
    payType: worker?.payType ?? 'journalier',
    dailyRate: typeof worker?.dailyRate === 'number' ? String(worker.dailyRate) : '',
    informedAt: worker?.informedAt ?? null,
    projectIds: new Set(projectIds),
  };
}

const nullable = (value: string) => (value.trim() === '' ? null : value.trim());

interface WorkerData {
  worker: WorkerRow | undefined;
  projects: ProjectRow[];
  links: ProjectWorkerRow[];
}

/** Création et modification d'un ouvrier, et ses chantiers. Fonctionne hors ligne. */
export function WorkerFormPage() {
  const { t } = useTranslation();
  const { id } = useParams();

  const data = useLiveQuery(async (): Promise<WorkerData> => {
    const [worker, projects, links] = await Promise.all([
      id ? db.worker.get(id) : Promise.resolve(undefined),
      db.project.toArray(),
      id ? db.projectWorker.where('workerId').equals(id).toArray() : Promise.resolve([]),
    ]);
    return {
      worker: worker && !worker.deletedAt ? worker : undefined,
      projects: projects
        .filter((p) => !p.deletedAt)
        .sort((a, b) => a.name.localeCompare(b.name, 'fr')),
      links: links.filter((l) => !l.deletedAt),
    };
  }, [id]);

  if (!data) return null;
  if (id !== undefined && !data.worker) {
    return (
      <>
        <PageTitle>{t('workers.notFound')}</PageTitle>
        <Link to="/ouvriers" className="font-bold underline">
          {t('common.back')}
        </Link>
      </>
    );
  }
  return <WorkerForm key={id ?? 'new'} id={id} data={data} />;
}

function WorkerForm({ id, data }: { id: string | undefined; data: WorkerData }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isNew = id === undefined;
  const { user } = useSession();
  const settings = useCompanySettings();
  const role = user?.role ?? 'viewer';
  const canWrite = ENTITY_DEFINITIONS.worker.writeRoles.includes(role);
  const canAssign = ENTITY_DEFINITIONS.projectWorker.writeRoles.includes(role);
  const showAmounts = canSeeAmounts(role);

  // Le formulaire est rempli une seule fois, à l'ouverture.
  const [draft, setDraft] = useState<Draft>(() =>
    toDraft(
      data.worker,
      data.links.map((l) => l.projectId),
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const rate = parseAmount(draft.dailyRate);
  const rateInvalid = rate !== null && Number.isNaN(rate);
  const smigWarning =
    showAmounts &&
    draft.payType !== 'tacheron' &&
    rate !== null &&
    !rateInvalid &&
    isBelowSmig(rate, settings.hoursPerDay, settings.payroll);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (draft.name.trim() === '') return setError(t('workers.errors.name'));
    if (rateInvalid) return setError(t('workers.errors.rate'));
    setSaving(true);
    try {
      const fields = {
        name: draft.name.trim(),
        phone: nullable(draft.phone),
        trade: nullable(draft.trade),
        payType: draft.payType,
        informedAt: draft.informedAt,
        ...(showAmounts && rate !== null ? { dailyRate: rate } : {}),
      };
      let workerId = id;
      if (isNew) {
        workerId = await syncClient.create('worker', fields);
      } else {
        const before = data.worker!;
        const changes = Object.fromEntries(
          Object.entries(fields).filter(
            ([key, value]) =>
              ((before as unknown as Record<string, unknown>)[key] ?? null) !== value,
          ),
        );
        if (Object.keys(changes).length > 0) await syncClient.update('worker', id!, changes);
      }

      if (canAssign && workerId) {
        const current = new Map(data.links.map((l) => [l.projectId, l.id]));
        for (const projectId of draft.projectIds) {
          if (!current.has(projectId)) {
            await syncClient.create('projectWorker', { projectId, workerId });
          }
        }
        for (const [projectId, linkId] of current) {
          if (!draft.projectIds.has(projectId)) await syncClient.remove('projectWorker', linkId);
        }
      }
      void syncClient.sync();
      void navigate('/ouvriers');
    } catch {
      setError(t('workers.errors.save'));
      setSaving(false);
    }
  };

  const remove = async () => {
    setConfirmDelete(false);
    await syncClient.remove('worker', id!);
    void syncClient.sync();
    void navigate('/ouvriers');
  };

  return (
    <>
      <Link to="/ouvriers" className="mb-2 inline-flex min-h-12 items-center gap-2 font-bold">
        <ArrowLeft aria-hidden="true" className="size-5" /> {t('common.back')}
      </Link>
      <PageTitle>{isNew ? t('workers.newTitle') : t('workers.editTitle')}</PageTitle>
      <form className="space-y-4" onSubmit={(event) => void save(event)} noValidate>
        <fieldset disabled={!canWrite || saving} className="space-y-4">
          <TextField
            label={t('workers.fields.name')}
            value={draft.name}
            onChange={(e) => set('name', e.target.value)}
            autoComplete="off"
            maxLength={120}
            required
          />
          <TextField
            label={t('workers.fields.phone')}
            value={draft.phone}
            onChange={(e) => set('phone', e.target.value)}
            inputMode="tel"
            maxLength={20}
          />
          <TextField
            label={t('workers.fields.trade')}
            hint={t('workers.fields.tradeHint')}
            value={draft.trade}
            onChange={(e) => set('trade', e.target.value)}
            maxLength={60}
          />
          <SelectField
            label={t('workers.fields.payType')}
            value={draft.payType}
            onChange={(e) => set('payType', e.target.value as PayType)}
          >
            {PAY_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`workers.payTypes.${type}`)}
              </option>
            ))}
          </SelectField>
          {showAmounts && (
            <TextField
              label={t('workers.fields.dailyRate')}
              hint={t('workers.fields.dailyRateHint', {
                amount: formatFcfa(smigDailyMinimum(settings.hoursPerDay, settings.payroll)),
                hours: settings.hoursPerDay,
              })}
              error={rateInvalid ? t('workers.errors.rate') : null}
              value={draft.dailyRate}
              onChange={(e) => set('dailyRate', e.target.value)}
              inputMode="numeric"
            />
          )}
          {smigWarning && (
            <Alert tone="warn">
              {t('workers.belowSmig', {
                amount: formatFcfa(smigDailyMinimum(settings.hoursPerDay, settings.payroll)),
              })}
            </Alert>
          )}
          <CheckRow
            checked={draft.informedAt !== null}
            onChange={(checked) => set('informedAt', checked ? todayInDakar() : null)}
          >
            {t('privacy.informed')}
            {draft.informedAt && (
              <span className="block text-sm font-normal text-muted">
                {t('privacy.informedOn', { date: formatDate(draft.informedAt) })}
              </span>
            )}
          </CheckRow>
          <Link to="/confidentialite/ouvriers" className="inline-block font-bold underline">
            {t('privacy.workerNotice')}
          </Link>
        </fieldset>

        {canAssign && data.projects.length > 0 && (
          <fieldset disabled={saving} className="space-y-2">
            <legend className="text-base font-bold">{t('workers.fields.sites')}</legend>
            {data.projects.map((project) => (
              <CheckRow
                key={project.id}
                checked={draft.projectIds.has(project.id)}
                onChange={(checked) => {
                  const next = new Set(draft.projectIds);
                  if (checked) next.add(project.id);
                  else next.delete(project.id);
                  set('projectIds', next);
                }}
              >
                {project.name}
              </CheckRow>
            ))}
          </fieldset>
        )}

        {error && <Alert>{error}</Alert>}
        {canWrite && (
          <Button type="submit" icon={Save} disabled={saving}>
            {t('common.save')}
          </Button>
        )}
        {canWrite && !isNew && (
          <Button variant="secondary" icon={Trash2} onClick={() => setConfirmDelete(true)}>
            {t('workers.delete')}
          </Button>
        )}
        <p className="text-sm text-muted">{t('common.offlineSaved')}</p>
      </form>

      {!isNew && data.worker && (
        <div className="mt-6">
          <WorkerPrivacySection worker={data.worker} role={role} />
        </div>
      )}

      {confirmDelete && (
        <ConfirmDialog
          title={t('workers.deleteTitle')}
          confirmLabel={t('workers.delete')}
          cancelLabel={t('common.cancel')}
          onConfirm={() => void remove()}
          onCancel={() => setConfirmDelete(false)}
        >
          <p>{t('workers.deleteBody', { name: data.worker?.name })}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
