import {
  type LotRow,
  type LotUnit,
  type ProgressEntryRow,
  entryPercent,
  formatQuantity,
  tracksQuantity,
} from '@chantier/shared';

/** Où en est un relevé d'avancement côté bureau (étape 7). */
export type ReadingState = 'validated' | 'review' | 'pending';

export function readingState(
  entry: Pick<ProgressEntryRow, 'needsReview' | 'validatedAt'>,
): ReadingState {
  if (entry.validatedAt) return 'validated';
  return entry.needsReview ? 'review' : 'pending';
}

/** Symboles des unités, comme sur le PDF. */
export const UNIT_SYMBOLS: Record<LotUnit, string> = {
  m2: 'm²',
  m3: 'm³',
  ml: 'm',
  unite: 'u',
  kg: 'kg',
  tonne: 't',
};

/** Valeur d'un relevé, lisible : « 120 m² (60 %) », ou « 40 % » pour un lot suivi en %. */
export function readingText(
  lot: Pick<LotRow, 'unit' | 'plannedQuantity'>,
  entry: Pick<ProgressEntryRow, 'percent' | 'quantity'>,
): string {
  const percent = `${formatQuantity(entryPercent(lot, entry))} %`;
  if (tracksQuantity(lot) && typeof entry.quantity === 'number') {
    const unit = lot.unit ? ` ${UNIT_SYMBOLS[lot.unit]}` : '';
    return `${formatQuantity(entry.quantity)}${unit} (${percent})`;
  }
  return percent;
}

export interface PendingReading {
  entry: ProgressEntryRow;
  lot: LotRow;
  state: Exclude<ReadingState, 'validated'>;
}

/**
 * Relevés pas encore validés par le bureau, les plus récents d'abord ; ceux « à vérifier »
 * (deux saisies différentes du même jour) en tête, car ils bloquent la validation.
 */
export function pendingReadings(
  lots: readonly LotRow[],
  entries: readonly ProgressEntryRow[],
): PendingReading[] {
  const byId = new Map(lots.filter((l) => !l.deletedAt).map((l) => [l.id, l]));
  const pending: PendingReading[] = [];
  for (const entry of entries) {
    if (entry.deletedAt || entry.validatedAt) continue;
    const lot = byId.get(entry.lotId);
    if (!lot) continue;
    pending.push({ entry, lot, state: entry.needsReview ? 'review' : 'pending' });
  }
  return pending.sort(
    (a, b) =>
      Number(b.state === 'review') - Number(a.state === 'review') ||
      b.entry.date.localeCompare(a.entry.date) ||
      a.lot.name.localeCompare(b.lot.name, 'fr'),
  );
}
