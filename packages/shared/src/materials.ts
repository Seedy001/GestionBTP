import type {
  MaterialRequestItem,
  MaterialRequestStatus,
  MaterialRow,
  StockMovementType,
} from './entities';
import type { Role } from './roles';
import type { RejectionCode } from './sync';

/**
 * Matériaux du chantier (étape 6) : règles partagées par le serveur et l'application.
 * Quantités seulement : aucun prix, aucun paiement fournisseur.
 */

/** Rôles du bureau, qui valident ou refusent les demandes de matériaux. */
export function canDecideMaterialRequest(role: Role): boolean {
  return role === 'owner' || role === 'manager';
}

/** Arrondi à trois décimales (précision des quantités en base). */
export function roundQuantity(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Quantité lisible : « 1 250 », « 2,5 ». */
export function formatQuantity(value: number): string {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 })
    .format(roundQuantity(value))
    .replace(/\u202f|\u00a0/g, ' ');
}

// ---------------------------------------------------------------------------
// Suivi d'une demande : qui peut faire quoi
// ---------------------------------------------------------------------------

export interface TransitionRefusal {
  code: RejectionCode;
  message: string;
}

/**
 * Vérifie une écriture sur une demande de matériaux. Renvoie le motif du refus, ou `null`.
 *
 * - Bureau (patron, conducteur de travaux) : tout est permis (il peut revenir sur une décision).
 * - Chef de chantier : il crée la demande (statut « demandée ») ; tant qu'elle n'est pas traitée,
 *   il la modifie, l'annule ou la supprime ; une fois validée, il peut seulement la dire livrée.
 *   Il n'écrit jamais la réponse du bureau.
 *
 * `before` vaut `null` pour une création ; `change` est vide pour une suppression.
 */
export function materialRequestTransitionError(
  role: Role,
  before: { status: MaterialRequestStatus } | null,
  change: { status?: MaterialRequestStatus; officeNote?: unknown } & Record<string, unknown>,
  op: 'create' | 'update' | 'delete',
): TransitionRefusal | null {
  if (canDecideMaterialRequest(role)) return null;

  if (change.officeNote !== undefined) {
    return { code: 'forbidden', message: 'réponse réservée au bureau' };
  }
  if (op === 'create' || !before) {
    return change.status === undefined || change.status === 'demandee'
      ? null
      : { code: 'forbidden', message: 'décision réservée au bureau' };
  }
  if (before.status === 'demandee') {
    if (op === 'delete') return null;
    const next = change.status;
    return next === undefined || next === 'demandee' || next === 'annulee'
      ? null
      : { code: 'forbidden', message: 'décision réservée au bureau' };
  }
  if (before.status === 'validee' && op === 'update') {
    const keys = Object.keys(change).filter((key) => change[key] !== undefined);
    return keys.length === 1 && change.status === 'livree'
      ? null
      : { code: 'locked', message: 'demande déjà validée' };
  }
  return { code: 'locked', message: 'demande déjà traitée' };
}

// ---------------------------------------------------------------------------
// Stock d'un chantier
// ---------------------------------------------------------------------------

export interface StockMovementLike {
  materialId: string;
  type: StockMovementType;
  quantity: number;
  deletedAt?: string | null;
  materialRequestId?: string | null;
}

export interface StockLevel {
  materialId: string;
  /** Total des livraisons reçues. */
  received: number;
  /** Total des sorties (utilisé sur le chantier). */
  used: number;
  /** Somme des ajustements après comptage (signée). */
  adjusted: number;
  /** Reste théorique sur le chantier. */
  remaining: number;
}

/** Stock par matériau, à partir des mouvements d'UN chantier (lignes supprimées ignorées). */
export function computeStock(movements: readonly StockMovementLike[]): Map<string, StockLevel> {
  const levels = new Map<string, StockLevel>();
  for (const movement of movements) {
    if (movement.deletedAt) continue;
    const level = levels.get(movement.materialId) ?? {
      materialId: movement.materialId,
      received: 0,
      used: 0,
      adjusted: 0,
      remaining: 0,
    };
    if (movement.type === 'entree') level.received += movement.quantity;
    else if (movement.type === 'sortie') level.used += movement.quantity;
    else level.adjusted += movement.quantity;
    levels.set(movement.materialId, level);
  }
  for (const level of levels.values()) {
    level.received = roundQuantity(level.received);
    level.used = roundQuantity(level.used);
    level.adjusted = roundQuantity(level.adjusted);
    level.remaining = roundQuantity(level.received - level.used + level.adjusted);
  }
  return levels;
}

export type StockState = 'ok' | 'low' | 'negative';

/**
 * État d'un stock :
 * - negative : plus de sorties que d'entrées (une livraison ou une sortie a été mal saisie,
 *   ou saisie hors ligne sur un autre téléphone) : à recompter ;
 * - low : au seuil d'alerte du matériau ou en dessous.
 */
export function stockState(
  level: Pick<StockLevel, 'remaining'>,
  material: Pick<MaterialRow, 'alertThreshold'> | undefined,
): StockState {
  if (level.remaining < 0) return 'negative';
  const threshold = material?.alertThreshold;
  if (threshold != null && level.remaining <= threshold) return 'low';
  return 'ok';
}

// ---------------------------------------------------------------------------
// Livraison d'une demande
// ---------------------------------------------------------------------------

export interface RequestItemProgress extends MaterialRequestItem {
  delivered: number;
  /** Quantité encore attendue (jamais négative). */
  missing: number;
}

export interface RequestProgress {
  items: RequestItemProgress[];
  /** Au moins une livraison reçue pour cette demande. */
  started: boolean;
  /** Toutes les quantités demandées sont arrivées. */
  complete: boolean;
}

/** Ce qui est arrivé pour une demande, à partir des livraisons qui y sont rattachées. */
export function requestProgress(
  request: { id: string; items: readonly MaterialRequestItem[] },
  movements: readonly StockMovementLike[],
): RequestProgress {
  const delivered = new Map<string, number>();
  for (const movement of movements) {
    if (movement.deletedAt || movement.type !== 'entree') continue;
    if (movement.materialRequestId !== request.id) continue;
    delivered.set(
      movement.materialId,
      (delivered.get(movement.materialId) ?? 0) + movement.quantity,
    );
  }
  const items = request.items.map((item) => {
    const got = roundQuantity(delivered.get(item.materialId) ?? 0);
    return { ...item, delivered: got, missing: Math.max(0, roundQuantity(item.quantity - got)) };
  });
  return {
    items,
    started: items.some((item) => item.delivered > 0),
    complete: items.length > 0 && items.every((item) => item.missing === 0),
  };
}
