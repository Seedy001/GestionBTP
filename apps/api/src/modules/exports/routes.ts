import {
  type ClientView,
  canSeeAmounts,
  isProjectScoped,
  payrollRangeSchema,
} from '@chantier/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db';
import { forbidden, notFound } from '../../lib/errors';
import { getAuth } from '../../plugins/auth';
import { loadPayPeriod } from '../payroll/routes';
import { dateOnly, isoDay } from '../payroll/service';
import type { PhotoStorage } from '../../lib/photo-storage';
import { buildProgressReport } from '../client/view';
import {
  type ProgressDocumentInput,
  attendanceSheet,
  dailyReportDocument,
  payrollStatement,
  progressDocument,
} from './documents';
import { renderPdf } from './pdf';
import type { DocumentHeader, TableDocument } from './table';
import { renderXlsx } from './xlsx';

const formatSchema = z.enum(['pdf', 'xlsx']);
const attendanceQuery = z.object({ format: formatSchema }).and(payrollRangeSchema);
const payrollParams = z.object({ id: z.uuid() });
const payrollQuery = z.object({ format: formatSchema });
const dailyReportQuery = z.object({ projectId: z.uuid(), date: z.iso.date() });
const progressQuery = z.object({ projectId: z.uuid() });

/** Photos reprises dans le journal PDF, au plus (le PDF doit rester léger à partager). */
const DAILY_REPORT_MAX_PHOTOS = 12;

/** Photos reprises dans le PDF d'avancement, au plus (les plus récentes choisies pour le client). */
const PROGRESS_MAX_PHOTOS = 8;

const CONTENT_TYPES = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

export async function companyHeader(db: Db, companyId: string): Promise<DocumentHeader> {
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

/** Photos choisies pour le client, lues dans le stockage pour le PDF d'avancement. */
export async function loadPdfPhotos(
  db: Db,
  storage: PhotoStorage | null,
  view: ClientView,
): Promise<{ data: Buffer; caption: string }[]> {
  if (!storage) return [];
  const chosen = view.photos.slice(0, PROGRESS_MAX_PHOTOS);
  const rows = await db.photo.findMany({
    where: { id: { in: chosen.map((p) => p.id) } },
    select: { id: true, storageKey: true },
  });
  const keys = new Map(rows.map((row) => [row.id, row.storageKey]));
  const images: { data: Buffer; caption: string }[] = [];
  for (const photo of chosen) {
    const key = keys.get(photo.id);
    if (!key) continue;
    const object = await storage.get(key);
    if (object) {
      const caption = [photo.lotName, photo.caption].filter(Boolean).join(' : ');
      images.push({ data: object.data, caption });
    }
  }
  return images;
}

/** PDF d'avancement (bureau ou client). */
export function sendProgressPdf(reply: FastifyReply, input: ProgressDocumentInput) {
  return send(reply, progressDocument(input), 'pdf');
}

/**
 * Documents à imprimer ou à envoyer (PDF, Excel), produits par le serveur avec l'en-tête
 * de l'entreprise. En ligne uniquement.
 *
 * - Fiche de pointage : patron, conducteur de travaux, comptable ; le chef de chantier pour
 *   ses chantiers. Aucun montant.
 * - État de paie : rôles qui voient les montants, pour une paie clôturée.
 */
export async function exportRoutes(
  app: FastifyInstance,
  options: { storage?: PhotoStorage | null } = {},
): Promise<void> {
  const { prisma } = app;
  const storage = options.storage ?? null;
  const authenticated = { preHandler: [app.authenticate] };

  /** Chef de chantier : seulement ses chantiers (sinon, comme si le chantier n'existait pas). */
  async function assertProjectAccess(auth: ReturnType<typeof getAuth>, projectId: string) {
    if (!isProjectScoped(auth.role)) return;
    const member = await prisma.projectMember.findFirst({
      where: { companyId: auth.companyId, projectId, userId: auth.userId, deletedAt: null },
      select: { id: true },
    });
    if (!member) throw notFound();
  }

  app.get('/attendance', authenticated, async (request, reply) => {
    const auth = getAuth(request);
    const query = attendanceQuery.parse(request.query);
    if (!canSeeAmounts(auth.role) && !isProjectScoped(auth.role)) throw forbidden();
    const name = await projectName(prisma, auth.companyId, query.projectId);
    await assertProjectAccess(auth, query.projectId);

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

  /**
   * Journal de chantier d'une journée (PDF à partager) : tous les rôles, le chef de chantier
   * pour ses chantiers. Aucun montant.
   */
  app.get('/daily-report', authenticated, async (request, reply) => {
    const auth = getAuth(request);
    const query = dailyReportQuery.parse(request.query);
    const name = await projectName(prisma, auth.companyId, query.projectId);
    await assertProjectAccess(auth, query.projectId);

    const day = dateOnly(query.date);
    const nextDay = new Date(day.getTime() + 24 * 60 * 60 * 1000);
    const base = { companyId: auth.companyId, projectId: query.projectId, deletedAt: null };
    const [report, attendances, openPunchItems] = await Promise.all([
      prisma.dailyReport.findFirst({ where: { ...base, date: day } }),
      prisma.attendance.findMany({
        where: { ...base, date: day },
        include: { worker: { select: { name: true, trade: true } } },
      }),
      prisma.punchItem.count({ where: { ...base, status: { not: 'levee' } } }),
    ]);
    // Photos rattachées au journal, ou prises ce jour-là (heure du Sénégal = UTC).
    const photos = await prisma.photo.findMany({
      where: {
        ...base,
        OR: [
          ...(report ? [{ dailyReportId: report.id }] : []),
          { takenAt: { gte: day, lt: nextDay } },
        ],
      },
      orderBy: { takenAt: 'asc' },
    });

    const images: { data: Buffer; caption: string }[] = [];
    for (const photo of photos) {
      if (images.length >= DAILY_REPORT_MAX_PHOTOS) break;
      if (!storage || photo.uploadStatus !== 'envoyee' || !photo.storageKey) continue;
      const object = await storage.get(photo.storageKey);
      if (object) images.push({ data: object.data, caption: photo.caption ?? '' });
    }

    const doc = dailyReportDocument({
      header: await companyHeader(prisma, auth.companyId),
      projectName: name,
      date: query.date,
      report: report && {
        weather: report.weather,
        headcount: report.headcount,
        workDone: report.workDone,
        incidents: report.incidents,
        observations: report.observations,
      },
      attendances: attendances.map((a) => ({
        name: a.worker.name,
        trade: a.worker.trade,
        status: a.status,
        lateMinutes: a.lateMinutes ?? 0,
      })),
      openPunchItems,
      photos: images,
      missingPhotos: Math.min(photos.length, DAILY_REPORT_MAX_PHOTOS) - images.length,
      generatedAt: new Date(),
    });
    return send(reply, doc, 'pdf');
  });

  /**
   * Avancement du chantier par lot (PDF à partager avec le client) : tous les rôles qui voient
   * le chantier, le chef de chantier pour ses chantiers. Relevés validés seulement ; le nombre
   * de relevés en attente est indiqué (document interne). Aucun montant.
   */
  app.get('/progress', authenticated, async (request, reply) => {
    const auth = getAuth(request);
    const { projectId } = progressQuery.parse(request.query);
    await projectName(prisma, auth.companyId, projectId);
    await assertProjectAccess(auth, projectId);
    const { view, pendingEntries } = await buildProgressReport(prisma, auth.companyId, projectId);
    return sendProgressPdf(reply, {
      header: await companyHeader(prisma, auth.companyId),
      view,
      pendingEntries,
      photos: await loadPdfPhotos(prisma, storage, view),
      generatedAt: new Date(),
    });
  });
}
