import {
  type LotRow,
  type MaterialRequestRow,
  type MaterialRow,
  type StockMovementLike,
  type ProgressEntryRow,
  type PunchItemRow,
  isDueSoon,
  isPunchItemOverdue,
  lotSchedule,
  progressPoints,
} from '@chantier/shared';
import { stockLines } from '../stock/stockData';

export type SiteAlert =
  | { kind: 'lotLate'; id: string; name: string; daysLate: number; gap: number | null }
  | { kind: 'lotEndSoon'; id: string; name: string; date: string }
  | { kind: 'punchOverdue'; id: string; name: string; date: string }
  | { kind: 'punchDueSoon'; id: string; name: string; date: string }
  | { kind: 'stockNegative'; id: string; name: string }
  | { kind: 'stockLow'; id: string; name: string }
  | { kind: 'requestPending'; id: string; name: string; date: string; count: number };

const ORDER: Record<SiteAlert['kind'], number> = {
  punchOverdue: 0,
  lotLate: 1,
  stockNegative: 2,
  requestPending: 3,
  punchDueSoon: 4,
  stockLow: 5,
  lotEndSoon: 6,
};

/** Alertes du stock et des demandes de matériaux (étape 6). */
export interface StockAlertInput {
  materials: readonly MaterialRow[];
  movements: readonly StockMovementLike[];
  requests: readonly MaterialRequestRow[];
  /** Le bureau voit en plus les demandes qui attendent sa décision. */
  office: boolean;
}

/**
 * Ce qui mérite l'attention du chef de chantier aujourd'hui : lots en retard, réserves dont la
 * date limite est passée, échéances des 3 prochains jours. Les plus urgentes d'abord.
 */
export function siteAlerts(input: {
  lots: readonly LotRow[];
  entries: readonly ProgressEntryRow[];
  punchItems: readonly PunchItemRow[];
  today: string;
  threshold: number;
  stock?: StockAlertInput;
}): SiteAlert[] {
  const alerts: SiteAlert[] = [];
  for (const lot of input.lots) {
    if (lot.deletedAt) continue;
    // Étape 7 : un lot suivi en quantités avance selon la quantité faite.
    const schedule = lotSchedule(
      lot,
      progressPoints(
        lot,
        input.entries.filter((e) => e.lotId === lot.id),
      ),
      input.today,
      input.threshold,
    );
    if (schedule.state === 'late') {
      alerts.push({
        kind: 'lotLate',
        id: lot.id,
        name: lot.name,
        daysLate: schedule.daysLate,
        gap: schedule.gap,
      });
    } else if (
      schedule.state !== 'done' &&
      lot.plannedEnd &&
      isDueSoon(lot.plannedEnd, input.today)
    ) {
      alerts.push({ kind: 'lotEndSoon', id: lot.id, name: lot.name, date: lot.plannedEnd });
    }
  }
  for (const item of input.punchItems) {
    if (item.deletedAt || item.status === 'levee' || !item.dueDate) continue;
    if (isPunchItemOverdue(item, input.today)) {
      alerts.push({
        kind: 'punchOverdue',
        id: item.id,
        name: item.description,
        date: item.dueDate,
      });
    } else if (isDueSoon(item.dueDate, input.today)) {
      alerts.push({
        kind: 'punchDueSoon',
        id: item.id,
        name: item.description,
        date: item.dueDate,
      });
    }
  }
  if (input.stock) {
    // Stock négatif : à recompter ; sous le seuil d'alerte : à commander.
    for (const line of stockLines(input.stock.materials, input.stock.movements)) {
      if (line.state === 'negative') {
        alerts.push({ kind: 'stockNegative', id: line.material.id, name: line.material.name });
      } else if (line.state === 'low') {
        alerts.push({ kind: 'stockLow', id: line.material.id, name: line.material.name });
      }
    }
    if (input.stock.office) {
      for (const request of input.stock.requests) {
        if (request.deletedAt || (request.status ?? 'demandee') !== 'demandee') continue;
        alerts.push({
          kind: 'requestPending',
          id: request.id,
          name: '',
          date: request.createdAt.slice(0, 10),
          count: request.items.length,
        });
      }
    }
  }
  return alerts.sort(
    (a, b) =>
      ORDER[a.kind] - ORDER[b.kind] ||
      ('date' in a && 'date' in b ? a.date.localeCompare(b.date) : 0) ||
      a.name.localeCompare(b.name, 'fr'),
  );
}
