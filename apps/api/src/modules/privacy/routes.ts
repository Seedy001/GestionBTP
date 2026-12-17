import {
  type EraseResponse,
  type PrivacyAcceptResponse,
  ANONYMIZED_USER_NAME,
  PRIVACY_NOTICE_VERSION,
  anonymizedWorkerName,
  canErasePersonalData,
  canExportWorkerData,
  canSeeAmounts,
} from '@chantier/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Db, Prisma } from '../../db';
import { audit } from '../../lib/audit';
import { randomToken } from '../../lib/crypto';
import { AppError, badRequest, forbidden, notFound } from '../../lib/errors';
import { getAuth, requireRole } from '../../plugins/auth';
import { lockCompany, nextSeq } from '../sync/push';

const idParams = z.object({ id: z.uuid() });

/** Rend une valeur Prisma lisible en JSON (montants, décimaux, dates). */
function plain(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === 'object') {
    if ('toNumber' in value && typeof value.toNumber === 'function') {
      return (value as { toNumber(): number }).toNumber();
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}

const day = (date: Date) => date.toISOString().slice(0, 10);

/** Fichier JSON à télécharger (jamais mis en cache). */
function sendJson(reply: FastifyReply, fileName: string, data: unknown) {
  return reply
    .header('Content-Type', 'application/json; charset=utf-8')
    .header('Content-Disposition', `attachment; filename="${fileName}.json"`)
    .header('Cache-Control', 'no-store')
    .send(JSON.stringify(plain(data), null, 2));
}

/** Toutes les données que l'application garde sur un compte. */
async function userData(db: Db, companyId: string, userId: string) {
  const user = await db.user.findFirst({
    where: { id: userId, companyId },
    select: {
      id: true,
      name: true,
      username: true,
      phone: true,
      email: true,
      role: true,
      active: true,
      privacyNoticeVersion: true,
      privacyAcceptedAt: true,
      createdAt: true,
      updatedAt: true,
      deletedAt: true,
      company: { select: { name: true } },
    },
  });
  if (!user) return null;
  const [memberships, sessions, activity] = await Promise.all([
    db.projectMember.findMany({
      where: { userId, companyId },
      select: {
        createdAt: true,
        deletedAt: true,
        project: { select: { name: true } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    // Jamais l'empreinte du jeton : seulement l'appareil et les dates.
    db.refreshToken.findMany({
      where: { userId, companyId },
      select: {
        deviceId: true,
        createdAt: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    db.auditLog.findMany({
      where: { userId, companyId },
      select: { action: true, entity: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  return {
    exportedAt: new Date(),
    kind: 'compte',
    company: user.company.name,
    account: { ...user, company: undefined },
    projects: memberships.map((m) => ({
      project: m.project.name,
      assignedAt: m.createdAt,
      removedAt: m.deletedAt,
    })),
    sessions,
    activity,
  };
}

/**
 * Données personnelles (loi 2008-12) : information des comptes, export des données d'une
 * personne (droit d'accès) et effacement à la demande (droit de suppression).
 * Routes « en ligne uniquement ». Voir docs/DONNEES-PERSONNELLES.md.
 *
 * Effacer, c'est ANONYMISER : les pointages validés et les paies clôturées restent (la loi
 * et le comptable en ont besoin), mais rien n'y permet plus de retrouver la personne.
 */
export async function privacyRoutes(app: FastifyInstance): Promise<void> {
  const { prisma } = app;
  const authenticated = { preHandler: app.authenticate };
  const ownerOnly = { preHandler: [app.authenticate, requireRole('owner')] };

  /** Le compte confirme avoir lu la note d'information (version courante). */
  app.post('/accept', authenticated, async (request): Promise<PrivacyAcceptResponse> => {
    const auth = getAuth(request);
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: auth.userId },
        data: { privacyNoticeVersion: PRIVACY_NOTICE_VERSION, privacyAcceptedAt: now },
      });
      await audit(tx, {
        companyId: auth.companyId,
        userId: auth.userId,
        action: 'privacy.notice_accepted',
        entity: 'user',
        entityId: auth.userId,
        after: { version: PRIVACY_NOTICE_VERSION },
      });
    });
    return { privacyNoticeVersion: PRIVACY_NOTICE_VERSION, acceptedAt: now.toISOString() };
  });

  /** Mes données : chaque compte peut télécharger ce que l'application garde sur lui. */
  app.get('/me/export', authenticated, async (request, reply) => {
    const auth = getAuth(request);
    const data = await userData(prisma, auth.companyId, auth.userId);
    if (!data) throw notFound();
    return sendJson(reply, `mes-donnees-${day(new Date())}`, data);
  });

  /** Données d'un compte de l'entreprise (demande transmise au patron). */
  app.get('/users/:id/export', ownerOnly, async (request, reply) => {
    const auth = getAuth(request);
    const { id } = idParams.parse(request.params);
    const data = await userData(prisma, auth.companyId, id);
    if (!data) throw notFound();
    await audit(prisma, {
      companyId: auth.companyId,
      userId: auth.userId,
      action: 'privacy.user_exported',
      entity: 'user',
      entityId: id,
    });
    return sendJson(reply, `donnees-compte-${day(new Date())}`, data);
  });

  /** Données d'un ouvrier : fiche, chantiers, pointages, paies. */
  app.get('/workers/:id/export', authenticated, async (request, reply) => {
    const auth = getAuth(request);
    if (!canExportWorkerData(auth.role)) throw forbidden();
    const { id } = idParams.parse(request.params);
    const showAmounts = canSeeAmounts(auth.role);

    const worker = await prisma.worker.findFirst({
      where: { id, companyId: auth.companyId },
      select: {
        id: true,
        name: true,
        phone: true,
        trade: true,
        payType: true,
        dailyRate: true,
        informedAt: true,
        createdAt: true,
        updatedAt: true,
        deletedAt: true,
        anonymizedAt: true,
      },
    });
    if (!worker) throw notFound();

    const [assignments, attendances, payLines, advances, company] = await Promise.all([
      prisma.projectWorker.findMany({
        where: { workerId: id, companyId: auth.companyId },
        select: { createdAt: true, deletedAt: true, project: { select: { name: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.attendance.findMany({
        where: { workerId: id, companyId: auth.companyId, deletedAt: null },
        select: {
          date: true,
          status: true,
          overtimeHours: true,
          nightHours: true,
          lateMinutes: true,
          validatedAt: true,
          project: { select: { name: true } },
        },
        orderBy: { date: 'asc' },
      }),
      showAmounts
        ? prisma.payLine.findMany({
            where: { workerId: id, companyId: auth.companyId, deletedAt: null },
            select: {
              daysWorked: true,
              overtimeHours: true,
              dailyRate: true,
              gross: true,
              advancesDeducted: true,
              net: true,
              payPeriod: {
                select: {
                  startDate: true,
                  endDate: true,
                  status: true,
                  project: { select: { name: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      showAmounts
        ? prisma.advance.findMany({
            where: { workerId: id, companyId: auth.companyId, deletedAt: null },
            select: { date: true, amount: true, reason: true },
            orderBy: { date: 'asc' },
          })
        : Promise.resolve([]),
      prisma.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { name: true } }),
    ]);

    await audit(prisma, {
      companyId: auth.companyId,
      userId: auth.userId,
      action: 'privacy.worker_exported',
      entity: 'worker',
      entityId: id,
    });

    return sendJson(reply, `donnees-ouvrier-${day(new Date())}`, {
      exportedAt: new Date(),
      kind: 'ouvrier',
      company: company.name,
      worker: {
        ...worker,
        informedAt: worker.informedAt ? day(worker.informedAt) : null,
        ...(showAmounts ? {} : { dailyRate: undefined }),
      },
      projects: assignments.map((a) => ({
        project: a.project.name,
        assignedAt: a.createdAt,
        removedAt: a.deletedAt,
      })),
      attendances: attendances.map(({ project, date, ...rest }) => ({
        project: project.name,
        date: day(date),
        ...rest,
      })),
      payLines: payLines.map(({ payPeriod, ...rest }) => ({
        project: payPeriod.project.name,
        from: day(payPeriod.startDate),
        to: day(payPeriod.endDate),
        periodStatus: payPeriod.status,
        ...rest,
      })),
      advances: advances.map((a) => ({ ...a, date: day(a.date) })),
    });
  });

  /**
   * Efface les données personnelles d'un ouvrier (patron).
   *
   * Refusé tant qu'il reste des pointages non validés : ils pèsent encore sur une paie en
   * cours, il faut d'abord les valider ou les supprimer.
   */
  app.post('/workers/:id/erase', ownerOnly, async (request): Promise<EraseResponse> => {
    const auth = getAuth(request);
    if (!canErasePersonalData(auth.role)) throw forbidden();
    const { id } = idParams.parse(request.params);

    await prisma.$transaction(
      async (tx) => {
        await lockCompany(tx, auth.companyId);
        const worker = await tx.worker.findFirst({ where: { id, companyId: auth.companyId } });
        if (!worker) throw notFound();
        if (worker.anonymizedAt) return;

        const open = await tx.attendance.count({
          where: { workerId: id, companyId: auth.companyId, deletedAt: null, validatedAt: null },
        });
        if (open > 0) {
          throw new AppError(409, 'open_attendance', `${open} pointage(s) non validé(s)`);
        }

        const now = new Date();
        // Nouveau numéro de synchro : les téléphones reçoivent le nom effacé et la suppression.
        await tx.worker.update({
          where: { id },
          data: {
            name: anonymizedWorkerName(id),
            phone: null,
            informedAt: null,
            anonymizedAt: now,
            deletedAt: worker.deletedAt ?? now,
            updatedAt: now,
            serverSeq: await nextSeq(tx, auth.companyId),
          },
        });
        const links = await tx.projectWorker.findMany({
          where: { workerId: id, companyId: auth.companyId, deletedAt: null },
          select: { id: true },
        });
        for (const link of links) {
          await tx.projectWorker.update({
            where: { id: link.id },
            data: { deletedAt: now, updatedAt: now, serverSeq: await nextSeq(tx, auth.companyId) },
          });
        }
        // Le motif d'une avance est un texte libre : il peut parler de la personne.
        await tx.advance.updateMany({
          where: { workerId: id, companyId: auth.companyId },
          data: { reason: null, updatedAt: now },
        });
        await scrubWorkerCopies(tx, auth.companyId, id);
        await audit(tx, {
          companyId: auth.companyId,
          userId: auth.userId,
          action: 'privacy.worker_erased',
          entity: 'worker',
          entityId: id,
        });
      },
      { timeout: 30_000, maxWait: 15_000 },
    );
    return { erased: true };
  });

  /**
   * Efface les données personnelles d'un compte (patron). Le patron ne s'efface pas
   * lui-même : sans patron, l'entreprise n'a plus de responsable (fermeture : hors application).
   */
  app.post('/users/:id/erase', ownerOnly, async (request): Promise<EraseResponse> => {
    const auth = getAuth(request);
    const { id } = idParams.parse(request.params);
    if (id === auth.userId) throw badRequest('cannot_erase_self');

    await prisma.$transaction(
      async (tx) => {
        await lockCompany(tx, auth.companyId);
        const user = await tx.user.findFirst({ where: { id, companyId: auth.companyId } });
        if (!user) throw notFound();
        if (user.anonymizedAt) return;

        const now = new Date();
        await tx.user.update({
          where: { id },
          data: {
            name: ANONYMIZED_USER_NAME,
            // Le nom d'utilisateur et le numéro sont uniques : ils sont libérés.
            username: `efface-${id}`,
            phone: `efface-${id}`,
            email: null,
            // Empreinte d'un secret jeté : plus aucun mot de passe ne correspond.
            passwordHash: `!efface-${randomToken()}`,
            active: false,
            anonymizedAt: now,
            deletedAt: user.deletedAt ?? now,
            updatedAt: now,
          },
        });
        await tx.refreshToken.deleteMany({ where: { userId: id } });
        await tx.passwordReset.deleteMany({ where: { userId: id } });
        const memberships = await tx.projectMember.findMany({
          where: { userId: id, companyId: auth.companyId, deletedAt: null },
          select: { id: true },
        });
        for (const m of memberships) {
          await tx.projectMember.update({
            where: { id: m.id },
            data: { deletedAt: now, updatedAt: now, serverSeq: await nextSeq(tx, auth.companyId) },
          });
        }
        await audit(tx, {
          companyId: auth.companyId,
          userId: auth.userId,
          action: 'privacy.user_erased',
          entity: 'user',
          entityId: id,
        });
      },
      { timeout: 30_000, maxWait: 15_000 },
    );
    return { erased: true };
  });
}

/**
 * Retire les copies des données d'un ouvrier : contenu des saisies reçues des téléphones
 * (registre de synchronisation) et valeurs « avant / après » du journal d'audit.
 * Les lignes restent (qui a fait quoi, quand), sans les valeurs.
 * (Le journal ne contient jamais le nom ni le numéro d'un compte : rien à retirer pour eux.)
 */
async function scrubWorkerCopies(
  tx: Prisma.TransactionClient,
  companyId: string,
  workerId: string,
): Promise<void> {
  await tx.syncMutation.updateMany({
    where: { companyId, entity: 'worker', entityId: workerId },
    data: { payload: { erased: true } },
  });
  await tx.auditLog.updateMany({
    where: { companyId, entity: 'worker', entityId: workerId },
    data: { before: { erased: true }, after: { erased: true } },
  });
}
