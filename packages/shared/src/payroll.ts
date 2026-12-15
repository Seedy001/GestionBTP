import { z } from 'zod';
import { type AttendanceStatus, PAY_TYPES } from './entities';

/**
 * Paie de chantier : grille des majorations et calcul à la semaine.
 *
 * ⚠️ Taux par défaut À VALIDER (docs/ASSUMPTIONS.md, n° 4 et 30 à 36). Sources consultées :
 * Code du travail (loi 97-17, art. L.135 : 40 h par semaine), décret n° 70-184 du 20 février
 * 1970 et convention collective nationale interprofessionnelle (art. 49 et 26). Tout est
 * modifiable par l'entreprise ; une paie clôturée garde les taux de sa clôture.
 */

/** Tranche d'heures supplémentaires de jour, comptées dans la semaine. */
export const overtimeBandSchema = z.object({
  /** Dernière heure de la semaine couverte par la tranche (48 = jusqu'à la 48e). `null` = sans limite. */
  upToHour: z.number().int().min(1).max(168).nullable(),
  /** Majoration en % du taux horaire (15 = +15 %). */
  rate: z.number().min(0).max(500),
});
export type OvertimeBand = z.infer<typeof overtimeBandSchema>;

export const payrollRulesSchema = z
  .object({
    /** Durée légale de la semaine : au-delà, les heures de semaine sont des heures supplémentaires. */
    weeklyThresholdHours: z.number().min(1).max(84),
    /** Tranches successives des heures supplémentaires de jour ; la dernière est sans limite. */
    bands: z.array(overtimeBandSchema).min(1).max(5),
    /** Heures supplémentaires de nuit, en semaine. */
    nightRate: z.number().min(0).max(500),
    /** Heures faites le dimanche (repos hebdomadaire), de jour. */
    sundayRate: z.number().min(0).max(500),
    /** Heures faites le dimanche, de nuit. */
    sundayNightRate: z.number().min(0).max(500),
    /** Heures faites un jour férié, de jour. */
    holidayRate: z.number().min(0).max(500),
    /** Heures faites un jour férié, de nuit. */
    holidayNightRate: z.number().min(0).max(500),
    /** SMIG horaire (FCFA) : un taux horaire plus bas déclenche une alerte. */
    smigHourly: z.number().min(0).max(100_000),
  })
  .superRefine((rules, ctx) => {
    let previous = rules.weeklyThresholdHours;
    rules.bands.forEach((band, index) => {
      const last = index === rules.bands.length - 1;
      if (last !== (band.upToHour === null)) {
        ctx.addIssue({ code: 'custom', message: 'last_band_unbounded', path: ['bands', index] });
      } else if (band.upToHour !== null && band.upToHour <= previous) {
        ctx.addIssue({ code: 'custom', message: 'bands_not_increasing', path: ['bands', index] });
      }
      if (band.upToHour !== null) previous = band.upToHour;
    });
  });
export type PayrollRules = z.infer<typeof payrollRulesSchema>;

export const DEFAULT_PAYROLL_RULES: PayrollRules = {
  weeklyThresholdHours: 40,
  bands: [
    { upToHour: 48, rate: 15 },
    { upToHour: null, rate: 40 },
  ],
  nightRate: 60,
  sundayRate: 60,
  sundayNightRate: 100,
  holidayRate: 100,
  holidayNightRate: 100,
  smigHourly: 371,
};

// ---------------------------------------------------------------------------
// Jours fériés
// ---------------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** Dimanche de Pâques (calendrier grégorien, méthode de Meeus / Jones / Butcher). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${pad(month)}-${pad(day)}`;
}

export function addDaysIso(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return iso(d);
}

export interface Holiday {
  date: string;
  name: string;
}

/**
 * Fêtes légales à date fixe ou calculable (loi n° 74-52 et textes suivants).
 * Les fêtes musulmanes (Tamkharit, Magal de Touba, Maouloud, Korité, Tabaski) suivent la lune
 * et leur date est annoncée chaque année : l'entreprise les ajoute elle-même.
 */
export function computableHolidays(year: number): Holiday[] {
  const easter = easterSunday(year);
  return [
    { date: `${year}-01-01`, name: "Jour de l'An" },
    { date: `${year}-04-04`, name: "Fête de l'Indépendance" },
    { date: `${year}-05-01`, name: 'Fête du Travail' },
    { date: `${year}-08-15`, name: 'Assomption' },
    { date: `${year}-11-01`, name: 'Toussaint' },
    { date: `${year}-12-25`, name: 'Noël' },
    { date: addDaysIso(easter, 1), name: 'Lundi de Pâques' },
    { date: addDaysIso(easter, 39), name: 'Ascension' },
    { date: addDaysIso(easter, 50), name: 'Lundi de Pentecôte' },
  ].sort((x, y) => x.date.localeCompare(y.date));
}

// ---------------------------------------------------------------------------
// Calcul
// ---------------------------------------------------------------------------

/** Lundi de la semaine d'une date (semaine du lundi au dimanche). */
export function mondayOf(date: string): string {
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay(); // 0 = dimanche
  return addDaysIso(date, day === 0 ? -6 : 1 - day);
}

export interface PayrollDayInput {
  date: string;
  status: AttendanceStatus;
  overtimeHours: number;
  /** Part des heures supplémentaires faite de nuit. */
  nightHours: number;
  /** Minutes de retard notées au pointage (information pour le comptable, sans effet sur le montant). */
  lateMinutes?: number | null;
}

export interface PayrollWorkerInput {
  workerId: string;
  name: string;
  trade: string | null;
  payType: (typeof PAY_TYPES)[number];
  dailyRate: number;
  days: readonly PayrollDayInput[];
}

export interface PayrollContext {
  rules: PayrollRules;
  hoursPerDay: number;
  /** Dates « AAAA-MM-JJ » des jours fériés. */
  holidays: ReadonlySet<string>;
}

/** Heures par catégorie de majoration. */
export const payrollHoursSchema = z.object({
  /** Toutes les heures payées (au taux de base, avant majorations). */
  total: z.number(),
  /** Heures supplémentaires de jour, par tranche (même ordre que la grille). */
  bands: z.array(z.number()),
  night: z.number(),
  sunday: z.number(),
  sundayNight: z.number(),
  holiday: z.number(),
  holidayNight: z.number(),
});
export type PayrollHours = z.infer<typeof payrollHoursSchema>;

export const payrollLineSchema = z.object({
  workerId: z.uuid(),
  name: z.string(),
  trade: z.string().nullable(),
  payType: z.enum(PAY_TYPES),
  /** Jours travaillés (une demi-journée compte 0,5). */
  daysWorked: z.number(),
  /** Heures supplémentaires déclarées au pointage. */
  overtimeHours: z.number(),
  nightHours: z.number(),
  /** Jours marqués « retard » (payés en entier : le comptable décide d'une éventuelle retenue). */
  lateDays: z.number().int().default(0),
  /** Total des minutes de retard notées au pointage. */
  lateMinutes: z.number().int().default(0),
  dailyRate: z.number().int(),
  hourlyRate: z.number(),
  hours: payrollHoursSchema,
  /** Total des majorations (FCFA). */
  premiums: z.number().int(),
  gross: z.number().int(),
  /** Taux horaire sous le SMIG : alerte. */
  belowSmig: z.boolean(),
  /** Ligne non calculée (tâcheron : payé à la tâche, pas au pointage). */
  excluded: z.enum(['tacheron']).nullable(),
});
export type PayrollLine = z.infer<typeof payrollLineSchema>;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Heures de base d'une journée. Un retard est payé comme une journée complète : l'application
 * note seulement sa durée, et c'est le comptable ou les RH qui décident d'une retenue
 * (décision de Metsan, 15 décembre 2026, hypothèse n° 9).
 */
function baseHours(status: AttendanceStatus, hoursPerDay: number): number {
  switch (status) {
    case 'present':
    case 'retard':
      return hoursPerDay;
    case 'demi_journee':
      return hoursPerDay / 2;
    case 'absent':
      return 0;
  }
}

/**
 * Paie d'un ouvrier sur une période.
 *
 * - Chaque jour : heures de base selon le statut + heures supplémentaires déclarées.
 * - Dimanche et jours fériés : toutes les heures du jour sont majorées (taux de jour, et taux
 *   de nuit pour la part de nuit). Elles ne comptent pas dans le seuil de la semaine.
 * - Lundi au samedi : la semaine est cumulée ; au-delà du seuil (40 h), les heures de nuit
 *   déclarées prennent le taux de nuit, les autres remplissent les tranches (41e à 48e, puis
 *   au-delà). En dessous du seuil, les heures en plus d'une journée sont payées sans majoration.
 */
export function computeWorkerPay(input: PayrollWorkerInput, ctx: PayrollContext): PayrollLine {
  const { rules, hoursPerDay, holidays } = ctx;
  const hours: PayrollHours = {
    total: 0,
    bands: rules.bands.map(() => 0),
    night: 0,
    sunday: 0,
    sundayNight: 0,
    holiday: 0,
    holidayNight: 0,
  };
  let daysWorked = 0;
  let overtimeHours = 0;
  let nightHours = 0;
  let lateDays = 0;
  let lateMinutes = 0;
  const weeks = new Map<string, { hours: number; night: number }>();

  for (const day of [...input.days].sort((a, b) => a.date.localeCompare(b.date))) {
    if (day.status === 'absent') continue;
    daysWorked += day.status === 'demi_journee' ? 0.5 : 1;
    const ot = Math.max(0, day.overtimeHours);
    const night = Math.min(Math.max(0, day.nightHours), ot);
    overtimeHours += ot;
    nightHours += night;
    if (day.status === 'retard') {
      lateDays += 1;
      lateMinutes += Math.max(0, day.lateMinutes ?? 0);
    }
    const dayHours = baseHours(day.status, hoursPerDay) + ot;
    hours.total += dayHours;

    if (holidays.has(day.date)) {
      hours.holiday += dayHours - night;
      hours.holidayNight += night;
    } else if (new Date(`${day.date}T00:00:00.000Z`).getUTCDay() === 0) {
      hours.sunday += dayHours - night;
      hours.sundayNight += night;
    } else {
      const key = mondayOf(day.date);
      const week = weeks.get(key) ?? { hours: 0, night: 0 };
      week.hours += dayHours;
      week.night += night;
      weeks.set(key, week);
    }
  }

  for (const week of weeks.values()) {
    const extra = Math.max(0, week.hours - rules.weeklyThresholdHours);
    const nightOt = Math.min(week.night, extra);
    hours.night += nightOt;
    let remaining = extra - nightOt;
    let position = rules.weeklyThresholdHours;
    rules.bands.forEach((band, index) => {
      const cap = band.upToHour ?? Number.POSITIVE_INFINITY;
      const take = Math.min(remaining, Math.max(0, cap - position));
      hours.bands[index]! += take;
      remaining -= take;
      position += take;
    });
  }

  const excluded = input.payType === 'tacheron' ? ('tacheron' as const) : null;
  const hourlyRate = hoursPerDay > 0 ? input.dailyRate / hoursPerDay : 0;
  const premiumHours =
    hours.bands.reduce((sum, h, i) => sum + (h * rules.bands[i]!.rate) / 100, 0) +
    (hours.night * rules.nightRate) / 100 +
    (hours.sunday * rules.sundayRate) / 100 +
    (hours.sundayNight * rules.sundayNightRate) / 100 +
    (hours.holiday * rules.holidayRate) / 100 +
    (hours.holidayNight * rules.holidayNightRate) / 100;
  const premiums = excluded ? 0 : Math.round(premiumHours * hourlyRate);
  const gross = excluded ? 0 : Math.round(hours.total * hourlyRate) + premiums;

  return {
    workerId: input.workerId,
    name: input.name,
    trade: input.trade,
    payType: input.payType,
    daysWorked,
    overtimeHours: round2(overtimeHours),
    nightHours: round2(nightHours),
    lateDays,
    lateMinutes,
    dailyRate: input.dailyRate,
    hourlyRate: round2(hourlyRate),
    hours: {
      total: round2(hours.total),
      bands: hours.bands.map(round2),
      night: round2(hours.night),
      sunday: round2(hours.sunday),
      sundayNight: round2(hours.sundayNight),
      holiday: round2(hours.holiday),
      holidayNight: round2(hours.holidayNight),
    },
    premiums,
    gross,
    belowSmig: isBelowSmig(input.dailyRate, hoursPerDay, rules),
    excluded,
  };
}

/** Alerte SMIG : le taux horaire (taux journalier / heures par jour) est sous le SMIG horaire. */
export function isBelowSmig(dailyRate: number, hoursPerDay: number, rules: PayrollRules): boolean {
  return dailyRate > 0 && hoursPerDay > 0 && dailyRate / hoursPerDay < rules.smigHourly;
}

/** Taux journalier minimum pour respecter le SMIG. */
export function smigDailyMinimum(hoursPerDay: number, rules: PayrollRules): number {
  return Math.ceil(rules.smigHourly * hoursPerDay);
}

// ---------------------------------------------------------------------------
// Échanges avec l'API (routes en ligne uniquement)
// ---------------------------------------------------------------------------

/** Une période de paie couvre au plus 31 jours. */
export const MAX_PAY_PERIOD_DAYS = 31;

export const payrollRangeSchema = z
  .object({
    projectId: z.uuid(),
    from: z.iso.date(),
    to: z.iso.date(),
  })
  .refine((v) => v.from <= v.to, { message: 'from_after_to', path: ['to'] })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 < MAX_PAY_PERIOD_DAYS, {
    message: 'range_too_long',
    path: ['to'],
  });
export type PayrollRange = z.infer<typeof payrollRangeSchema>;

export const payrollPreviewSchema = z.object({
  projectId: z.uuid(),
  from: z.iso.date(),
  to: z.iso.date(),
  lines: z.array(payrollLineSchema),
  total: z.number().int(),
  /** Pointages de la période pas encore validés : non comptés, ils empêchent la clôture. */
  unvalidated: z.number().int(),
  /** Jours fériés de la période. */
  holidays: z.array(z.object({ date: z.iso.date(), name: z.string() })),
  rules: payrollRulesSchema,
  hoursPerDay: z.number(),
});
export type PayrollPreview = z.infer<typeof payrollPreviewSchema>;

export const PAY_PERIOD_STATUSES = ['ouverte', 'cloturee', 'payee'] as const;

export const payPeriodSummarySchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  from: z.iso.date(),
  to: z.iso.date(),
  status: z.enum(PAY_PERIOD_STATUSES),
  closedAt: z.string().nullable(),
  total: z.number().int(),
  workers: z.number().int(),
});
export type PayPeriodSummary = z.infer<typeof payPeriodSummarySchema>;

export const payPeriodDetailSchema = payrollPreviewSchema.extend({
  id: z.uuid(),
  status: z.enum(PAY_PERIOD_STATUSES),
  closedAt: z.string().nullable(),
});
export type PayPeriodDetail = z.infer<typeof payPeriodDetailSchema>;
