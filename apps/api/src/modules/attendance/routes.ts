import {
  type AttendanceConfirmResponse,
  type AttendanceValidateResponse,
  attendanceConfirmRequestSchema,
  attendanceValidateRequestSchema,
  canValidateAttendance,
} from '@chantier/shared';
import type { FastifyInstance } from 'fastify';
import { audit } from '../../lib/audit';
import { AppError, forbidden, notFound } from '../../lib/errors';
import { getAuth } from '../../plugins/auth';
import { lockCompany, nextSeq } from '../sync/push';

const dateOnly = (value: string) => new Date(`${value}T00:00:00.000Z`);

/**
 * Validation des pointages par le conducteur de travaux ou le patron.
 *
 * Routes « en ligne uniquement ». Les lignes modifiées reçoivent un nouveau `server_seq` :
 * tous les téléphones voient le verrou (ou la confirmation) à leur prochaine synchronisation.
 *
 * Règle (hypothèse n° 10, docs/ASSUMPTIONS.md) : une ligne « à vérifier » (deux saisies
 * contradictoires fusionnées) bloque la validation de sa période tant qu'un responsable ne
 * l'a pas confirmée, après correction éventuelle.
 */
export async function attendanceRoutes(app: FastifyInstance): Promise<void> {
  const { prisma } = app;

  const requireValidator = async (request: Parameters<typeof getAuth>[0]) => {
    const auth = getAuth(request);
    if (!canValidateAttendance(auth.role)) throw forbidden();
  };
  const guarded = { preHandler: [app.authenticate, requireValidator] };

  /** Valide (verrouille) les pointages d'un chantier sur une période : un jour ou une semaine. */
  app.post('/validate', guarded, async (request) => {
    const auth = getAuth(request);
    const body = attendanceValidateRequestSchema.parse(request.body);

    return prisma.$transaction(
      async (tx): Promise<AttendanceValidateResponse> => {
        await lockCompany(tx, auth.companyId);

        const project = await tx.project.findFirst({
          where: { id: body.projectId, companyId: auth.companyId, deletedAt: null },
          select: { id: true },
        });
        if (!project) throw notFound();

        const range = {
          companyId: auth.companyId,
          projectId: body.projectId,
          date: { gte: dateOnly(body.from), lte: dateOnly(body.to) },
          deletedAt: null,
          validatedAt: null,
        };

        const toReview = await tx.attendance.count({ where: { ...range, needsReview: true } });
        if (toReview > 0) {
          throw new AppError(409, 'needs_review', `${toReview} pointage(s) à vérifier`);
        }

        const rows = await tx.attendance.findMany({ where: range, select: { id: true } });
        const now = new Date();
        for (const row of rows) {
          await tx.attendance.update({
            where: { id: row.id },
            data: {
              validatedAt: now,
              validatedBy: auth.userId,
              updatedAt: now,
              serverSeq: await nextSeq(tx, auth.companyId),
            },
          });
        }

        if (rows.length > 0) {
          await audit(tx, {
            companyId: auth.companyId,
            userId: auth.userId,
            action: 'attendance.validated',
            entity: 'project',
            entityId: body.projectId,
            after: { from: body.from, to: body.to, count: rows.length },
          });
        }
        return { validated: rows.length };
      },
      { timeout: 30_000, maxWait: 15_000 },
    );
  });

  /** Confirme des lignes « à vérifier » : le responsable a contrôlé (et corrigé si besoin). */
  app.post('/confirm', guarded, async (request) => {
    const auth = getAuth(request);
    const body = attendanceConfirmRequestSchema.parse(request.body);

    return prisma.$transaction(async (tx): Promise<AttendanceConfirmResponse> => {
      await lockCompany(tx, auth.companyId);

      const rows = await tx.attendance.findMany({
        where: {
          id: { in: body.ids },
          companyId: auth.companyId,
          deletedAt: null,
          validatedAt: null,
          needsReview: true,
        },
        select: { id: true },
      });
      const now = new Date();
      for (const row of rows) {
        await tx.attendance.update({
          where: { id: row.id },
          data: {
            needsReview: false,
            updatedAt: now,
            serverSeq: await nextSeq(tx, auth.companyId),
          },
        });
        await audit(tx, {
          companyId: auth.companyId,
          userId: auth.userId,
          action: 'attendance.review_confirmed',
          entity: 'attendance',
          entityId: row.id,
        });
      }
      return { confirmed: rows.length };
    });
  });
}
