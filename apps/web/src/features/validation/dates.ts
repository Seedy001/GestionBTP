/** Calculs sur des dates seules (AAAA-MM-JJ), sans fuseau : midi UTC évite tout décalage. */
function parse(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}

export function addDays(date: string, days: number): string {
  const value = parse(date);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Lundi de la semaine qui contient `date` (la semaine de chantier va du lundi au dimanche). */
export function mondayOf(date: string): string {
  const weekday = parse(date).getUTCDay(); // 0 = dimanche
  return addDays(date, weekday === 0 ? -6 : 1 - weekday);
}

export type Period = 'day' | 'week';

export function periodRange(period: Period, anchor: string): { from: string; to: string } {
  if (period === 'day') return { from: anchor, to: anchor };
  const from = mondayOf(anchor);
  return { from, to: addDays(from, 6) };
}
