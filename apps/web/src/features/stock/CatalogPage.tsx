import type { MaterialRow, MaterialUnit, SupplierRow } from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Pencil, Phone, Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { TextField } from '../../components/form';
import { Button, Card, PageTitle } from '../../components/ui';
import { db, syncClient } from '../../sync/runtime';
import { useCanWrite } from '../site/access';
import { activeMaterials, parseQuantity } from './stockData';
import { UnitSelect, useCanEditCatalogEntry, useQuantityLabel } from './stockParts';

interface MaterialForm {
  id: string | null;
  name: string;
  unit: MaterialUnit;
  threshold: string;
}

interface SupplierForm {
  id: string | null;
  name: string;
  phone: string;
}

/**
 * Matériaux et fournisseurs de l'entreprise, communs à tous les chantiers.
 * Le chef de chantier en ajoute ; il ne modifie que ceux qu'il a créés (le bureau gère le reste).
 * Aucun prix : l'application ne suit que les quantités.
 */
export function CatalogPage() {
  const { t } = useTranslation();
  const canWrite = useCanWrite('material');
  const canEdit = useCanEditCatalogEntry();
  const quantityLabel = useQuantityLabel();
  const [material, setMaterial] = useState<MaterialForm | null>(null);
  const [supplier, setSupplier] = useState<SupplierForm | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const data = useLiveQuery(async () => {
    const [materials, suppliers] = await Promise.all([
      db.material.toArray(),
      db.supplier.toArray(),
    ]);
    return {
      materials: activeMaterials(materials),
      suppliers: suppliers
        .filter((s) => !s.deletedAt)
        .sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    };
  });
  if (!data) return null;

  const thresholdValue = (text: string) => (text.trim() === '' ? null : parseQuantity(text));
  const materialValid =
    !!material?.name.trim() &&
    (thresholdValue(material.threshold) === null ||
      Number.isFinite(thresholdValue(material.threshold)));

  const saveMaterial = async () => {
    setSubmitted(true);
    if (!material || !materialValid) return;
    const input = {
      name: material.name.trim(),
      unit: material.unit,
      alertThreshold: thresholdValue(material.threshold),
    };
    if (material.id) await syncClient.update('material', material.id, input);
    else await syncClient.create('material', input);
    setMaterial(null);
    setSubmitted(false);
  };

  const saveSupplier = async () => {
    setSubmitted(true);
    if (!supplier || !supplier.name.trim()) return;
    const input = { name: supplier.name.trim(), phone: supplier.phone.trim() || null };
    if (supplier.id) await syncClient.update('supplier', supplier.id, input);
    else await syncClient.create('supplier', input);
    setSupplier(null);
    setSubmitted(false);
  };

  const editMaterial = (row: MaterialRow) => {
    setSubmitted(false);
    setMaterial({
      id: row.id,
      name: row.name,
      unit: row.unit,
      threshold: row.alertThreshold == null ? '' : String(row.alertThreshold).replace('.', ','),
    });
  };
  const editSupplier = (row: SupplierRow) => {
    setSubmitted(false);
    setSupplier({ id: row.id, name: row.name, phone: row.phone ?? '' });
  };

  const materialFormCard = material && (
    <Card className="space-y-3">
      <h3 className="text-lg font-bold">
        {t(material.id ? 'stock.catalog.editMaterial' : 'stock.catalog.newMaterial')}
      </h3>
      <TextField
        label={t('stock.materialName')}
        value={material.name}
        maxLength={120}
        placeholder={t('stock.materialNamePlaceholder')}
        error={submitted && !material.name.trim() ? t('stock.errors.nameRequired') : null}
        onChange={(event) => setMaterial({ ...material, name: event.target.value })}
      />
      <UnitSelect value={material.unit} onChange={(unit) => setMaterial({ ...material, unit })} />
      <TextField
        label={t('stock.catalog.threshold')}
        hint={t('stock.catalog.thresholdHint')}
        inputMode="decimal"
        value={material.threshold}
        error={
          submitted && !materialValid && material.name.trim()
            ? t('stock.errors.quantityInvalid')
            : null
        }
        onChange={(event) => setMaterial({ ...material, threshold: event.target.value })}
      />
      <Button onClick={() => void saveMaterial()}>{t('common.save')}</Button>
      <Button variant="secondary" onClick={() => setMaterial(null)}>
        {t('common.cancel')}
      </Button>
    </Card>
  );

  const supplierFormCard = supplier && (
    <Card className="space-y-3">
      <h3 className="text-lg font-bold">
        {t(supplier.id ? 'stock.catalog.editSupplier' : 'stock.catalog.newSupplier')}
      </h3>
      <TextField
        label={t('stock.supplierName')}
        value={supplier.name}
        maxLength={120}
        error={submitted && !supplier.name.trim() ? t('stock.errors.nameRequired') : null}
        onChange={(event) => setSupplier({ ...supplier, name: event.target.value })}
      />
      <TextField
        label={t('stock.catalog.phone')}
        type="tel"
        inputMode="tel"
        value={supplier.phone}
        maxLength={30}
        onChange={(event) => setSupplier({ ...supplier, phone: event.target.value })}
      />
      <Button onClick={() => void saveSupplier()}>{t('common.save')}</Button>
      <Button variant="secondary" onClick={() => setSupplier(null)}>
        {t('common.cancel')}
      </Button>
    </Card>
  );

  return (
    <>
      <Link
        to="/stock"
        className="mb-3 inline-flex min-h-12 items-center gap-2 text-base font-bold"
      >
        <ArrowLeft aria-hidden="true" className="size-5" />
        {t('stock.title')}
      </Link>
      <PageTitle>{t('stock.catalog.title')}</PageTitle>
      <p className="mb-4 text-base text-ink-soft">{t('stock.catalog.help')}</p>

      <section aria-labelledby="catalog-materials" className="mb-6 space-y-3">
        <h2 id="catalog-materials" className="text-xl font-extrabold">
          {t('stock.catalog.materials')}
        </h2>
        {canWrite && !material && (
          <Button
            icon={Plus}
            variant="secondary"
            onClick={() => {
              setSubmitted(false);
              setMaterial({ id: null, name: '', unit: 'sac', threshold: '' });
            }}
          >
            {t('stock.catalog.addMaterial')}
          </Button>
        )}
        {materialFormCard}
        {data.materials.length === 0 ? (
          <p className="text-base text-muted">{t('stock.catalog.noMaterial')}</p>
        ) : (
          <ul className="space-y-2">
            {data.materials.map((row) => (
              <li key={row.id}>
                <Card className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-bold">{row.name}</p>
                    <p className="text-sm text-ink-soft">
                      {t(`stock.unitNames.${row.unit}`)}
                      {row.alertThreshold != null &&
                        ` · ${t('stock.catalog.thresholdShort', {
                          quantity: quantityLabel(row.alertThreshold, row.unit),
                        })}`}
                    </p>
                  </div>
                  {canWrite && canEdit(row) && (
                    <button
                      type="button"
                      onClick={() => editMaterial(row)}
                      aria-label={t('stock.catalog.editNamed', { name: row.name })}
                      className="flex size-12 shrink-0 items-center justify-center rounded-xl border-2 border-ink"
                    >
                      <Pencil aria-hidden="true" className="size-5" />
                    </button>
                  )}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="catalog-suppliers" className="space-y-3">
        <h2 id="catalog-suppliers" className="text-xl font-extrabold">
          {t('stock.catalog.suppliers')}
        </h2>
        {canWrite && !supplier && (
          <Button
            icon={Plus}
            variant="secondary"
            onClick={() => {
              setSubmitted(false);
              setSupplier({ id: null, name: '', phone: '' });
            }}
          >
            {t('stock.catalog.addSupplier')}
          </Button>
        )}
        {supplierFormCard}
        {data.suppliers.length === 0 ? (
          <p className="text-base text-muted">{t('stock.catalog.noSupplier')}</p>
        ) : (
          <ul className="space-y-2">
            {data.suppliers.map((row) => (
              <li key={row.id}>
                <Card className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-bold">{row.name}</p>
                    {row.phone && (
                      <a
                        href={`tel:${row.phone.replace(/\s/g, '')}`}
                        className="inline-flex min-h-10 items-center gap-1 text-base font-semibold underline"
                      >
                        <Phone aria-hidden="true" className="size-4" />
                        {row.phone}
                      </a>
                    )}
                  </div>
                  {canWrite && canEdit(row) && (
                    <button
                      type="button"
                      onClick={() => editSupplier(row)}
                      aria-label={t('stock.catalog.editNamed', { name: row.name })}
                      className="flex size-12 shrink-0 items-center justify-center rounded-xl border-2 border-ink"
                    >
                      <Pencil aria-hidden="true" className="size-5" />
                    </button>
                  )}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
