import type { MaterialRequestRow, MaterialRow, StockMovementRow } from '@chantier/shared';
import { describe, expect, it } from 'vitest';
import {
  countAdjustment,
  linkableRequests,
  parseQuantity,
  shouldMarkDelivered,
  sortRequests,
  stockLines,
} from './stockData';

const meta = {
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  deletedAt: null,
  createdBy: null,
  serverSeq: 1,
};
const material = (id: string, name: string, alertThreshold: number | null = null): MaterialRow => ({
  ...meta,
  id,
  name,
  unit: 'sac',
  alertThreshold,
});
const move = (
  id: string,
  materialId: string,
  type: StockMovementRow['type'],
  quantity: number,
  materialRequestId: string | null = null,
): StockMovementRow => ({
  ...meta,
  id,
  projectId: 'p',
  materialId,
  type,
  quantity,
  materialRequestId,
  date: '2026-12-10',
});
const request = (
  id: string,
  status: MaterialRequestRow['status'],
  items: { materialId: string; quantity: number }[],
  createdAt = meta.createdAt,
): MaterialRequestRow => ({ ...meta, createdAt, id, projectId: 'p', items, status });

describe('écrans Stock', () => {
  it('lit les quantités saisies sur le téléphone', () => {
    expect(parseQuantity('12')).toBe(12);
    expect(parseQuantity('2,5')).toBe(2.5);
    expect(parseQuantity('1 250')).toBe(1250);
    expect(parseQuantity('')).toBeNaN();
    expect(parseQuantity('-3')).toBeNaN();
    expect(parseQuantity('1,2345')).toBeNaN();
    expect(parseQuantity('douze')).toBeNaN();
  });

  it('calcule l’écart d’un comptage', () => {
    expect(countAdjustment(40, 45)).toBe(-5);
    expect(countAdjustment(12.5, 10)).toBe(2.5);
    expect(countAdjustment(10, 10)).toBeNull();
    expect(countAdjustment(-1, 10)).toBeNull();
  });

  it('met les stocks à problème en premier', () => {
    const lines = stockLines(
      [material('a', 'Ciment'), material('b', 'Fer de 10', 10), material('c', 'Sable')],
      [
        move('1', 'a', 'entree', 100),
        move('2', 'b', 'entree', 8),
        move('3', 'c', 'sortie', 1),
        move('4', 'x', 'entree', 5), // matériau pas encore synchronisé : ignoré
      ],
    );
    expect(lines.map((l) => `${l.material.name}:${l.state}`)).toEqual([
      'Sable:negative',
      'Fer de 10:low',
      'Ciment:ok',
    ]);
  });

  it('propose les demandes ouvertes qui attendent encore ce matériau', () => {
    const requests = [
      request('r1', 'validee', [{ materialId: 'a', quantity: 10 }], '2026-12-02T00:00:00.000Z'),
      request('r2', 'demandee', [{ materialId: 'a', quantity: 5 }], '2026-12-01T00:00:00.000Z'),
      request('r3', 'livree', [{ materialId: 'a', quantity: 5 }]),
      request('r4', 'validee', [{ materialId: 'b', quantity: 5 }]),
      request('r5', 'validee', [{ materialId: 'a', quantity: 5 }]),
    ];
    const movements = [move('1', 'a', 'entree', 5, 'r5')];
    expect(linkableRequests(requests, movements, 'a').map((r) => r.id)).toEqual(['r2', 'r1']);
  });

  it('passe la demande à livrée quand tout est arrivé', () => {
    const r = request('r', 'validee', [
      { materialId: 'a', quantity: 10 },
      { materialId: 'b', quantity: 2 },
    ]);
    expect(shouldMarkDelivered(r, [move('1', 'a', 'entree', 10, 'r')])).toBe(false);
    expect(
      shouldMarkDelivered(r, [move('1', 'a', 'entree', 10, 'r'), move('2', 'b', 'entree', 2, 'r')]),
    ).toBe(true);
    // Encore « demandée » : le bureau n'a pas validé, la demande reste ouverte.
    expect(
      shouldMarkDelivered({ ...r, status: 'demandee' }, [
        move('1', 'a', 'entree', 10, 'r'),
        move('2', 'b', 'entree', 2, 'r'),
      ]),
    ).toBe(false);
  });

  it('range les demandes : en attente, validées, puis les autres', () => {
    const sorted = sortRequests([
      request('livree', 'livree', []),
      request('validee', 'validee', []),
      request('ancienne', 'demandee', [], '2026-12-01T00:00:00.000Z'),
      request('recente', 'demandee', [], '2026-12-05T00:00:00.000Z'),
      { ...request('supprimee', 'demandee', []), deletedAt: '2026-12-06T00:00:00.000Z' },
    ]);
    expect(sorted.map((r) => r.id)).toEqual(['recente', 'ancienne', 'validee', 'livree']);
  });
});
