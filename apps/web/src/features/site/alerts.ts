import {
  type LotRow,
  type ProgressEntryRow,
  type PunchItemRow,
  isDueSoon,
  isPunchItemOverdue,
  lotSchedule,
} from '@chantier/shared';

export type SiteAlert =
  | { kind: 'lotLate'; id: string; name: string; daysLate: number; gap: number | null }
  | { kind: 'lotEndSoon'; id: string; name: string; date: string }
  | { kind: 'punchOverdue'; id: string; name: string; date: string }
  | { kind: 'punchDueSoon'; id: string; name: string; date: string };

const ORDER: Record<SiteAlert['kind'], number> = {
  punchOverdue: 0,
  lotLate: 1,
  punchDueSoon: 2,
  lotEndSoon: 3,
};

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
}): SiteAlert[] {
  const alerts: SiteAlert[] = [];
  for (const lot of input.lots) {
    if (lot.deletedAt) continue;
    const schedule = lotSchedule(
      lot,
      input.entries.filter((e) => e.lotId === lot.id),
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
  return alerts.sort(
    (a, b) =>
      ORDER[a.kind] - ORDER[b.kind] ||
      ('date' in a && 'date' in b ? a.date.localeCompare(b.date) : 0) ||
      a.name.localeCompare(b.name, 'fr'),
  );
}
