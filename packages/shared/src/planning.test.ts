import { describe, expect, it } from 'vitest';
import {
  addDays,
  dailyReportCreateSchema,
  expectedPercent,
  isDueSoon,
  isPunchItemOverdue,
  lotProgress,
  lotSchedule,
  photoCreateSchema,
  progressEntryCreateSchema,
  punchItemPatchSchema,
} from './index';

const PROJECT = '0190a1b2-0000-7000-8000-000000000001';
const LOT = '0190a1b2-0000-7000-8000-000000000002';

describe('expectedPercent', () => {
  it('avance régulièrement du premier au dernier jour prévu, les deux compris', () => {
    // 10 jours : du 1er au 10.
    expect(expectedPercent('2026-12-01', '2026-12-10', '2026-11-30')).toBe(0);
    expect(expectedPercent('2026-12-01', '2026-12-10', '2026-12-01')).toBe(10);
    expect(expectedPercent('2026-12-01', '2026-12-10', '2026-12-05')).toBe(50);
    expect(expectedPercent('2026-12-01', '2026-12-10', '2026-12-10')).toBe(100);
    expect(expectedPercent('2026-12-01', '2026-12-10', '2027-01-15')).toBe(100);
  });

  it('ne dit rien sans dates prévues complètes ou cohérentes', () => {
    expect(expectedPercent(null, '2026-12-10', '2026-12-05')).toBeNull();
    expect(expectedPercent('2026-12-01', undefined, '2026-12-05')).toBeNull();
    expect(expectedPercent('2026-12-10', '2026-12-01', '2026-12-05')).toBeNull();
  });
});

describe('lotProgress', () => {
  it('prend le dernier relevé jusqu’à aujourd’hui, et date début et fin réels', () => {
    const entries = [
      { date: '2026-12-03', percent: 20 },
      { date: '2026-12-01', percent: 0 },
      { date: '2026-12-08', percent: 100 },
      { date: '2026-12-05', percent: 60 },
      { date: '2026-12-06', percent: 80, deletedAt: '2026-12-06T10:00:00.000Z' },
    ];
    expect(lotProgress(entries, '2026-12-06')).toEqual({
      percent: 60,
      lastDate: '2026-12-05',
      actualStart: '2026-12-03',
      actualEnd: null,
    });
    expect(lotProgress(entries, '2026-12-09').actualEnd).toBe('2026-12-08');
    expect(lotProgress([], '2026-12-09')).toEqual({
      percent: 0,
      lastDate: null,
      actualStart: null,
      actualEnd: null,
    });
  });
});

describe('lotSchedule', () => {
  const lot = { plannedStart: '2026-12-01', plannedEnd: '2026-12-10' };

  it('signale un retard au-delà du seuil, ou une fin prévue dépassée', () => {
    const late = lotSchedule(lot, [{ date: '2026-12-05', percent: 30 }], '2026-12-05', 10);
    expect(late).toMatchObject({ expected: 50, gap: -20, state: 'late', daysLate: 0 });

    const close = lotSchedule(lot, [{ date: '2026-12-05', percent: 45 }], '2026-12-05', 10);
    expect(close.state).toBe('on_track');

    const overdue = lotSchedule(lot, [{ date: '2026-12-09', percent: 95 }], '2026-12-12', 10);
    expect(overdue).toMatchObject({ state: 'late', daysLate: 2 });
  });

  it('distingue lot à venir, fini et sans planning', () => {
    expect(lotSchedule(lot, [], '2026-11-20', 10).state).toBe('upcoming');
    expect(
      lotSchedule(lot, [{ date: '2026-12-09', percent: 100 }], '2026-12-20', 10),
    ).toMatchObject({ state: 'done', daysLate: 0 });
    expect(lotSchedule({}, [{ date: '2026-12-09', percent: 40 }], '2026-12-20', 10)).toMatchObject({
      state: 'unplanned',
      gap: null,
    });
  });
});

describe('échéances', () => {
  it('repère les réserves en retard et les échéances proches', () => {
    expect(isPunchItemOverdue({ status: 'ouverte', dueDate: '2026-12-01' }, '2026-12-02')).toBe(
      true,
    );
    expect(isPunchItemOverdue({ status: 'levee', dueDate: '2026-12-01' }, '2026-12-02')).toBe(
      false,
    );
    expect(isPunchItemOverdue({ status: 'ouverte', dueDate: '2026-12-02' }, '2026-12-02')).toBe(
      false,
    );
    expect(isDueSoon('2026-12-05', '2026-12-02')).toBe(true);
    expect(isDueSoon('2026-12-06', '2026-12-02')).toBe(false);
    expect(isDueSoon('2026-12-01', '2026-12-02')).toBe(false);
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
  });
});

describe('schémas de l’étape 5', () => {
  it('valide un journal, une photo, une réserve et un relevé', () => {
    expect(
      dailyReportCreateSchema.safeParse({
        projectId: PROJECT,
        date: '2026-12-16',
        weather: 'pluie',
        headcount: 12,
        workDone: 'Coulage dalle R+1',
      }).success,
    ).toBe(true);
    expect(
      photoCreateSchema.safeParse({ projectId: PROJECT, takenAt: '2026-12-16T09:30:00.000Z' })
        .success,
    ).toBe(true);
    expect(punchItemPatchSchema.safeParse({ status: 'levee' }).success).toBe(true);
    expect(punchItemPatchSchema.safeParse({ projectId: PROJECT }).success).toBe(false);
    expect(
      progressEntryCreateSchema.safeParse({
        projectId: PROJECT,
        lotId: LOT,
        date: '2026-12-16',
        percent: 140,
      }).success,
    ).toBe(false);
  });
});
