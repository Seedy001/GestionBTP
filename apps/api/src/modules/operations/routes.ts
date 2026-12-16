import {
  type RejectionCount,
  type RejectionItem,
  type RejectionReport,
  REJECTION_CODES,
  type RejectionCode,
  clientErrorReportSchema,
  rejectionReportQuerySchema,
} from '@chantier/shared';
import type { FastifyInstance } from 'fastify';
import { getAuth, requireRole } from '../../plugins/auth';

const LATEST_REJECTIONS = 50;

function rejectionOf(result: unknown): { code: RejectionCode; message: string | null } {
  const error = (result as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  const code = REJECTION_CODES.includes(error?.code as RejectionCode)
    ? (error?.code as RejectionCode)
    : 'validation';
  return { code, message: typeof error?.message === 'string' ? error.message : null };
}

/** Exploitation : erreurs remontées par les téléphones, saisies refusées. */
export async function operationsRoutes(app: FastifyInstance): Promise<void> {
  // Une erreur peut arriver avant la connexion (écran de connexion) : pas de jeton exigé.
  // Le corps est petit, le débit limité, et rien n'est enregistré en base.
  app.post(
    '/client-errors',
    {
      bodyLimit: 8 * 1024,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const report = clientErrorReportSchema.parse(request.body);
      request.log.warn(
        { clientError: { kind: report.kind, path: report.path, appVersion: report.appVersion } },
        `Erreur téléphone : ${report.message}`,
      );
      app.errorReporter.clientError(report);
      return reply.status(204).send();
    },
  );

  app.get(
    '/operations/rejections',
    { preHandler: [app.authenticate, requireRole('owner', 'manager')] },
    async (request): Promise<RejectionReport> => {
      const { companyId } = getAuth(request);
      const { days } = rejectionReportQuerySchema.parse(request.query);
      const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      const where = { companyId, receivedAt: { gte: since } };

      const [received, rejectedRows] = await Promise.all([
        app.prisma.syncMutation.count({ where }),
        app.prisma.syncMutation.findMany({
          where: { ...where, status: 'rejected' },
          orderBy: { receivedAt: 'desc' },
          select: {
            id: true,
            receivedAt: true,
            entity: true,
            op: true,
            result: true,
            userId: true,
            deviceId: true,
          },
        }),
      ]);

      const counts = new Map<RejectionCode, number>();
      for (const row of rejectedRows) {
        const { code } = rejectionOf(row.result);
        counts.set(code, (counts.get(code) ?? 0) + 1);
      }
      const byCode: RejectionCount[] = [...counts.entries()]
        .map(([code, count]) => ({ code, count }))
        .sort((a, b) => b.count - a.count);

      const latestRows = rejectedRows.slice(0, LATEST_REJECTIONS);
      const users = await app.prisma.user.findMany({
        where: { companyId, id: { in: [...new Set(latestRows.map((r) => r.userId))] } },
        select: { id: true, name: true },
      });
      const names = new Map(users.map((u) => [u.id, u.name]));

      const latest: RejectionItem[] = latestRows.map((row) => ({
        mutationId: row.id,
        receivedAt: row.receivedAt.toISOString(),
        entity: row.entity,
        op: row.op,
        ...rejectionOf(row.result),
        userName: names.get(row.userId) ?? '—',
        deviceId: row.deviceId,
      }));

      return { days, received, rejected: rejectedRows.length, byCode, latest };
    },
  );
}
