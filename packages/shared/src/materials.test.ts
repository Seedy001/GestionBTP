import { describe, expect, it } from 'vitest';
import {
  computeStock,
  formatQuantity,
  materialRequestTransitionError,
  requestProgress,
  stockState,
} from './materials';
import { materialRequestCreateSchema, stockMovementCreateSchema } from './entities';

const CEMENT = '01900000-0000-7000-8000-0000000000c1';
const IRON = '01900000-0000-7000-8000-0000000000c2';
const PROJECT = '01900000-0000-7000-8000-0000000000a1';
const REQUEST = '01900000-0000-7000-8000-0000000000d1';

describe('stock d’un chantier', () => {
  it('reste = livré - utilisé + ajustements, lignes supprimées ignorées', () => {
    const stock = computeStock([
      { materialId: CEMENT, type: 'entree', quantity: 200 },
      { materialId: CEMENT, type: 'sortie', quantity: 35.5 },
      { materialId: CEMENT, type: 'ajustement', quantity: -2 },
      { materialId: CEMENT, type: 'entree', quantity: 50, deletedAt: '2026-12-16T10:00:00Z' },
      { materialId: IRON, type: 'entree', quantity: 0.1 },
      { materialId: IRON, type: 'entree', quantity: 0.2 },
    ]);
    expect(stock.get(CEMENT)).toEqual({
      materialId: CEMENT,
      received: 200,
      used: 35.5,
      adjusted: -2,
      remaining: 162.5,
    });
    expect(stock.get(IRON)!.remaining).toBe(0.3);
  });

  it('signale un stock bas (au seuil) ou négatif (à recompter)', () => {
    expect(stockState({ remaining: 20 }, { alertThreshold: 20 })).toBe('low');
    expect(stockState({ remaining: 21 }, { alertThreshold: 20 })).toBe('ok');
    expect(stockState({ remaining: 5 }, { alertThreshold: null })).toBe('ok');
    expect(stockState({ remaining: -1 }, undefined)).toBe('negative');
  });

  it('écrit les quantités à la française', () => {
    expect(formatQuantity(1250)).toBe('1 250');
    expect(formatQuantity(2.5)).toBe('2,5');
  });
});

describe('livraison d’une demande', () => {
  const request = {
    id: REQUEST,
    items: [
      { materialId: CEMENT, quantity: 100 },
      { materialId: IRON, quantity: 40 },
    ],
  };

  it('compte seulement les entrées rattachées à la demande', () => {
    const progress = requestProgress(request, [
      { materialId: CEMENT, type: 'entree', quantity: 60, materialRequestId: REQUEST },
      { materialId: CEMENT, type: 'entree', quantity: 500 },
      { materialId: CEMENT, type: 'sortie', quantity: 10, materialRequestId: REQUEST },
    ]);
    expect(progress.items.map((i) => [i.delivered, i.missing])).toEqual([
      [60, 40],
      [0, 40],
    ]);
    expect(progress).toMatchObject({ started: true, complete: false });
  });

  it('complète quand tout est arrivé, même livré en plus', () => {
    const progress = requestProgress(request, [
      { materialId: CEMENT, type: 'entree', quantity: 100, materialRequestId: REQUEST },
      { materialId: IRON, type: 'entree', quantity: 45, materialRequestId: REQUEST },
    ]);
    expect(progress.complete).toBe(true);
    expect(progress.items[1]!.missing).toBe(0);
  });
});

describe('qui fait quoi sur une demande', () => {
  const pending = { status: 'demandee' as const };
  const validated = { status: 'validee' as const };

  it('le bureau décide de tout', () => {
    expect(
      materialRequestTransitionError('manager', validated, { status: 'demandee' }, 'update'),
    ).toBeNull();
    expect(
      materialRequestTransitionError('owner', pending, { status: 'refusee' }, 'update'),
    ).toBeNull();
  });

  it('le chef de chantier demande, corrige, annule, puis dit livré', () => {
    const foreman = (
      before: { status: 'demandee' | 'validee' | 'refusee' } | null,
      change: Record<string, unknown>,
      op: 'create' | 'update' | 'delete' = 'update',
    ) => materialRequestTransitionError('foreman', before, change, op)?.code ?? null;

    expect(foreman(null, { status: 'demandee' }, 'create')).toBeNull();
    expect(foreman(null, { status: 'validee' }, 'create')).toBe('forbidden');
    expect(foreman(pending, { items: [] })).toBeNull();
    expect(foreman(pending, { status: 'annulee' })).toBeNull();
    expect(foreman(pending, { status: 'validee' })).toBe('forbidden');
    expect(foreman(pending, {}, 'delete')).toBeNull();
    expect(foreman(pending, { officeNote: 'ok' })).toBe('forbidden');
    expect(foreman(validated, { status: 'livree' })).toBeNull();
    expect(foreman(validated, { status: 'livree', note: 'reçu' })).toBe('locked');
    expect(foreman(validated, {}, 'delete')).toBe('locked');
    expect(foreman({ status: 'refusee' }, { status: 'demandee' })).toBe('locked');
  });
});

describe('schémas', () => {
  it('une demande porte au moins un matériau, sans doublon', () => {
    const base = { projectId: PROJECT };
    expect(materialRequestCreateSchema.safeParse({ ...base, items: [] }).success).toBe(false);
    expect(
      materialRequestCreateSchema.safeParse({
        ...base,
        items: [{ materialId: CEMENT, quantity: 3 }],
      }).success,
    ).toBe(true);
  });

  it('un mouvement n’accepte aucun prix', () => {
    const result = stockMovementCreateSchema.safeParse({
      projectId: PROJECT,
      materialId: CEMENT,
      type: 'entree',
      quantity: 10,
      date: '2026-12-16',
      unitPrice: 4500,
    });
    expect(result.success).toBe(false);
  });
});
