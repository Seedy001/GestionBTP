import { canSeeAmounts, isProjectScoped, payrollRangeSchema } from '@chantier/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db';
import { forbidden, notFound } from '../../lib/errors';
import { getAuth } from '../../plugins/auth';
import { loadPayPeriod } from '../payroll/routes';
import { dateOnly, isoDay } from '../payroll/service';
import { attendanceSheet, payrollStatement } from './documents';
import { renderPdf } from './pdf';
import type { DocumentHeader, TableDocument } from './table';
import { renderXlsx } from './xlsx';

const formatSchema = z.enum(['pdf', 'xlsx']);
const attendanceQuery = z.object({ format: formatSchema }).and(payrollRangeSchema);
const payrollParams = z.object({ id: z.uuid() });
const payrollQuery = z.object({ format: formatSchema });

const CONTENT_TYPES = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

async function companyHeader(db: Db, companyId: string): Promise<DocumentHeader> {
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId } });
  return {
    companyName: company.name,
    ninea: company.ninea,
    address: company.address,
    phone: company.phone,
    logoDataUrl: company.logoDataUrl,
  };
}

async function projectName(db: Db, companyId: string, projectId: string): Promise<string> {
  const project = await db.project.findFirst({
    where: { id: projectId, companyId, deletedAt: null },
    select: { name: true },
  });
  if (!project) throw notFound();
  return project.name;
}

async function send(reply: FastifyReply, doc: TableDocument, format: 'pdf' | 'xlsx') {
  const body = format === 'pdf' ? await renderPdf(doc) : await renderXlsx(doc);
  return reply
    .header('Content-Type', CONTENT_TYPES[format])
    .header('Content-Disposition', `attachment; filename="${doc.fileName}.${format}"`)
    .header('Cache-Control', 'no-store')
    .send(body);
}

/**
 * Documents à imprimer ou à envoyer (PDF, Excel), produits par le serveur avec l'en-tête
 * de l'entreprise. En ligne uniquement.
 *
 * - Fiche de pointage : patron, conducteur de travaux, comptable ; le chef de chantier pour
 *   ses chantiers. Aucun montant.
 * - État de paie : rôles qui voient les montants, pour une paie clôturée.
 */
export async function exportRoutes(app: FastifyInstance): Promise<void> {
  const { prisma } = app;
  const authenticated = { preHandler: [app.authenticate] };

  app.get('/attendance', authenticated, async (request, reply) => {
    const auth = getAuth(request);
    const query = attendanceQuery.parse(request.query);
    if (!canSeeAmounts(auth.role) && !isProjectScoped(auth.role)) throw forbidden();
    const name = await projectName(prisma, auth.companyId, query.projectId);
    if (isProjectScoped(auth.role)) {
      const member = await prisma.projectMember.findFirst({
        where: {
          companyId: auth.companyId,
          projectId: query.projectId,
          userId: auth.userId,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!member) throw notFound();
    }

    const [links, attendances] = await Promise.all([
      prisma.projectWorker.findMany({
        where: { companyId: auth.companyId, projectId: query.projectId, deletedAt: null },
        select: { workerId: true },
      }),
      prisma.attendance.findMany({
        where: {
          companyId: auth.companyId,
          projectId: query.projectId,
          date: { gte: dateOnly(query.from), lte: dateOnly(query.to) },
          deletedAt: null,
        },
      }),
    ]);
    // Ouvriers affectés, plus ceux qui ont été pointés sur la période puis retirés du chantier.
    const workerIds = [
      ...new Set([...links.map((l) => l.workerId), ...attendances.map((a) => a.workerId)]),
    ];
    const workers = await prisma.worker.findMany({
      where: { companyId: auth.companyId, id: { in: workerIds } },
      select: { id: true, name: true, trade: true, deletedAt: true },
    });
    const pointed = new Set(attendances.map((a) => a.workerId));

    const doc = attendanceSheet({
      header: await companyHeader(prisma, auth.companyId),
      projectName: name,
      from: query.from,
      to: query.to,
      workers: workers
        .filter((w) => !w.deletedAt || pointed.has(w.id))
        .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
        .map(({ id, name: workerName, trade }) => ({ id, name: workerName, trade })),
      attendances: attendances.map((a) => ({
        workerId: a.workerId,
        date: isoDay(a.date),
        status: a.status,
        overtimeHours: a.overtimeHours.toNumber(),
        nightHours: a.nightHours.toNumber(),
        lateMinutes: a.lateMinutes,
        validated: a.validatedAt !== null,
        needsReview: a.needsReview,
      })),
      generatedAt: new Date(),
    });
    return send(reply, doc, query.format);
  });

  app.get('/payroll/:id', authenticated, async (request, reply) => {
    const auth = getAuth(request);
    if (!canSeeAmounts(auth.role)) throw forbidden();
    const { id } = payrollParams.parse(request.params);
    const { format } = payrollQuery.parse(request.query);
    const period = await loadPayPeriod(prisma, auth.companyId, id);
    const doc = payrollStatement({
      header: await companyHeader(prisma, auth.companyId),
      projectName: await projectName(prisma, auth.companyId, period.projectId),
      period,
      generatedAt: new Date(),
    });
    return send(reply, doc, format);
  });
}
