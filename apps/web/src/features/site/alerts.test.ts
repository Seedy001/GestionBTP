import type {
  LotRow,
  MaterialRequestRow,
  MaterialRow,
  ProgressEntryRow,
  PunchItemRow,
  StockMovementRow,
} from '@chantier/shared';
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

  it('lot suivi en quantités : le retard se lit sur la quantité faite', () => {
    const tracked = {
      ...lot('q', '2026-12-01', '2026-12-31'),
      unit: 'm2' as const,
      plannedQuantity: 200,
    };
    const alerts = siteAlerts({
      lots: [tracked],
      // 90 % saisi par erreur, mais 20 m² sur 200 faits : 10 %, en retard.
      entries: [{ ...entry('q', '2026-12-15', 90), quantity: 20 }],
      punchItems: [],
      today,
      threshold: 10,
    });
    expect(alerts.map((a) => `${a.kind}:${a.id}`)).toEqual(['lotLate:q']);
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

  it('signale le stock négatif, le stock bas et, pour le bureau, les demandes en attente', () => {
    const material = (id: string, alertThreshold: number | null): MaterialRow => ({
      ...meta,
      id,
      name: `Matériau ${id}`,
      unit: 'sac',
      alertThreshold,
    });
    const move = (
      id: string,
      materialId: string,
      type: StockMovementRow['type'],
      quantity: number,
    ): StockMovementRow => ({
      ...meta,
      id,
      projectId: 'p',
      materialId,
      type,
      quantity,
      date: '2026-12-10',
    });
    const request = (id: string, status: MaterialRequestRow['status']): MaterialRequestRow => ({
      ...meta,
      id,
      projectId: 'p',
      items: [{ materialId: 'ok', quantity: 10 }],
      status,
    });
    const stock = {
      materials: [material('neg', null), material('low', 20), material('ok', 5)],
      movements: [
        move('1', 'neg', 'sortie', 3),
        move('2', 'low', 'entree', 30),
        move('3', 'low', 'sortie', 15),
        move('4', 'ok', 'entree', 50),
      ],
      requests: [request('r1', 'demandee'), request('r2', 'validee')],
      office: true,
    };
    const input = { lots: [], entries: [], punchItems: [], today, threshold: 10 };
    expect(siteAlerts({ ...input, stock }).map((a) => `${a.kind}:${a.id}`)).toEqual([
      'stockNegative:neg',
      'requestPending:r1',
      'stockLow:low',
    ]);
    // Le chef de chantier ne décide pas : pas d'alerte sur les demandes en attente.
    expect(siteAlerts({ ...input, stock: { ...stock, office: false } }).map((a) => a.kind)).toEqual(
      ['stockNegative', 'stockLow'],
    );
  });
});
