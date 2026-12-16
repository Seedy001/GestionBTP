import {
  type MaterialRequestRow,
  type MaterialRow,
  type StockLevel,
  type StockMovementLike,
  type StockState,
  computeStock,
  requestProgress,
  roundQuantity,
  stockState,
} from '@chantier/shared';

/**
 * Calculs des écrans Stock (étape 6), séparés de l'affichage pour être testés.
 * Quantités seulement : aucun prix n'existe dans l'application.
 */

export interface StockLine {
  material: MaterialRow;
  level: StockLevel;
  state: StockState;
}

/**
 * Stock du chantier, matériau par matériau : ceux qui posent problème d'abord
 * (négatif, puis sous le seuil), puis par nom.
 */
export function stockLines(
  materials: readonly MaterialRow[],
  movements: readonly StockMovementLike[],
): StockLine[] {
  const byId = new Map(materials.map((m) => [m.id, m]));
  const levels = computeStock(movements);
  const rank: Record<StockState, number> = { negative: 0, low: 1, ok: 2 };
  const lines: StockLine[] = [];
  for (const level of levels.values()) {
    const material = byId.get(level.materialId);
    if (!material) continue; // matériau pas encore reçu par la synchro
    lines.push({ material, level, state: stockState(level, material) });
  }
  return lines.sort(
    (a, b) => rank[a.state] - rank[b.state] || a.material.name.localeCompare(b.material.name, 'fr'),
  );
}

/** Matériaux du catalogue encore actifs, par nom. */
export function activeMaterials(materials: readonly MaterialRow[]): MaterialRow[] {
  return materials.filter((m) => !m.deletedAt).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

/**
 * Ajustement après comptage : écart entre ce qui a été compté et le reste théorique.
 * `null` si le comptage n'est pas un nombre valable ou s'il n'y a rien à corriger.
 */
export function countAdjustment(counted: number, remaining: number): number | null {
  if (!Number.isFinite(counted) || counted < 0) return null;
  const delta = roundQuantity(counted - remaining);
  return delta === 0 ? null : delta;
}

/** Lit une quantité saisie : « 12 », « 2,5 », « 1 250 ». `NaN` si illisible. */
export function parseQuantity(value: string): number {
  const text = value.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  if (text === '') return Number.NaN;
  if (!/^\d+(\.\d{1,3})?$/.test(text)) return Number.NaN;
  return Number(text);
}

/**
 * Demandes auxquelles une livraison de ce matériau peut être rattachée : demandées ou validées,
 * contenant ce matériau, et pas encore entièrement livrées.
 */
export function linkableRequests(
  requests: readonly MaterialRequestRow[],
  movements: readonly StockMovementLike[],
  materialId: string,
): MaterialRequestRow[] {
  return requests
    .filter(
      (r) =>
        !r.deletedAt &&
        (r.status === 'demandee' || r.status === 'validee') &&
        r.items.some((item) => item.materialId === materialId),
    )
    .filter((r) => {
      const progress = requestProgress(r, movements);
      return progress.items.some((item) => item.materialId === materialId && item.missing > 0);
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Faut-il passer la demande à « livrée » ? Oui quand tout est arrivé et que la demande avait été
 * validée par le bureau (une demande encore « demandée » attend la décision du bureau).
 */
export function shouldMarkDelivered(
  request: Pick<MaterialRequestRow, 'id' | 'items' | 'status'>,
  movements: readonly StockMovementLike[],
): boolean {
  return request.status === 'validee' && requestProgress(request, movements).complete;
}

const REQUEST_RANK: Record<MaterialRequestRow['status'] & string, number> = {
  demandee: 0,
  validee: 1,
  livree: 2,
  refusee: 3,
  annulee: 4,
};

/** Demandes : en attente d'abord, puis validées, puis le reste ; les plus récentes en premier. */
export function sortRequests(requests: readonly MaterialRequestRow[]): MaterialRequestRow[] {
  return requests
    .filter((r) => !r.deletedAt)
    .sort(
      (a, b) =>
        REQUEST_RANK[a.status ?? 'demandee'] - REQUEST_RANK[b.status ?? 'demandee'] ||
        b.createdAt.localeCompare(a.createdAt),
    );
}

/** La demande est-elle encore ouverte (en attente de décision ou de livraison) ? */
export function isOpenRequest(request: Pick<MaterialRequestRow, 'status'>): boolean {
  const status = request.status ?? 'demandee';
  return status === 'demandee' || status === 'validee';
}
