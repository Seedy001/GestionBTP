/**
 * Planning simple par lot (étape 5) et échéances du chantier.
 *
 * Chaque lot a des dates prévues (posées par le bureau) ; son avancement réel vient des relevés
 * du chef de chantier (pourcentage CUMULÉ à une date). L'écart compare cet avancement à celui
 * qu'on attendrait si le lot avançait régulièrement entre ses deux dates prévues.
 * Toutes les dates sont des jours « AAAA-MM-JJ » (heure de Dakar).
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function dayNumber(isoDay: string): number {
  return Math.round(Date.parse(`${isoDay}T00:00:00.000Z`) / DAY_MS);
}

/** Nombre de jours de `from` à `to` (négatif si `to` est avant). */
export function daysFrom(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

/** Ajoute des jours à une date « AAAA-MM-JJ ». */
export function addDays(isoDay: string, days: number): string {
  return new Date((dayNumber(isoDay) + days) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Avancement attendu un jour donné, en %, si le lot avance régulièrement du premier au dernier
 * jour prévu (les deux compris). `null` sans dates prévues complètes.
 */
export function expectedPercent(
  plannedStart: string | null | undefined,
  plannedEnd: string | null | undefined,
  today: string,
): number | null {
  if (!plannedStart || !plannedEnd) return null;
  const total = daysFrom(plannedStart, plannedEnd) + 1;
  if (total <= 0) return null;
  const elapsed = daysFrom(plannedStart, today) + 1;
  if (elapsed <= 0) return 0;
  if (elapsed >= total) return 100;
  return Math.round((elapsed / total) * 1000) / 10;
}

export interface ProgressPoint {
  date: string;
  percent: number;
  deletedAt?: string | null;
}

export interface LotProgress {
  /** Dernier avancement relevé jusqu'à `today` (0 sans relevé). */
  percent: number;
  /** Date du dernier relevé, ou `null`. */
  lastDate: string | null;
  /** Premier jour où le lot a avancé (début réel). */
  actualStart: string | null;
  /** Premier jour où le lot a atteint 100 % (fin réelle). */
  actualEnd: string | null;
}

/** Avancement réel d'un lot à partir de ses relevés (les relevés supprimés sont ignorés). */
export function lotProgress(entries: readonly ProgressPoint[], today: string): LotProgress {
  const kept = entries
    .filter((e) => !e.deletedAt && e.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date));
  const last = kept[kept.length - 1];
  return {
    percent: last?.percent ?? 0,
    lastDate: last?.date ?? null,
    actualStart: kept.find((e) => e.percent > 0)?.date ?? null,
    actualEnd: kept.find((e) => e.percent >= 100)?.date ?? null,
  };
}

export type ScheduleState =
  /** Pas de dates prévues complètes. */
  | 'unplanned'
  /** Pas encore commencé, et ce n'est pas encore le jour prévu. */
  | 'upcoming'
  /** Fini (100 %). */
  | 'done'
  /** Avancement en retard d'au moins le seuil, ou date de fin dépassée. */
  | 'late'
  /** Dans les temps (à moins du seuil de l'avancement attendu, ou en avance). */
  | 'on_track';

export interface LotSchedule extends LotProgress {
  expected: number | null;
  /** Avancement réel moins avancement attendu, en points (négatif = retard). */
  gap: number | null;
  state: ScheduleState;
  /** Jours de retard sur la date de fin prévue (0 si dans les temps). */
  daysLate: number;
}

/**
 * Situation d'un lot par rapport à son planning.
 * `threshold` : écart, en points, à partir duquel le lot est signalé en retard (réglage de
 * l'entreprise « seuil d'alerte budget / avancement », 10 points par défaut).
 */
export function lotSchedule(
  lot: { plannedStart?: string | null; plannedEnd?: string | null },
  entries: readonly ProgressPoint[],
  today: string,
  threshold: number,
): LotSchedule {
  const progress = lotProgress(entries, today);
  const expected = expectedPercent(lot.plannedStart, lot.plannedEnd, today);
  const gap = expected === null ? null : Math.round((progress.percent - expected) * 10) / 10;
  const end = lot.plannedEnd ?? null;
  const daysLate = end && progress.percent < 100 ? Math.max(0, daysFrom(end, today)) : 0;

  let state: ScheduleState;
  if (progress.percent >= 100) state = 'done';
  else if (expected === null) state = 'unplanned';
  else if (daysLate > 0 || (gap !== null && gap <= -Math.max(threshold, 0.1))) state = 'late';
  else if (progress.percent === 0 && expected === 0) state = 'upcoming';
  else state = 'on_track';

  return { ...progress, expected, gap, state, daysLate };
}

/** Une réserve non levée dont la date limite est passée. */
export function isPunchItemOverdue(
  item: { status?: string | null; dueDate?: string | null; deletedAt?: string | null },
  today: string,
): boolean {
  return !item.deletedAt && item.status !== 'levee' && !!item.dueDate && item.dueDate < today;
}

/** Une échéance (réserve, fin de lot) dans les `days` prochains jours, aujourd'hui compris. */
export function isDueSoon(dueDate: string | null | undefined, today: string, days = 3): boolean {
  if (!dueDate) return false;
  const left = daysFrom(today, dueDate);
  return left >= 0 && left <= days;
}
