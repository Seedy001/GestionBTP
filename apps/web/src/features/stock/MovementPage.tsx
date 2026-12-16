import { formatDate, todayInDakar } from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { Alert, SelectField, TextField } from '../../components/form';
import { Button, Card, PageTitle } from '../../components/ui';
import { useActiveProject } from '../../lib/activeProject';
import type { PreparedPhoto } from '../../lib/photos';
import { db, syncClient } from '../../sync/runtime';
import { useCanWrite } from '../site/access';
import { PhotoCaptureButton } from '../site/photoParts';
import {
  activeMaterials,
  countAdjustment,
  linkableRequests,
  parseQuantity,
  shouldMarkDelivered,
  stockLines,
} from './stockData';
import {
  EMPTY_MATERIAL_CHOICE,
  type MaterialChoice,
  MaterialPicker,
  NEW_MATERIAL,
  isMaterialChoiceValid,
  resolveMaterial,
  useQuantityLabel,
} from './stockParts';

type Kind = 'livraison' | 'sortie' | 'comptage';
const KINDS: readonly Kind[] = ['livraison', 'sortie', 'comptage'];

const NEW_SUPPLIER = '__new';

interface FormState {
  material: MaterialChoice;
  quantity: string;
  supplierId: string;
  newSupplier: string;
  voucherNumber: string;
  photo: PreparedPhoto | null;
  requestId: string;
  lotId: string;
  date: string;
  note: string;
}

/**
 * Saisie d'un mouvement de stock sur le chantier actif :
 * - livraison reçue (avec fournisseur, numéro et photo du bon, demande livrée) ;
 * - sortie (matériau utilisé, pour quel lot) ;
 * - comptage (ce qui est réellement sur place : l'écart corrige le stock).
 */
export function MovementPage() {
  const { kind: rawKind } = useParams();
  const kind = KINDS.find((k) => k === rawKind);
  if (!kind) return <Navigate to="/stock" replace />;
  return <MovementForm kind={kind} />;
}

function MovementForm({ kind }: { kind: Kind }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { projects, active } = useActiveProject();
  const canWrite = useCanWrite('stockMovement');
  const quantityLabel = useQuantityLabel();
  const projectId = active?.id;
  const today = todayInDakar();
  const [form, setForm] = useState<FormState>(() => ({
    material: { ...EMPTY_MATERIAL_CHOICE, materialId: params.get('materiau') ?? '' },
    quantity: '',
    supplierId: '',
    newSupplier: '',
    voucherNumber: '',
    photo: null,
    requestId: params.get('demande') ?? '',
    lotId: '',
    date: today,
    note: '',
  }));
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);

  const data = useLiveQuery(async () => {
    if (!projectId) return undefined;
    const [materials, suppliers, movements, requests, lots] = await Promise.all([
      db.material.toArray(),
      db.supplier.toArray(),
      db.stockMovement.where('projectId').equals(projectId).toArray(),
      db.materialRequest.where('projectId').equals(projectId).toArray(),
      db.lot.where('projectId').equals(projectId).toArray(),
    ]);
    return {
      materials: activeMaterials(materials),
      suppliers: suppliers
        .filter((s) => !s.deletedAt)
        .sort((a, b) => a.name.localeCompare(b.name, 'fr')),
      movements: movements.filter((m) => !m.deletedAt),
      requests: requests.filter((r) => !r.deletedAt),
      lots: lots
        .filter((l) => !l.deletedAt)
        .sort(
          (a, b) => (a.position ?? 0) - (b.position ?? 0) || a.name.localeCompare(b.name, 'fr'),
        ),
    };
  }, [projectId]);

  if (projects === undefined || (projectId && data === undefined)) return null;
  if (!active || !data || !canWrite) return <Navigate to="/stock" replace />;

  const materialId =
    form.material.materialId && form.material.materialId !== NEW_MATERIAL
      ? form.material.materialId
      : '';
  const material = data.materials.find((m) => m.id === materialId);
  const level = stockLines(data.materials, data.movements).find(
    (line) => line.material.id === materialId,
  )?.level;
  const remaining = level?.remaining ?? 0;
  const unit = material?.unit ?? form.material.newUnit;

  const quantity = parseQuantity(form.quantity);
  const quantityOk =
    Number.isFinite(quantity) && (kind === 'comptage' ? quantity >= 0 : quantity > 0);
  const delta = kind === 'comptage' && quantityOk ? countAdjustment(quantity, remaining) : null;
  const requests = materialId ? linkableRequests(data.requests, data.movements, materialId) : [];
  const supplierOk = form.supplierId !== NEW_SUPPLIER || form.newSupplier.trim() !== '';
  const materialOk = isMaterialChoiceValid(form.material);
  // Un comptage sans écart ne crée rien : le stock est déjà juste.
  const nothingToFix = kind === 'comptage' && quantityOk && delta === null;
  const valid = materialOk && quantityOk && supplierOk && !!form.date && !nothingToFix;

  const set = (patch: Partial<FormState>) => setForm((current) => ({ ...current, ...patch }));

  const save = async () => {
    setSubmitted(true);
    if (!valid || saving) return;
    setSaving(true);
    try {
      const resolvedMaterial = await resolveMaterial(form.material, data.materials);
      let supplierId: string | null = null;
      if (kind === 'livraison') {
        if (form.supplierId === NEW_SUPPLIER) {
          supplierId = await syncClient.create('supplier', { name: form.newSupplier.trim() });
        } else {
          supplierId = form.supplierId || null;
        }
      }
      let voucherPhotoId: string | null = null;
      if (kind === 'livraison' && form.photo) {
        voucherPhotoId = await syncClient.addPhoto(
          {
            projectId: active.id,
            caption: form.voucherNumber.trim()
              ? t('stock.voucherCaptionNumber', { number: form.voucherNumber.trim() })
              : t('stock.voucherCaption'),
            takenAt: new Date().toISOString(),
            width: form.photo.width,
            height: form.photo.height,
          },
          form.photo,
        );
      }
      const requestId =
        kind === 'livraison' && requests.some((r) => r.id === form.requestId)
          ? form.requestId
          : null;
      const movementQuantity = kind === 'comptage' ? (delta ?? 0) : quantity;
      const movement = {
        projectId: active.id,
        materialId: resolvedMaterial,
        type: kind === 'livraison' ? 'entree' : kind === 'sortie' ? 'sortie' : 'ajustement',
        quantity: movementQuantity,
        supplierId,
        lotId: kind === 'sortie' ? form.lotId || null : null,
        voucherNumber: kind === 'livraison' ? form.voucherNumber.trim() || null : null,
        voucherPhotoId,
        materialRequestId: requestId,
        date: form.date,
        note: form.note.trim() || null,
      } as const;
      const id = await syncClient.create('stockMovement', movement);

      // Tout ce qui était demandé est arrivé : la demande passe à « livrée ».
      if (requestId) {
        const request = data.requests.find((r) => r.id === requestId);
        const withNew = [...data.movements, { ...movement, id }];
        if (request && shouldMarkDelivered(request, withNew)) {
          await syncClient.update('materialRequest', request.id, { status: 'livree' });
        }
      }
      navigate('/stock');
    } finally {
      setSaving(false);
    }
  };

  const quantityError = !submitted
    ? null
    : !quantityOk
      ? t(kind === 'comptage' ? 'stock.errors.countInvalid' : 'stock.errors.quantityInvalid')
      : nothingToFix
        ? t('stock.errors.countSame')
        : null;

  return (
    <>
      <Link
        to="/stock"
        className="mb-3 inline-flex min-h-12 items-center gap-2 text-base font-bold"
      >
        <ArrowLeft aria-hidden="true" className="size-5" />
        {t('stock.title')}
      </Link>
      <PageTitle aside={active.name}>{t(`stock.form.${kind}Title`)}</PageTitle>

      <Card className="space-y-4">
        <MaterialPicker
          label={t('stock.material')}
          materials={data.materials}
          value={form.material}
          allowNew={kind === 'livraison'}
          error={submitted && !materialOk ? t('stock.errors.materialRequired') : null}
          onChange={(value) => set({ material: value, requestId: '' })}
        />

        {kind !== 'livraison' && material && (
          <p className="text-base">
            {t('stock.form.theoretical', { quantity: quantityLabel(remaining, unit) })}
          </p>
        )}

        <TextField
          label={t(kind === 'comptage' ? 'stock.form.counted' : 'stock.form.quantity')}
          hint={t('stock.form.quantityHint', { unit: t(`stock.unitNames.${unit}`) })}
          inputMode="decimal"
          value={form.quantity}
          error={quantityError}
          onChange={(event) => set({ quantity: event.target.value })}
        />

        {kind === 'comptage' && delta !== null && (
          <Alert tone="warn">
            {delta > 0
              ? t('stock.form.countMore', { quantity: quantityLabel(delta, unit) })
              : t('stock.form.countLess', { quantity: quantityLabel(-delta, unit) })}
          </Alert>
        )}
        {kind === 'sortie' && material && quantityOk && quantity > remaining && (
          <Alert tone="warn">{t('stock.form.overRemaining')}</Alert>
        )}

        {kind === 'livraison' && (
          <>
            <SelectField
              label={t('stock.supplier')}
              value={form.supplierId}
              onChange={(event) => set({ supplierId: event.target.value })}
            >
              <option value="">{t('stock.noSupplier')}</option>
              {data.suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
              <option value={NEW_SUPPLIER}>{t('stock.newSupplierOption')}</option>
            </SelectField>
            {form.supplierId === NEW_SUPPLIER && (
              <TextField
                label={t('stock.supplierName')}
                value={form.newSupplier}
                maxLength={120}
                error={submitted && !supplierOk ? t('stock.errors.supplierRequired') : null}
                onChange={(event) => set({ newSupplier: event.target.value })}
              />
            )}
            <TextField
              label={t('stock.voucherNumber')}
              value={form.voucherNumber}
              maxLength={60}
              onChange={(event) => set({ voucherNumber: event.target.value })}
            />
            {form.photo ? (
              <Alert tone="ok">{t('stock.voucherPhotoReady')}</Alert>
            ) : (
              <PhotoCaptureButton
                label={t('stock.voucherPhoto')}
                variant="secondary"
                onCaptured={(photo) => set({ photo })}
              />
            )}
            {requests.length > 0 && (
              <SelectField
                label={t('stock.form.forRequest')}
                hint={t('stock.form.forRequestHint')}
                value={form.requestId}
                onChange={(event) => set({ requestId: event.target.value })}
              >
                <option value="">{t('stock.form.noRequest')}</option>
                {requests.map((request) => (
                  <option key={request.id} value={request.id}>
                    {t('stock.form.requestOption', {
                      date: formatDate(request.createdAt.slice(0, 10)),
                      status: t(`stock.requestStatuses.${request.status ?? 'demandee'}`),
                    })}
                  </option>
                ))}
              </SelectField>
            )}
          </>
        )}

        {kind === 'sortie' && data.lots.length > 0 && (
          <SelectField
            label={t('stock.form.lot')}
            value={form.lotId}
            onChange={(event) => set({ lotId: event.target.value })}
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
          label={t('stock.form.date')}
          type="date"
          max={today}
          value={form.date}
          error={submitted && !form.date ? t('stock.errors.dateRequired') : null}
          onChange={(event) => set({ date: event.target.value })}
        />
        <TextField
          label={t('stock.form.note')}
          value={form.note}
          maxLength={500}
          onChange={(event) => set({ note: event.target.value })}
        />

        <Button onClick={() => void save()} disabled={saving}>
          {t('common.save')}
        </Button>
        <Button variant="secondary" onClick={() => navigate('/stock')}>
          {t('common.cancel')}
        </Button>
      </Card>
    </>
  );
}
