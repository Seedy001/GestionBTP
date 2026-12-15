import {
  type PayPeriodDetail,
  type PayPeriodSummary,
  type PayrollLine,
  type PayrollPreview,
  canSeeAmounts,
  payrollRangeSchema,
  payrollRulesSchema,
  uuidv7,
} from '@chantier/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Db, Prisma } from '../../db';
import { audit } from '../../lib/audit';
import { AppError, forbidden, notFound } from '../../lib/errors';
import { readPayrollRules } from '../../lib/payroll-rules';
import { getAuth, requireRole } from '../../plugins/auth';
import { lockCompany } from '../sync/push';
import { buildPayroll, currentPayrollSettings, dateOnly, isoDay } from './service';

const idParams = z.object({ id: z.uuid() });
const listQuery = z.object({ projectId: z.uuid() });
const holidayListSchema = z.array(z.object({ date: z.string(), name: z.string() }));

async function requireProject(db: Db, companyId: string, projectId: string): Promise<void> {
  const project = await db.project.findFirst({
    where: { id: projectId, companyId, deletedAt: null },
    select: { id: true },
  });
  if (!project) throw notFound();
}

type PeriodWithLines = Prisma.PayPeriodGetPayload<{ include: { lines: true } }>;

function toDetail(period: PeriodWithLines): PayPeriodDetail {
  const lines = period.lines
    .filter((line) => !line.deletedAt)
    // Les paies clôturées avant le suivi des retards n'ont pas ces deux champs.
    .map((line) => {
      const details = line.details as unknown as Partial<PayrollLine>;
      return { ...details, lateDays: details.lateDays ?? 0, lateMinutes: details.lateMinutes ?? 0 };
    })
    .map((line) => line as PayrollLine)
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  return {
    id: period.id,
    projectId: period.projectId,
    from: isoDay(period.startDate),
    to: isoDay(period.endDate),
    status: period.status,
    closedAt: period.closedAt?.toISOString() ?? null,
    lines,
    total: lines.reduce((sum, line) => sum + line.gross, 0),
    unvalidated: 0,
    holidays: holidayListSchema.catch([]).parse(period.holidays),
    rules: payrollRulesSchema.catch(readPayrollRules(null)).parse(period.rules),
    hoursPerDay: period.hoursPerDay?.toNumber() ?? 8,
  };
}

/** Charge une paie (non supprimée) de l'entreprise, avec ses lignes. */
export async function loadPayPeriod(
  db: Db,
  companyId: string,
  id: string,
): Promise<PayPeriodDetail> {
  const period = await db.payPeriod.findFirst({
    where: { id, companyId, deletedAt: null },
    include: { lines: true },
  });
  if (!period) throw notFound();
  return toDetail(period);
}

/**
 * Paie d'un chantier.
 *
 * - Aperçu : calculé à partir des pointages validés, avec la grille actuelle de l'entreprise.
 * - Clôture : fige le calcul (grille, jours fériés, taux journaliers) et verrouille les
 *   pointages de la période pour tout le monde. Interdite tant qu'un pointage n'est pas validé.
 * - Réouverture : réservée au patron, tracée dans le journal d'audit.
 *
 * Réservé aux rôles qui voient les montants (patron, conducteur de travaux, comptable).
 */
export async function payrollRoutes(app: FastifyInstance): Promise<void> {
  const { prisma } = app;

  const requireAmounts = async (request: FastifyRequest) => {
    if (!canSeeAmounts(getAuth(request).role)) throw forbidden();
  };
  const guarded = { preHandler: [app.authenticate, requireAmounts] };
  const ownerOnly = { preHandler: [app.authenticate, requireRole('owner')] };

  app.get('/preview', guarded, async (request): Promise<PayrollPreview> => {
    const auth = getAuth(request);
    const range = payrollRangeSchema.parse(request.query);
    await requireProject(prisma, auth.companyId, range.projectId);
    const settings = await currentPayrollSettings(prisma, auth.companyId);
    return buildPayroll(prisma, auth.companyId, range, settings);
  });

  app.post('/close', guarded, async (request, reply) => {
    const auth = getAuth(request);
    const range = payrollRangeSchema.parse(request.body);

    const detail = await prisma.$transaction(async (tx) => {
      // Même verrou que la synchronisation : aucun pointage ne peut arriver pendant la clôture.
      await lockCompany(tx, auth.companyId);
      await requireProject(tx, auth.companyId, range.projectId);

      const overlap = await tx.payPeriod.findFirst({
        where: {
          companyId: auth.companyId,
          projectId: range.projectId,
          deletedAt: null,
          startDate: { lte: dateOnly(range.to) },
          endDate: { gte: dateOnly(range.from) },
        },
        select: { id: true },
      });
      if (overlap) throw new AppError(409, 'period_overlap', 'une paie couvre déjà ces dates');

      const settings = await currentPayrollSettings(tx, auth.companyId);
      const payroll = await buildPayroll(tx, auth.companyId, range, settings);
      if (payroll.unvalidated > 0) {
        throw new AppError(
          409,
          'not_validated',
          `${payroll.unvalidated} pointage(s) non validé(s)`,
        );
      }
      if (payroll.lines.length === 0) {
        throw new AppError(409, 'nothing_to_close', 'aucun pointage validé sur la période');
      }

      const now = new Date();
      const period = await tx.payPeriod.create({
        data: {
          id: uuidv7(),
          companyId: auth.companyId,
          projectId: range.projectId,
          startDate: dateOnly(range.from),
          endDate: dateOnly(range.to),
          status: 'cloturee',
          closedAt: now,
          closedBy: auth.userId,
          rules: settings.rules,
          hoursPerDay: settings.hoursPerDay,
          holidays: payroll.holidays,
          createdBy: auth.userId,
        },
      });
      for (const line of payroll.lines) {
        await tx.payLine.create({
          data: {
            id: uuidv7(),
            companyId: auth.companyId,
            payPeriodId: period.id,
            workerId: line.workerId,
            daysWorked: line.daysWorked,
            overtimeHours: line.overtimeHours,
            dailyRate: BigInt(line.dailyRate),
            gross: BigInt(line.gross),
            net: BigInt(line.gross), // avances : déduites en Phase 4-5
            details: line as unknown as Prisma.InputJsonObject,
            createdBy: auth.userId,
          },
        });
      }
      await audit(tx, {
        companyId: auth.companyId,
        userId: auth.userId,
        action: 'pay_period.closed',
        entity: 'pay_period',
        entityId: period.id,
        after: {
          projectId: range.projectId,
          from: range.from,
          to: range.to,
          total: payroll.total,
          workers: payroll.lines.length,
        },
      });
      return loadPayPeriod(tx, auth.companyId, period.id);
    });
    return reply.status(201).send(detail);
  });

  app.get('/periods', guarded, async (request): Promise<{ periods: PayPeriodSummary[] }> => {
    const auth = getAuth(request);
    const { projectId } = listQuery.parse(request.query);
    const periods = await prisma.payPeriod.findMany({
      where: { companyId: auth.companyId, projectId, deletedAt: null },
      include: { lines: { where: { deletedAt: null }, select: { gross: true } } },
      orderBy: { startDate: 'desc' },
      take: 52,
    });
    return {
      periods: periods.map((p) => ({
        id: p.id,
        projectId: p.projectId,
        from: isoDay(p.startDate),
        to: isoDay(p.endDate),
        status: p.status,
        closedAt: p.closedAt?.toISOString() ?? null,
        total: p.lines.reduce((sum, line) => sum + Number(line.gross), 0),
        workers: p.lines.length,
      })),
    };
  });

  app.get('/periods/:id', guarded, async (request): Promise<PayPeriodDetail> => {
    const auth = getAuth(request);
    const { id } = idParams.parse(request.params);
    return loadPayPeriod(prisma, auth.companyId, id);
  });

  /**
   * Réouverture d'une paie clôturée (erreur de pointage découverte après coup).
   * La paie est retirée (suppression logique, gardée pour l'historique) et les pointages
   * redeviennent modifiables. Une paie marquée payée ne se rouvre pas.
   */
  app.post('/periods/:id/reopen', ownerOnly, async (request) => {
    const auth = getAuth(request);
    const { id } = idParams.parse(request.params);

    await prisma.$transaction(async (tx) => {
      await lockCompany(tx, auth.companyId);
      const period = await tx.payPeriod.findFirst({
        where: { id, companyId: auth.companyId, deletedAt: null },
        include: { lines: true },
      });
      if (!period) throw notFound();
      if (period.status === 'payee') throw new AppError(409, 'already_paid');

      const now = new Date();
      await tx.payLine.updateMany({
        where: { payPeriodId: id, deletedAt: null },
        data: { deletedAt: now, updatedAt: now },
      });
      await tx.payPeriod.update({
        where: { id },
        data: { deletedAt: now, updatedAt: now },
      });
      const before = toDetail(period);
      await audit(tx, {
        companyId: auth.companyId,
        userId: auth.userId,
        action: 'pay_period.reopened',
        entity: 'pay_period',
        entityId: id,
        before: {
          projectId: before.projectId,
          from: before.from,
          to: before.to,
          total: before.total,
          workers: before.lines.length,
        },
      });
    });
    return { reopened: true };
  });
}
