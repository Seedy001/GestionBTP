import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COMPANY_SETTINGS,
  DEFAULT_PAYROLL_RULES,
  type PayrollDayInput,
  type PayrollRules,
  addDaysIso,
  companySettingsSchema,
  computableHolidays,
  computeWorkerPay,
  easterSunday,
  isBelowSmig,
  mondayOf,
  payrollRulesSchema,
  smigDailyMinimum,
} from './index';

const WORKER = {
  workerId: '0190d2a4-0000-7000-8000-000000000001',
  name: 'Moussa Diop',
  trade: 'Maçon',
  payType: 'journalier' as const,
  dailyRate: 8000, // 1 000 FCFA de l'heure sur 8 h
};

const ctx = (rules: PayrollRules = DEFAULT_PAYROLL_RULES, holidays: string[] = []) => ({
  rules,
  hoursPerDay: 8,
  holidays: new Set(holidays),
});

/** Jours consécutifs à partir du lundi 7 décembre 2026. */
function week(
  statuses: PayrollDayInput['status'][],
  extra: Partial<Record<number, Partial<PayrollDayInput>>> = {},
): PayrollDayInput[] {
  return statuses.map((status, i) => ({
    date: addDaysIso('2026-12-07', i),
    status,
    overtimeHours: 0,
    nightHours: 0,
    ...extra[i],
  }));
}

describe('grille de paie', () => {
  it('valeurs par défaut valides et rangées dans les paramètres', () => {
    expect(payrollRulesSchema.parse(DEFAULT_PAYROLL_RULES)).toEqual(DEFAULT_PAYROLL_RULES);
    expect(companySettingsSchema.parse(DEFAULT_COMPANY_SETTINGS).payroll.weeklyThresholdHours).toBe(
      40,
    );
  });

  it('refuse des tranches non croissantes ou une dernière tranche bornée', () => {
    const bad = (bands: PayrollRules['bands']) =>
      payrollRulesSchema.safeParse({ ...DEFAULT_PAYROLL_RULES, bands }).success;
    expect(bad([{ upToHour: 48, rate: 15 }])).toBe(false);
    expect(
      bad([
        { upToHour: 38, rate: 15 },
        { upToHour: null, rate: 40 },
      ]),
    ).toBe(false);
    expect(bad([{ upToHour: null, rate: 25 }])).toBe(true);
  });
});

describe('jours fériés calculables', () => {
  it('Pâques et fêtes liées', () => {
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect(easterSunday(2027)).toBe('2027-03-28');
    const dates = computableHolidays(2027).map((h) => h.date);
    expect(dates).toContain('2027-03-29'); // lundi de Pâques
    expect(dates).toContain('2027-05-06'); // Ascension
    expect(dates).toContain('2027-05-17'); // lundi de Pentecôte
    expect(dates).toContain('2027-04-04'); // Indépendance
    expect(dates).toHaveLength(9);
  });

  it('lundi de la semaine', () => {
    expect(mondayOf('2026-12-13')).toBe('2026-12-07'); // dimanche
    expect(mondayOf('2026-12-07')).toBe('2026-12-07');
    expect(mondayOf('2026-12-10')).toBe('2026-12-07');
  });
});

describe('calcul de la paie', () => {
  it('5 jours de 8 h : 40 h au taux de base, sans majoration', () => {
    const line = computeWorkerPay(
      { ...WORKER, days: week(['present', 'present', 'present', 'present', 'present']) },
      ctx(),
    );
    expect(line.daysWorked).toBe(5);
    expect(line.hours.total).toBe(40);
    expect(line.premiums).toBe(0);
    expect(line.gross).toBe(40_000);
    expect(line.belowSmig).toBe(false);
  });

  it('6 jours de 8 h : heures 41 à 48 majorées de 15 %', () => {
    const line = computeWorkerPay({ ...WORKER, days: week(Array(6).fill('present')) }, ctx());
    expect(line.hours.bands).toEqual([8, 0]);
    expect(line.premiums).toBe(1_200); // 8 h × 1 000 × 15 %
    expect(line.gross).toBe(49_200);
  });

  it('au-delà de la 48e heure : 40 %', () => {
    const line = computeWorkerPay(
      { ...WORKER, days: week(Array(6).fill('present'), { 5: { overtimeHours: 4 } }) },
      ctx(),
    );
    expect(line.hours.total).toBe(52);
    expect(line.hours.bands).toEqual([8, 4]);
    expect(line.premiums).toBe(1_200 + 1_600);
  });

  it('heures en plus sous le seuil de la semaine : payées sans majoration', () => {
    const line = computeWorkerPay(
      {
        ...WORKER,
        days: week(['present', 'absent', 'present'], { 0: { overtimeHours: 3, nightHours: 2 } }),
      },
      ctx(),
    );
    expect(line.hours.total).toBe(19);
    expect(line.overtimeHours).toBe(3);
    expect(line.premiums).toBe(0);
    expect(line.gross).toBe(19_000);
  });

  it('heures de nuit au-delà du seuil : 60 %, le reste dans les tranches', () => {
    const line = computeWorkerPay(
      {
        ...WORKER,
        days: week(Array(5).fill('present'), { 4: { overtimeHours: 3, nightHours: 2 } }),
      },
      ctx(),
    );
    expect(line.hours.night).toBe(2);
    expect(line.hours.bands).toEqual([1, 0]);
    expect(line.premiums).toBe(1_200 + 150);
  });

  it('dimanche et jour férié : toutes les heures majorées, hors seuil de la semaine', () => {
    const days = week(Array(7).fill('present'), { 6: { overtimeHours: 2, nightHours: 2 } });
    const line = computeWorkerPay({ ...WORKER, days }, ctx(DEFAULT_PAYROLL_RULES, ['2026-12-09']));
    // Mercredi 9 férié (8 h à 100 %), dimanche 13 : 8 h de jour à 60 % + 2 h de nuit à 100 %.
    expect(line.hours.holiday).toBe(8);
    expect(line.hours.sunday).toBe(8);
    expect(line.hours.sundayNight).toBe(2);
    // Lundi à samedi hors férié : 5 × 8 = 40 h, pas d'heures sup.
    expect(line.hours.bands).toEqual([0, 0]);
    expect(line.premiums).toBe(8_000 + 4_800 + 2_000);
    expect(line.gross).toBe(58_000 + 14_800);
  });

  it('demi-journée, et retard payé en entier avec sa durée notée', () => {
    const days = week(['demi_journee', 'retard', 'retard', 'present'], {
      1: { lateMinutes: 20 },
      2: { lateMinutes: null },
    });
    const line = computeWorkerPay({ ...WORKER, days }, ctx());
    // Le retard ne retire rien : 4 + 8 + 8 + 8 heures.
    expect(line.hours.total).toBe(28);
    expect(line.daysWorked).toBe(3.5);
    expect(line.lateDays).toBe(2);
    expect(line.lateMinutes).toBe(20);
  });

  it('une ancienne grille avec une retenue pour retard reste lisible, sans retenue', () => {
    const old = { ...DEFAULT_PAYROLL_RULES, lateDeductionHours: 1 };
    expect(payrollRulesSchema.parse(old)).toEqual(DEFAULT_PAYROLL_RULES);
  });

  it('les semaines sont comptées séparément', () => {
    const days = [
      ...week(Array(6).fill('present')),
      ...week(Array(6).fill('present')).map((d) => ({ ...d, date: addDaysIso(d.date, 7) })),
    ];
    expect(computeWorkerPay({ ...WORKER, days }, ctx()).hours.bands).toEqual([16, 0]);
  });

  it('tâcheron : non calculé', () => {
    const line = computeWorkerPay(
      { ...WORKER, payType: 'tacheron', days: week(['present']) },
      ctx(),
    );
    expect(line.excluded).toBe('tacheron');
    expect(line.gross).toBe(0);
  });
});

describe('SMIG', () => {
  it('alerte sous le SMIG horaire', () => {
    expect(isBelowSmig(2_900, 8, DEFAULT_PAYROLL_RULES)).toBe(true); // 362,5 FCFA/h
    expect(isBelowSmig(3_000, 8, DEFAULT_PAYROLL_RULES)).toBe(false);
    expect(isBelowSmig(0, 8, DEFAULT_PAYROLL_RULES)).toBe(false);
    expect(smigDailyMinimum(8, DEFAULT_PAYROLL_RULES)).toBe(2_968);
  });
});
