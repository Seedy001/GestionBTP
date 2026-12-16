import type { LotRow, ProgressEntryRow, PunchItemRow } from '@chantier/shared';
import { describe, expect, it } from 'vitest';
import { siteAlerts } from './alerts';

const meta = {
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  deletedAt: null,
  createdBy: null,
  serverSeq: 1,
};
const lot = (id: string, plannedStart: string | null, plannedEnd: string | null): LotRow => ({
  ...meta,
  id,
  projectId: 'p',
  name: `Lot ${id}`,
  plannedStart,
  plannedEnd,
});
const entry = (lotId: string, date: string, percent: number): ProgressEntryRow => ({
  ...meta,
  id: `${lotId}-${date}`,
  projectId: 'p',
  lotId,
  date,
  percent,
});
const punch = (
  id: string,
  dueDate: string | null,
  status: PunchItemRow['status'],
): PunchItemRow => ({
  ...meta,
  id,
  projectId: 'p',
  description: `Réserve ${id}`,
  dueDate,
  status,
});

describe('siteAlerts', () => {
  const today = '2026-12-16';

  it('signale lots en retard, réserves en retard et échéances proches, les plus urgentes d’abord', () => {
    const alerts = siteAlerts({
      lots: [
        lot('a', '2026-12-01', '2026-12-31'), // attendu ~52 %, relevé 20 % : en retard
        lot('b', '2026-12-01', '2026-12-18'), // fin dans 2 jours, dans les temps
        lot('c', '2026-12-01', '2026-12-10'), // fini : rien
        lot('d', null, null), // sans dates : rien
      ],
      entries: [
        entry('a', '2026-12-15', 20),
        entry('b', '2026-12-15', 85),
        entry('c', '2026-12-09', 100),
      ],
      punchItems: [
        punch('1', '2026-12-10', 'ouverte'),
        punch('2', '2026-12-17', 'en_cours'),
        punch('3', '2026-12-01', 'levee'),
        punch('4', null, 'ouverte'),
        punch('5', '2026-12-30', 'ouverte'),
      ],
      today,
      threshold: 10,
    });
    expect(alerts.map((a) => `${a.kind}:${a.id}`)).toEqual([
      'punchOverdue:1',
      'lotLate:a',
      'punchDueSoon:2',
      'lotEndSoon:b',
    ]);
  });

  it('ignore ce qui est supprimé', () => {
    const alerts = siteAlerts({
      lots: [{ ...lot('a', '2026-12-01', '2026-12-05'), deletedAt: '2026-12-02T00:00:00.000Z' }],
      entries: [],
      punchItems: [
        { ...punch('1', '2026-12-01', 'ouverte'), deletedAt: '2026-12-02T00:00:00.000Z' },
      ],
      today,
      threshold: 10,
    });
    expect(alerts).toEqual([]);
  });
});
