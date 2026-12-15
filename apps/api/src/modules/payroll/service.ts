import {
  type Holiday,
  type PayrollLine,
  type PayrollPreview,
  type PayrollRange,
  type PayrollRules,
  computeWorkerPay,
} from '@chantier/shared';
import type { Db } from '../../db';
import { readPayrollRules } from '../../lib/payroll-rules';

export const dateOnly = (value: string) => new Date(`${value}T00:00:00.000Z`);
export const isoDay = (value: Date) => value.toISOString().slice(0, 10);

export interface PayrollSettings {
  rules: PayrollRules;
  hoursPerDay: number;
}

/** Grille et heures par jour actuelles de l'entreprise. */
export async function currentPayrollSettings(db: Db, companyId: string): Promise<PayrollSettings> {
  const company = await db.company.findUniqueOrThrow({
    where: { id: companyId },
    select: { payrollRules: true, hoursPerDay: true },
  });
  return {
    rules: readPayrollRules(company.payrollRules),
    hoursPerDay: company.hoursPerDay.toNumber(),
  };
}

/** Jours fériés de l'entreprise entre deux dates (incluses). */
export async function holidaysBetween(
  db: Db,
  companyId: string,
  from: string,
  to: string,
): Promise<Holiday[]> {
  const rows = await db.publicHoliday.findMany({
    where: { companyId, date: { gte: dateOnly(from), lte: dateOnly(to) } },
    orderBy: { date: 'asc' },
  });
  return rows.map((row) => ({ date: isoDay(row.date), name: row.name }));
}

/**
 * Calcule la paie d'un chantier sur une période, à partir des pointages VALIDÉS uniquement.
 * Les pointages pas encore validés sont comptés à part : ils empêchent la clôture.
 */
export async function buildPayroll(
  db: Db,
  companyId: string,
  range: PayrollRange,
  settings: PayrollSettings,
): Promise<PayrollPreview> {
  const where = {
    companyId,
    projectId: range.projectId,
    date: { gte: dateOnly(range.from), lte: dateOnly(range.to) },
    deletedAt: null,
  };
  const [attendances, unvalidated, holidays] = await Promise.all([
    db.attendance.findMany({ where: { ...where, validatedAt: { not: null } } }),
    db.attendance.count({ where: { ...where, validatedAt: null } }),
    holidaysBetween(db, companyId, range.from, range.to),
  ]);

  const workerIds = [...new Set(attendances.map((a) => a.workerId))];
  const workers = await db.worker.findMany({ where: { companyId, id: { in: workerIds } } });
  const ctx = {
    rules: settings.rules,
    hoursPerDay: settings.hoursPerDay,
    holidays: new Set(holidays.map((h) => h.date)),
  };

  const lines: PayrollLine[] = workers
    .map((worker) =>
      computeWorkerPay(
        {
          workerId: worker.id,
          name: worker.name,
          trade: worker.trade,
          payType: worker.payType,
          dailyRate: Number(worker.dailyRate ?? 0),
          days: attendances
            .filter((a) => a.workerId === worker.id)
            .map((a) => ({
              date: isoDay(a.date),
              status: a.status,
              overtimeHours: a.overtimeHours.toNumber(),
              nightHours: a.nightHours.toNumber(),
              lateMinutes: a.lateMinutes,
            })),
        },
        ctx,
      ),
    )
    .filter((line) => line.daysWorked > 0 || line.overtimeHours > 0)
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));

  return {
    projectId: range.projectId,
    from: range.from,
    to: range.to,
    lines,
    total: lines.reduce((sum, line) => sum + line.gross, 0),
    unvalidated,
    holidays,
    rules: settings.rules,
    hoursPerDay: settings.hoursPerDay,
  };
}

/**
 * Vrai si une paie clôturée (ou payée) couvre ce jour sur ce chantier : le pointage est alors
 * figé pour TOUT LE MONDE, patron compris. Pour le corriger, le patron rouvre la paie.
 */
export async function isPayClosed(
  db: Db,
  companyId: string,
  projectId: string,
  date: Date,
): Promise<boolean> {
  const period = await db.payPeriod.findFirst({
    where: {
      companyId,
      projectId,
      deletedAt: null,
      status: { in: ['cloturee', 'payee'] },
      startDate: { lte: date },
      endDate: { gte: date },
    },
    select: { id: true },
  });
  return period !== null;
}
