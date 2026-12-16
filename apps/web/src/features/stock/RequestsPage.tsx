import {
  type MaterialRequestRow,
  type MaterialRow,
  type StockMovementRow,
  formatDate,
  requestProgress,
  todayInDakar,
} from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Ban, Check, PackageCheck, Plus, ShoppingCart, Truck, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { Alert, TextField } from '../../components/form';
import { Button, Card, ConfirmDialog, EmptyState, PageTitle } from '../../components/ui';
import { useActiveProject } from '../../lib/activeProject';
import { db, syncClient } from '../../sync/runtime';
import { useCanWrite } from '../site/access';
import { activeMaterials, isOpenRequest, parseQuantity, sortRequests } from './stockData';
import {
  EMPTY_MATERIAL_CHOICE,
  type MaterialChoice,
  MaterialPicker,
  NEW_MATERIAL,
  isMaterialChoiceValid,
  resolveMaterial,
  useIsOffice,
  useQuantityLabel,
} from './stockParts';

type Filter = 'open' | 'all';

const STATUS_STYLES = {
  demandee: 'bg-warn-soft text-warn',
  validee: 'bg-ok-soft text-ok',
  livree: 'bg-surface text-ink',
  refusee: 'bg-danger-soft text-danger',
  annulee: 'bg-surface text-muted',
} as const;

/** Demandes au plus par écran : le reste se retrouve en filtrant. */
const MAX_REQUESTS = 30;

interface Line {
  material: MaterialChoice;
  quantity: string;
}

interface NewRequest {
  lines: Line[];
  neededBy: string;
  note: string;
}

const emptyLine = (): Line => ({ material: { ...EMPTY_MATERIAL_CHOICE }, quantity: '' });

/**
 * Demandes de matériaux du chantier actif : le chef de chantier demande, le bureau valide ou
 * refuse, la livraison reçue clôt la demande. Quantités seulement, jamais de prix.
 */
export function RequestsPage() {
  const { t } = useTranslation();
  const { projects, active } = useActiveProject();
  const canWrite = useCanWrite('materialRequest');
  const projectId = active?.id;
  const [filter, setFilter] = useState<Filter>('open');
  const [form, setForm] = useState<NewRequest | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);

  const data = useLiveQuery(async () => {
    if (!projectId) return undefined;
    const [materials, requests, movements] = await Promise.all([
      db.material.toArray(),
      db.materialRequest.where('projectId').equals(projectId).toArray(),
      db.stockMovement.where('projectId').equals(projectId).toArray(),
    ]);
    return {
      materials: activeMaterials(materials),
      allMaterials: new Map(materials.map((m) => [m.id, m])),
      requests: sortRequests(requests),
      movements: movements.filter((m) => !m.deletedAt),
    };
  }, [projectId]);

  if (projects === undefined || (projectId && data === undefined)) return null;
  if (!active || !data) {
    return (
      <>
        <PageTitle>{t('stock.requests.title')}</PageTitle>
        <EmptyState icon={ShoppingCart} title={t('today.noProjectTitle')}>
          {t('today.noProjectBody')}
        </EmptyState>
      </>
    );
  }

  const shown = data.requests.filter((r) => filter === 'all' || isOpenRequest(r));
  const openCount = data.requests.filter(isOpenRequest).length;

  const lineErrors = (line: Line) => ({
    material: !isMaterialChoiceValid(line.material),
    quantity: !(parseQuantity(line.quantity) > 0),
  });
  const duplicate = (lines: Line[]) => {
    const ids = lines.map((l) => l.material.materialId).filter((id) => id && id !== NEW_MATERIAL);
    return new Set(ids).size !== ids.length;
  };

  const create = async () => {
    if (!form) return;
    setSubmitted(true);
    const invalid = form.lines.some((line) => {
      const errors = lineErrors(line);
      return errors.material || errors.quantity;
    });
    if (invalid || duplicate(form.lines) || saving) return;
    setSaving(true);
    try {
      const items: { materialId: string; quantity: number }[] = [];
      for (const line of form.lines) {
        const materialId = await resolveMaterial(line.material, data.materials);
        const existing = items.find((item) => item.materialId === materialId);
        if (existing) existing.quantity += parseQuantity(line.quantity);
        else items.push({ materialId, quantity: parseQuantity(line.quantity) });
      }
      await syncClient.create('materialRequest', {
        projectId: active.id,
        items,
        neededBy: form.neededBy || null,
        note: form.note.trim() || null,
        status: 'demandee',
      });
      setForm(null);
      setSubmitted(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Link
        to="/stock"
        className="mb-3 inline-flex min-h-12 items-center gap-2 text-base font-bold"
      >
        <ArrowLeft aria-hidden="true" className="size-5" />
        {t('stock.title')}
      </Link>
      <PageTitle aside={active.name}>{t('stock.requests.title')}</PageTitle>

      {canWrite && !form && (
        <Button
          icon={Plus}
          className="mb-4"
          onClick={() => setForm({ lines: [emptyLine()], neededBy: '', note: '' })}
        >
          {t('stock.requests.add')}
        </Button>
      )}

      {form && (
        <Card className="mb-5 space-y-4">
          <h2 className="text-lg font-bold">{t('stock.requests.newTitle')}</h2>
          {form.lines.map((line, index) => {
            const errors = submitted ? lineErrors(line) : { material: false, quantity: false };
            const setLine = (patch: Partial<Line>) =>
              setForm({
                ...form,
                lines: form.lines.map((l, i) => (i === index ? { ...l, ...patch } : l)),
              });
            return (
              <div key={index} className="space-y-3 rounded-xl border-2 border-line p-3">
                <MaterialPicker
                  label={t('stock.requests.lineMaterial', { number: index + 1 })}
                  materials={data.materials}
                  value={line.material}
                  error={errors.material ? t('stock.errors.materialRequired') : null}
                  onChange={(material) => setLine({ material })}
                />
                <TextField
                  label={t('stock.form.quantity')}
                  inputMode="decimal"
                  value={line.quantity}
                  error={errors.quantity ? t('stock.errors.quantityInvalid') : null}
                  onChange={(event) => setLine({ quantity: event.target.value })}
                />
                {form.lines.length > 1 && (
                  <Button
                    variant="secondary"
                    icon={X}
                    onClick={() =>
                      setForm({ ...form, lines: form.lines.filter((_, i) => i !== index) })
                    }
                  >
                    {t('stock.requests.removeLine')}
                  </Button>
                )}
              </div>
            );
          })}
          {submitted && duplicate(form.lines) && (
            <Alert>{t('stock.errors.duplicateMaterial')}</Alert>
          )}
          {form.lines.length < 30 && (
            <Button
              variant="secondary"
              icon={Plus}
              onClick={() => setForm({ ...form, lines: [...form.lines, emptyLine()] })}
            >
              {t('stock.requests.addLine')}
            </Button>
          )}
          <TextField
            label={t('stock.requests.neededBy')}
            type="date"
            min={todayInDakar()}
            value={form.neededBy}
            onChange={(event) => setForm({ ...form, neededBy: event.target.value })}
          />
          <TextField
            label={t('stock.requests.note')}
            value={form.note}
            maxLength={500}
            placeholder={t('stock.requests.notePlaceholder')}
            onChange={(event) => setForm({ ...form, note: event.target.value })}
          />
          <Button onClick={() => void create()} disabled={saving}>
            {t('stock.requests.send')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setForm(null);
              setSubmitted(false);
            }}
          >
            {t('common.cancel')}
          </Button>
        </Card>
      )}

      <div
        role="group"
        aria-label={t('stock.requests.filter')}
        className="mb-4 grid grid-cols-2 gap-2"
      >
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
            {value === 'open'
              ? t('stock.requests.filterOpen', { count: openCount })
              : t('stock.requests.filterAll')}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={ShoppingCart} title={t('stock.requests.emptyTitle')}>
          {t('stock.requests.emptyBody')}
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {shown.slice(0, MAX_REQUESTS).map((request) => (
            <RequestCard
              key={request.id}
              request={request}
              materials={data.allMaterials}
              movements={data.movements}
              canWrite={canWrite}
            />
          ))}
        </div>
      )}
    </>
  );
}

function RequestCard({
  request,
  materials,
  movements,
  canWrite,
}: {
  request: MaterialRequestRow;
  materials: Map<string, MaterialRow>;
  movements: readonly StockMovementRow[];
  canWrite: boolean;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const office = useIsOffice();
  const quantityLabel = useQuantityLabel();
  const status = request.status ?? 'demandee';
  const progress = requestProgress(request, movements);
  const [deciding, setDeciding] = useState<'validee' | 'refusee' | null>(null);
  const [officeNote, setOfficeNote] = useState(request.officeNote ?? '');
  const [confirmCancel, setConfirmCancel] = useState(false);

  const decide = async (next: 'validee' | 'refusee') => {
    await syncClient.update('materialRequest', request.id, {
      status: next,
      officeNote: officeNote.trim() || null,
    });
    setDeciding(null);
  };

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-lg font-bold">
          {t('stock.requests.cardTitle', { date: formatDate(request.createdAt.slice(0, 10)) })}
        </h3>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-sm font-bold ${STATUS_STYLES[status]}`}
        >
          {t(`stock.requestStatuses.${status}`)}
        </span>
      </div>
      {request.neededBy && (
        <p className="mt-1 text-base font-semibold">
          {t('stock.requests.neededByShort', { date: formatDate(request.neededBy) })}
        </p>
      )}
      <ul className="mt-2 space-y-1">
        {progress.items.map((item) => {
          const material = materials.get(item.materialId);
          return (
            <li key={item.materialId} className="text-base">
              <span className="font-bold">{material?.name ?? t('stock.unknownMaterial')}</span>
              {' : '}
              {quantityLabel(item.quantity, material?.unit)}
              {item.delivered > 0 && (
                <span className="text-ink-soft">
                  {' · '}
                  {t('stock.requests.delivered', {
                    quantity: quantityLabel(item.delivered, material?.unit),
                  })}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {request.note && <p className="mt-2 text-base text-ink-soft">{request.note}</p>}
      {request.officeNote && (
        <p className="mt-2 rounded-xl bg-surface p-2 text-base">
          <span className="font-semibold">{t('stock.requests.officeNote')} : </span>
          {request.officeNote}
        </p>
      )}

      {canWrite && (
        <div className="mt-3 grid gap-2">
          {office && status === 'demandee' && !deciding && (
            <>
              <Button icon={Check} onClick={() => setDeciding('validee')}>
                {t('stock.requests.approve')}
              </Button>
              <Button variant="secondary" icon={X} onClick={() => setDeciding('refusee')}>
                {t('stock.requests.refuse')}
              </Button>
            </>
          )}
          {deciding && (
            <div className="space-y-3 rounded-xl bg-surface p-3">
              <TextField
                label={t('stock.requests.officeNoteLabel')}
                hint={t(
                  deciding === 'validee'
                    ? 'stock.requests.officeNoteHintApprove'
                    : 'stock.requests.officeNoteHintRefuse',
                )}
                value={officeNote}
                maxLength={500}
                onChange={(event) => setOfficeNote(event.target.value)}
              />
              <Button
                variant={deciding === 'refusee' ? 'danger' : 'primary'}
                onClick={() => void decide(deciding)}
              >
                {t(
                  deciding === 'validee'
                    ? 'stock.requests.confirmApprove'
                    : 'stock.requests.confirmRefuse',
                )}
              </Button>
              <Button variant="secondary" onClick={() => setDeciding(null)}>
                {t('common.cancel')}
              </Button>
            </div>
          )}
          {isOpenRequest(request) && !deciding && (
            <Button
              variant="secondary"
              icon={Truck}
              onClick={() => {
                const next = progress.items.find((item) => item.missing > 0);
                const query = new URLSearchParams({ demande: request.id });
                if (next) query.set('materiau', next.materialId);
                navigate(`/stock/livraison?${query.toString()}`);
              }}
            >
              {t('stock.requests.receive')}
            </Button>
          )}
          {status === 'validee' && !deciding && (
            <Button
              variant="secondary"
              icon={PackageCheck}
              onClick={() =>
                void syncClient.update('materialRequest', request.id, { status: 'livree' })
              }
            >
              {t('stock.requests.markDelivered')}
            </Button>
          )}
          {status === 'demandee' && !deciding && (
            <Button variant="secondary" icon={Ban} onClick={() => setConfirmCancel(true)}>
              {t('stock.requests.cancel')}
            </Button>
          )}
        </div>
      )}

      {confirmCancel && (
        <ConfirmDialog
          title={t('stock.requests.cancelTitle')}
          confirmLabel={t('stock.requests.cancel')}
          cancelLabel={t('common.back')}
          onConfirm={() => {
            setConfirmCancel(false);
            void syncClient.update('materialRequest', request.id, { status: 'annulee' });
          }}
          onCancel={() => setConfirmCancel(false)}
        >
          <p>{t('stock.requests.cancelBody')}</p>
        </ConfirmDialog>
      )}
    </Card>
  );
}
