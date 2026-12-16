import { type PhotoRow, type StockMovementRow, formatDate } from '@chantier/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ChevronRight,
  ClipboardList,
  PackageCheck,
  PackageMinus,
  Package,
  ShoppingCart,
  Truck,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Card, EmptyState, PageTitle } from '../../components/ui';
import { useActiveProject } from '../../lib/activeProject';
import { db } from '../../sync/runtime';
import { useCanWrite } from '../site/access';
import { PhotoThumb, PhotoViewer } from '../site/photoParts';
import { isOpenRequest, stockLines } from './stockData';
import { useQuantityLabel } from './stockParts';

/** Mouvements récents affichés (les plus anciens restent dans le calcul du stock). */
const RECENT = 15;

const STATE_STYLES = {
  negative: 'bg-danger-soft text-danger',
  low: 'bg-warn-soft text-warn',
  ok: 'bg-ok-soft text-ok',
} as const;

/**
 * Onglet Stock : ce qui reste sur le chantier actif, matériau par matériau, les dernières
 * livraisons et sorties, et l'accès aux demandes de matériaux. Quantités seulement.
 */
export function StockPage() {
  const { t } = useTranslation();
  const { projects, active } = useActiveProject();
  const canWrite = useCanWrite('stockMovement');
  const quantityLabel = useQuantityLabel();
  const projectId = active?.id;
  const [viewing, setViewing] = useState<PhotoRow | null>(null);

  const data = useLiveQuery(async () => {
    if (!projectId) return undefined;
    const [materials, suppliers, movements, requests, photos, lots] = await Promise.all([
      db.material.toArray(),
      db.supplier.toArray(),
      db.stockMovement.where('projectId').equals(projectId).toArray(),
      db.materialRequest.where('projectId').equals(projectId).toArray(),
      db.photo.where('projectId').equals(projectId).toArray(),
      db.lot.where('projectId').equals(projectId).toArray(),
    ]);
    const live = movements.filter((m) => !m.deletedAt);
    return {
      materials: new Map(materials.map((m) => [m.id, m])),
      suppliers: new Map(suppliers.map((s) => [s.id, s])),
      lots: new Map(lots.map((l) => [l.id, l])),
      lines: stockLines(materials, live),
      recent: live
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
        .slice(0, RECENT),
      openRequests: requests.filter((r) => !r.deletedAt && isOpenRequest(r)).length,
      photos: new Map(photos.filter((p) => !p.deletedAt).map((p) => [p.id, p])),
    };
  }, [projectId]);

  if (projects === undefined || (projectId && data === undefined)) return null;
  if (!active || !data) {
    return (
      <>
        <PageTitle>{t('stock.title')}</PageTitle>
        <EmptyState icon={Package} title={t('today.noProjectTitle')}>
          {t('today.noProjectBody')}
        </EmptyState>
      </>
    );
  }

  const movementText = (movement: StockMovementRow) => {
    const material = data.materials.get(movement.materialId);
    const quantity = quantityLabel(Math.abs(movement.quantity), material?.unit);
    const name = material?.name ?? t('stock.unknownMaterial');
    if (movement.type === 'entree') return t('stock.movement.entree', { quantity, name });
    if (movement.type === 'sortie') return t('stock.movement.sortie', { quantity, name });
    return movement.quantity >= 0
      ? t('stock.movement.ajustementPlus', { quantity, name })
      : t('stock.movement.ajustementMinus', { quantity, name });
  };

  return (
    <>
      <PageTitle aside={active.name}>{t('stock.title')}</PageTitle>

      {canWrite && (
        <div className="mb-4 grid grid-cols-2 gap-3">
          <Link
            to="/stock/livraison"
            className="col-span-2 flex min-h-20 items-center gap-4 rounded-2xl bg-ink px-5 text-white active:bg-ink-soft"
          >
            <Truck aria-hidden="true" className="size-9 shrink-0 text-signal" strokeWidth={2} />
            <span className="text-xl font-extrabold">{t('stock.actions.delivery')}</span>
          </Link>
          <Link
            to="/stock/sortie"
            className="flex min-h-20 flex-col items-center justify-center gap-1 rounded-2xl border-2 border-ink bg-paper active:bg-surface"
          >
            <PackageMinus aria-hidden="true" className="size-7" strokeWidth={2} />
            <span className="text-lg font-bold">{t('stock.actions.use')}</span>
          </Link>
          <Link
            to="/stock/comptage"
            className="flex min-h-20 flex-col items-center justify-center gap-1 rounded-2xl border-2 border-ink bg-paper active:bg-surface"
          >
            <ClipboardList aria-hidden="true" className="size-7" strokeWidth={2} />
            <span className="text-lg font-bold">{t('stock.actions.count')}</span>
          </Link>
        </div>
      )}

      <Card className="mb-5">
        <Link to="/stock/demandes" className="flex min-h-14 items-center gap-3 text-lg font-bold">
          <ShoppingCart aria-hidden="true" className="size-6 shrink-0" strokeWidth={2.25} />
          <span className="flex-1">
            <span className="block">{t('stock.requests.title')}</span>
            <span className="block text-sm font-normal text-ink-soft">
              {t('stock.requests.openCount', { count: data.openRequests })}
            </span>
          </span>
          <ChevronRight aria-hidden="true" className="size-6 text-muted" />
        </Link>
      </Card>

      <section aria-labelledby="stock-levels" className="mb-6">
        <h2 id="stock-levels" className="mb-2 text-xl font-extrabold">
          {t('stock.levels')}
        </h2>
        {data.lines.length === 0 ? (
          <EmptyState icon={PackageCheck} title={t('stock.emptyTitle')}>
            {t('stock.emptyBody')}
          </EmptyState>
        ) : (
          <ul className="space-y-2">
            {data.lines.map(({ material, level, state }) => (
              <li key={material.id}>
                <Card className={state === 'negative' ? 'border-danger' : ''}>
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-lg font-bold">{material.name}</h3>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-sm font-bold ${STATE_STYLES[state]}`}
                    >
                      {t(`stock.states.${state}`)}
                    </span>
                  </div>
                  <p className="mt-1 text-2xl font-extrabold">
                    {quantityLabel(level.remaining, material.unit)}
                  </p>
                  <p className="text-sm text-ink-soft">
                    {t('stock.levelDetail', {
                      received: quantityLabel(level.received, material.unit),
                      used: quantityLabel(level.used, material.unit),
                    })}
                  </p>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      {data.recent.length > 0 && (
        <section aria-labelledby="stock-recent" className="mb-6">
          <h2 id="stock-recent" className="mb-2 text-xl font-extrabold">
            {t('stock.recent')}
          </h2>
          <ul className="space-y-2">
            {data.recent.map((movement) => {
              const supplier = movement.supplierId
                ? data.suppliers.get(movement.supplierId)
                : undefined;
              const lot = movement.lotId ? data.lots.get(movement.lotId) : undefined;
              const voucher = movement.voucherPhotoId
                ? data.photos.get(movement.voucherPhotoId)
                : undefined;
              return (
                <li key={movement.id}>
                  <Card>
                    <div className="flex gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-base font-bold">{movementText(movement)}</p>
                        <p className="text-sm text-ink-soft">
                          {[
                            formatDate(movement.date),
                            supplier?.name,
                            movement.voucherNumber &&
                              t('stock.voucherShort', { number: movement.voucherNumber }),
                            lot?.name,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {movement.note && <p className="mt-1 text-sm">{movement.note}</p>}
                      </div>
                      {voucher && (
                        <div className="w-24 shrink-0">
                          <PhotoThumb photo={voucher} onOpen={() => setViewing(voucher)} />
                        </div>
                      )}
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <Card>
        <Link to="/stock/catalogue" className="flex min-h-14 items-center gap-3 text-lg font-bold">
          <Package aria-hidden="true" className="size-6 shrink-0" strokeWidth={2.25} />
          <span className="flex-1">{t('stock.catalog.title')}</span>
          <ChevronRight aria-hidden="true" className="size-6 text-muted" />
        </Link>
      </Card>

      {viewing && <PhotoViewer photo={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}
