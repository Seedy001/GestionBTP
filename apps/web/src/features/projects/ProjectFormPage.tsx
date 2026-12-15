import {
  type LotRow,
  type ProjectMemberRow,
  type ProjectRow,
  type ProjectWorkerRow,
  type WorkerRow,
  type UserSummary,
  ENTITY_DEFINITIONS,
  PROJECT_STATUSES,
  canSeeAmounts,
  uuidv7,
} from '@chantier/shared';
import { useQuery } from '@tanstack/react-query';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Plus, Save, Trash2, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import {
  Alert,
  CheckRow,
  SelectField,
  TextField,
  inputClass,
  parseAmount,
} from '../../components/form';
import { Button, ConfirmDialog, PageTitle } from '../../components/ui';
import { apiGet } from '../../lib/api';
import { useOnline, useSession } from '../../sync/hooks';
import { db, syncClient } from '../../sync/runtime';

type ProjectStatus = (typeof PROJECT_STATUSES)[number];

interface LotDraft {
  /** Identifiant de la ligne locale ; `key` seul pour un lot pas encore créé. */
  id: string | null;
  key: string;
  name: string;
  amount: string;
}

interface Draft {
  name: string;
  clientName: string;
  address: string;
  plannedStart: string;
  plannedEnd: string;
  status: ProjectStatus;
  contractAmount: string;
  internalBudget: string;
  lots: LotDraft[];
  workerIds: Set<string>;
  memberIds: Set<string>;
}

const amountText = (value: number | null | undefined) =>
  typeof value === 'number' ? String(value) : '';
const nullable = (value: string) => (value.trim() === '' ? null : value.trim());

function toDraft(
  project: ProjectRow | undefined,
  lots: LotRow[],
  workerIds: string[],
  memberIds: string[],
): Draft {
  return {
    name: project?.name ?? '',
    clientName: project?.clientName ?? '',
    address: project?.address ?? '',
    plannedStart: project?.plannedStart ?? '',
    plannedEnd: project?.plannedEnd ?? '',
    status: project?.status ?? 'preparation',
    contractAmount: amountText(project?.contractAmount),
    internalBudget: amountText(project?.internalBudget),
    lots: lots.map((lot) => ({
      id: lot.id,
      key: lot.id,
      name: lot.name,
      amount: amountText(lot.amount),
    })),
    workerIds: new Set(workerIds),
    memberIds: new Set(memberIds),
  };
}

interface ProjectData {
  project: ProjectRow | undefined;
  lots: LotRow[];
  workers: WorkerRow[];
  links: ProjectWorkerRow[];
  members: ProjectMemberRow[];
}

/**
 * Création et modification d'un chantier : informations, lots, ouvriers et chefs de chantier.
 * Tout s'écrit hors ligne, sauf la liste des comptes (chefs de chantier) qui vient du serveur.
 */
export function ProjectFormPage() {
  const { t } = useTranslation();
  const { id } = useParams();

  const data = useLiveQuery(async (): Promise<ProjectData> => {
    const [project, lots, workers, links, members] = await Promise.all([
      id ? db.project.get(id) : Promise.resolve(undefined),
      id ? db.lot.where('projectId').equals(id).toArray() : Promise.resolve([]),
      db.worker.toArray(),
      id ? db.projectWorker.where('projectId').equals(id).toArray() : Promise.resolve([]),
      id ? db.projectMember.where('projectId').equals(id).toArray() : Promise.resolve([]),
    ]);
    return {
      project: project && !project.deletedAt ? project : undefined,
      lots: lots
        .filter((l) => !l.deletedAt)
        .sort(
          (a, b) => (a.position ?? 0) - (b.position ?? 0) || a.name.localeCompare(b.name, 'fr'),
        ),
      workers: workers
        .filter((w) => !w.deletedAt)
        .sort((a, b) => a.name.localeCompare(b.name, 'fr')),
      links: links.filter((l) => !l.deletedAt),
      members: members.filter((m) => !m.deletedAt),
    };
  }, [id]);

  if (!data) return null;
  if (id !== undefined && !data.project) {
    return (
      <>
        <PageTitle>{t('projects.notFound')}</PageTitle>
        <Link to="/chantiers" className="font-bold underline">
          {t('common.back')}
        </Link>
      </>
    );
  }
  return <ProjectForm key={id ?? 'new'} id={id} data={data} />;
}

function ProjectForm({ id, data }: { id: string | undefined; data: ProjectData }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isNew = id === undefined;
  const { user } = useSession();
  const online = useOnline();
  const role = user?.role ?? 'viewer';
  const canWrite = ENTITY_DEFINITIONS.project.writeRoles.includes(role);
  const showAmounts = canSeeAmounts(role);

  // Les chefs de chantier sont des comptes : liste lue en ligne (le conducteur la lit aussi).
  const users = useQuery({
    queryKey: ['users'],
    queryFn: () => apiGet<{ users: UserSummary[] }>('/users'),
    enabled: canWrite && online,
  });
  const foremen = (users.data?.users ?? []).filter((u) => u.role === 'foreman' && u.active);

  // Le formulaire est rempli une seule fois, à l'ouverture.
  const [draft, setDraft] = useState<Draft>(() =>
    toDraft(
      data.project,
      data.lots,
      data.links.map((l) => l.workerId),
      data.members.map((m) => m.userId),
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const setLot = (key: string, changes: Partial<LotDraft>) =>
    set(
      'lots',
      draft.lots.map((lot) => (lot.key === key ? { ...lot, ...changes } : lot)),
    );
  const toggle = (key: 'workerIds' | 'memberIds', value: string, checked: boolean) => {
    const next = new Set(draft[key]);
    if (checked) next.add(value);
    else next.delete(value);
    set(key, next);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (draft.name.trim() === '') return setError(t('projects.errors.name'));
    if (draft.plannedStart && draft.plannedEnd && draft.plannedEnd < draft.plannedStart) {
      return setError(t('projects.errors.dates'));
    }
    const contract = parseAmount(draft.contractAmount);
    const budget = parseAmount(draft.internalBudget);
    const lotAmounts = draft.lots.map((lot) => parseAmount(lot.amount));
    if (
      showAmounts &&
      [contract, budget, ...lotAmounts].some((value) => value !== null && Number.isNaN(value))
    ) {
      return setError(t('projects.errors.amount'));
    }
    if (draft.lots.some((lot) => lot.name.trim() === '')) {
      return setError(t('projects.errors.lotName'));
    }

    setSaving(true);
    try {
      const fields: Record<string, unknown> = {
        name: draft.name.trim(),
        clientName: nullable(draft.clientName),
        address: nullable(draft.address),
        plannedStart: draft.plannedStart || null,
        plannedEnd: draft.plannedEnd || null,
        status: draft.status,
      };
      if (showAmounts) {
        if (contract !== null) fields.contractAmount = contract;
        fields.internalBudget = budget;
      }

      let projectId = id;
      if (isNew) {
        projectId = await syncClient.create('project', fields as never);
      } else {
        const before = data.project as unknown as Record<string, unknown>;
        const changes = Object.fromEntries(
          Object.entries(fields).filter(([key, value]) => (before[key] ?? null) !== value),
        );
        if (Object.keys(changes).length > 0) await syncClient.update('project', id!, changes);
      }
      const pid = projectId!;

      // Lots : création, modification, suppression.
      const kept = new Set<string>();
      for (const [position, lot] of draft.lots.entries()) {
        const amount = showAmounts ? parseAmount(lot.amount) : null;
        const values = {
          name: lot.name.trim(),
          position,
          ...(amount !== null ? { amount } : {}),
        };
        if (lot.id) {
          kept.add(lot.id);
          const before = data.lots.find((l) => l.id === lot.id)!;
          const changes = Object.fromEntries(
            Object.entries(values).filter(
              ([key, value]) => (before as unknown as Record<string, unknown>)[key] !== value,
            ),
          );
          if (Object.keys(changes).length > 0) await syncClient.update('lot', lot.id, changes);
        } else {
          await syncClient.create('lot', { projectId: pid, ...values });
        }
      }
      for (const lot of data.lots) {
        if (!kept.has(lot.id)) await syncClient.remove('lot', lot.id);
      }

      // Équipe : ouvriers et chefs de chantier.
      const links = new Map(data.links.map((l) => [l.workerId, l.id]));
      for (const workerId of draft.workerIds) {
        if (!links.has(workerId))
          await syncClient.create('projectWorker', { projectId: pid, workerId });
      }
      for (const [workerId, linkId] of links) {
        if (!draft.workerIds.has(workerId)) await syncClient.remove('projectWorker', linkId);
      }
      const members = new Map(data.members.map((m) => [m.userId, m.id]));
      for (const userId of draft.memberIds) {
        if (!members.has(userId))
          await syncClient.create('projectMember', { projectId: pid, userId });
      }
      for (const [userId, memberId] of members) {
        if (!draft.memberIds.has(userId)) await syncClient.remove('projectMember', memberId);
      }

      void syncClient.sync();
      void navigate('/chantiers');
    } catch {
      setError(t('projects.errors.save'));
      setSaving(false);
    }
  };

  const remove = async () => {
    setConfirmDelete(false);
    await syncClient.remove('project', id!);
    void syncClient.sync();
    void navigate('/chantiers');
  };

  return (
    <>
      <Link to="/chantiers" className="mb-2 inline-flex min-h-12 items-center gap-2 font-bold">
        <ArrowLeft aria-hidden="true" className="size-5" /> {t('common.back')}
      </Link>
      <PageTitle>{isNew ? t('projects.newTitle') : t('projects.editTitle')}</PageTitle>
      <form className="space-y-6" onSubmit={(event) => void save(event)} noValidate>
        <fieldset disabled={!canWrite || saving} className="space-y-4">
          <TextField
            label={t('projects.fields.name')}
            value={draft.name}
            onChange={(e) => set('name', e.target.value)}
            maxLength={120}
            required
          />
          <TextField
            label={t('projects.fields.client')}
            value={draft.clientName}
            onChange={(e) => set('clientName', e.target.value)}
            maxLength={120}
          />
          <TextField
            label={t('projects.fields.address')}
            value={draft.address}
            onChange={(e) => set('address', e.target.value)}
            maxLength={240}
          />
          <div className="grid grid-cols-2 gap-3">
            <TextField
              type="date"
              label={t('projects.fields.start')}
              value={draft.plannedStart}
              onChange={(e) => set('plannedStart', e.target.value)}
            />
            <TextField
              type="date"
              label={t('projects.fields.end')}
              value={draft.plannedEnd}
              onChange={(e) => set('plannedEnd', e.target.value)}
            />
          </div>
          <SelectField
            label={t('projects.fields.status')}
            value={draft.status}
            onChange={(e) => set('status', e.target.value as ProjectStatus)}
          >
            {PROJECT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {t(`projects.status.${status}`)}
              </option>
            ))}
          </SelectField>
          {showAmounts && (
            <>
              <TextField
                label={t('projects.fields.contract')}
                value={draft.contractAmount}
                onChange={(e) => set('contractAmount', e.target.value)}
                inputMode="numeric"
              />
              <TextField
                label={t('projects.fields.budget')}
                hint={t('projects.fields.budgetHint')}
                value={draft.internalBudget}
                onChange={(e) => set('internalBudget', e.target.value)}
                inputMode="numeric"
              />
            </>
          )}
        </fieldset>

        <fieldset disabled={!canWrite || saving} className="space-y-3">
          <legend className="text-xl font-bold">{t('projects.lotsTitle')}</legend>
          {draft.lots.length === 0 && (
            <p className="text-base text-muted">{t('projects.noLots')}</p>
          )}
          {draft.lots.map((lot, index) => (
            <div key={lot.key} className="flex items-end gap-2">
              <div className="flex-1">
                <label className="text-sm font-bold" htmlFor={`lot-${lot.key}`}>
                  {t('projects.lotName', { index: index + 1 })}
                </label>
                <input
                  id={`lot-${lot.key}`}
                  className={inputClass}
                  value={lot.name}
                  maxLength={120}
                  onChange={(e) => setLot(lot.key, { name: e.target.value })}
                />
              </div>
              {showAmounts && (
                <div className="w-32">
                  <label className="text-sm font-bold" htmlFor={`lot-amount-${lot.key}`}>
                    {t('projects.lotAmount')}
                  </label>
                  <input
                    id={`lot-amount-${lot.key}`}
                    className={inputClass}
                    value={lot.amount}
                    inputMode="numeric"
                    onChange={(e) => setLot(lot.key, { amount: e.target.value })}
                  />
                </div>
              )}
              <button
                type="button"
                aria-label={t('projects.removeLot', { name: lot.name || index + 1 })}
                className="flex size-14 shrink-0 items-center justify-center rounded-xl border-2 border-line"
                onClick={() =>
                  set(
                    'lots',
                    draft.lots.filter((l) => l.key !== lot.key),
                  )
                }
              >
                <X aria-hidden="true" className="size-6" />
              </button>
            </div>
          ))}
          <Button
            variant="secondary"
            icon={Plus}
            onClick={() =>
              set('lots', [...draft.lots, { id: null, key: uuidv7(), name: '', amount: '' }])
            }
          >
            {t('projects.addLot')}
          </Button>
        </fieldset>

        <fieldset disabled={!canWrite || saving} className="space-y-2">
          <legend className="text-xl font-bold">{t('projects.teamWorkers')}</legend>
          {data.workers.length === 0 ? (
            <p className="text-base text-muted">
              {t('projects.noWorkers')}{' '}
              <Link to="/ouvriers/nouveau" className="font-bold underline">
                {t('workers.add')}
              </Link>
            </p>
          ) : (
            data.workers.map((worker) => (
              <CheckRow
                key={worker.id}
                checked={draft.workerIds.has(worker.id)}
                onChange={(checked) => toggle('workerIds', worker.id, checked)}
              >
                {worker.name}
                {worker.trade ? ` · ${worker.trade}` : ''}
              </CheckRow>
            ))
          )}
        </fieldset>

        <fieldset disabled={!canWrite || saving} className="space-y-2">
          <legend className="text-xl font-bold">{t('projects.teamForemen')}</legend>
          {!online ? (
            <p className="text-base text-muted">{t('projects.foremenOffline')}</p>
          ) : users.isError ? (
            <p className="text-base text-danger">{t('projects.foremenError')}</p>
          ) : users.isPending ? (
            <p className="text-base text-muted">{t('common.loading')}</p>
          ) : foremen.length === 0 ? (
            <p className="text-base text-muted">{t('projects.noForemen')}</p>
          ) : (
            foremen.map((foreman) => (
              <CheckRow
                key={foreman.id}
                checked={draft.memberIds.has(foreman.id)}
                onChange={(checked) => toggle('memberIds', foreman.id, checked)}
              >
                {foreman.name} · {foreman.phone}
              </CheckRow>
            ))
          )}
        </fieldset>

        {error && <Alert>{error}</Alert>}
        {canWrite && (
          <Button type="submit" icon={Save} disabled={saving}>
            {t('common.save')}
          </Button>
        )}
        {canWrite && !isNew && (
          <Button variant="secondary" icon={Trash2} onClick={() => setConfirmDelete(true)}>
            {t('projects.delete')}
          </Button>
        )}
        <p className="text-sm text-muted">{t('common.offlineSaved')}</p>
      </form>

      {confirmDelete && (
        <ConfirmDialog
          title={t('projects.deleteTitle')}
          confirmLabel={t('projects.delete')}
          cancelLabel={t('common.cancel')}
          onConfirm={() => void remove()}
          onCancel={() => setConfirmDelete(false)}
        >
          <p>{t('projects.deleteBody', { name: data.project?.name })}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
