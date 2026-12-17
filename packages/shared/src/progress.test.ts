import { describe, expect, it } from 'vitest';
import {
  clientLotState,
  clientTokenSchema,
  entryPercent,
  lastQuantity,
  lotCreateSchema,
  lotSchedule,
  percentFromQuantity,
  photoPatchSchema,
  progressEntryCreateSchema,
  progressPoints,
  projectPercent,
  tracksQuantity,
  validatedOnly,
} from './index';

const PROJECT = '0190a1b2-0000-7000-8000-000000000001';
const LOT = '0190a1b2-0000-7000-8000-000000000002';

describe('avancement en quantités (étape 7)', () => {
  it('tire le pourcentage de la quantité faite, plafonné à 100', () => {
    expect(percentFromQuantity(0, 450)).toBe(0);
    expect(percentFromQuantity(150, 450)).toBe(33.3);
    expect(percentFromQuantity(450, 450)).toBe(100);
    expect(percentFromQuantity(500, 450)).toBe(100);
    expect(percentFromQuantity(10, 0)).toBe(0);
  });

  it('la quantité fait foi quand le lot a une quantité prévue, sinon le % saisi', () => {
    const quantityLot = { plannedQuantity: 200 };
    expect(tracksQuantity(quantityLot)).toBe(true);
    expect(entryPercent(quantityLot, { percent: 90, quantity: 50 })).toBe(25);
    // Ancien relevé en % sur un lot passé en quantités : le % saisi reste.
    expect(entryPercent(quantityLot, { percent: 40, quantity: null })).toBe(40);
    expect(tracksQuantity({ plannedQuantity: null })).toBe(false);
    expect(entryPercent({ plannedQuantity: null }, { percent: 40, quantity: 120 })).toBe(40);
  });

  it('le planning et le retard se calculent sur le % tiré des quantités', () => {
    const lot = { plannedQuantity: 100, plannedStart: '2026-12-01', plannedEnd: '2026-12-10' };
    const entries = [{ date: '2026-12-05', percent: 90, quantity: 20 }];
    const schedule = lotSchedule(lot, progressPoints(lot, entries), '2026-12-05', 10);
    expect(schedule.percent).toBe(20);
    expect(schedule.state).toBe('late');
  });

  it('dernière quantité faite : relevé en quantité, ou déduite d’un ancien %', () => {
    const lot = { plannedQuantity: 300 };
    expect(lastQuantity(lot, [], '2026-12-05')).toBe(0);
    expect(
      lastQuantity(
        lot,
        [
          { date: '2026-12-01', percent: 10, quantity: null },
          { date: '2026-12-04', percent: 0, quantity: 120 },
          { date: '2026-12-09', percent: 0, quantity: 200 },
        ],
        '2026-12-05',
      ),
    ).toBe(120);
    expect(lastQuantity(lot, [{ date: '2026-12-01', percent: 10 }], '2026-12-05')).toBe(30);
    expect(lastQuantity({ plannedQuantity: null }, [], '2026-12-05')).toBeNull();
  });

  it('avancement du chantier pondéré par le poids des lots', () => {
    expect(projectPercent([])).toBe(0);
    expect(
      projectPercent([
        { weight: 1, percent: 100 },
        { weight: 3, percent: 0 },
      ]),
    ).toBe(25);
    expect(projectPercent([{ weight: 0, percent: 100 }, { percent: 50 }])).toBe(50);
  });

  it('seuls les relevés validés vont au client', () => {
    const entries = [
      { id: 'a', validatedAt: '2026-12-05T10:00:00.000Z' },
      { id: 'b', validatedAt: null },
      { id: 'c' },
    ];
    expect(validatedOnly(entries).map((e) => e.id)).toEqual(['a']);
    expect(clientLotState(0)).toBe('upcoming');
    expect(clientLotState(12.5)).toBe('in_progress');
    expect(clientLotState(100)).toBe('done');
  });
});

describe('schémas de l’étape 7', () => {
  it('lot : unité connue et quantité prévue positive à 3 décimales au plus', () => {
    const base = { projectId: PROJECT, name: 'Enduit façade' };
    expect(lotCreateSchema.safeParse({ ...base, unit: 'm2', plannedQuantity: 450.5 }).success).toBe(
      true,
    );
    expect(lotCreateSchema.safeParse({ ...base, unit: 'sac' }).success).toBe(false);
    expect(lotCreateSchema.safeParse({ ...base, plannedQuantity: 0 }).success).toBe(false);
    expect(lotCreateSchema.safeParse({ ...base, plannedQuantity: 1.2345 }).success).toBe(false);
  });

  it('relevé : quantité faite cumulée facultative, zéro permis', () => {
    const base = { projectId: PROJECT, lotId: LOT, date: '2026-12-05', percent: 0 };
    expect(progressEntryCreateSchema.safeParse({ ...base, quantity: 0 }).success).toBe(true);
    expect(progressEntryCreateSchema.safeParse({ ...base, quantity: -1 }).success).toBe(false);
    expect(progressEntryCreateSchema.safeParse({ ...base, validatedAt: 'x' }).success).toBe(false);
  });

  it('photo : le choix pour le client se fait par modification', () => {
    expect(photoPatchSchema.safeParse({ clientVisible: true }).success).toBe(true);
  });

  it('jeton de lien : 43 caractères base64url', () => {
    expect(clientTokenSchema.safeParse('a'.repeat(43)).success).toBe(true);
    expect(clientTokenSchema.safeParse('a'.repeat(42)).success).toBe(false);
    expect(clientTokenSchema.safeParse(`${'a'.repeat(42)}/`).success).toBe(false);
  });
});
