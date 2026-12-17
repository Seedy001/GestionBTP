import {
  type UserSummary,
  createUserRequestSchema,
  passwordProblem,
  updateUserRequestSchema,
  uuidv7,
} from '@chantier/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../../lib/audit';
import { badRequest, notFound } from '../../lib/errors';
import { hashPassword } from '../../lib/passwords';
import { getAuth, requireRole } from '../../plugins/auth';
import { assertAccountFree } from '../auth/routes';

const idParams = z.object({ id: z.uuid() });

/**
 * Gestion des comptes de l'entreprise — réservée au patron (owner).
 * Seule exception : le conducteur de travaux (manager) peut LIRE la liste, pour affecter les
 * chefs de chantier à ses chantiers. Il ne crée ni ne modifie aucun compte.
 * Ces routes sont « en ligne uniquement » : on ne crée pas un compte sans réseau.
 */
export async function userRoutes(app: FastifyInstance): Promise<void> {
  const { prisma } = app;
  const ownerOnly = { preHandler: [app.authenticate, requireRole('owner')] };
  const ownerOrManager = { preHandler: [app.authenticate, requireRole('owner', 'manager')] };

  const toSummary = (u: {
    id: string;
    name: string;
    username: string;
    phone: string;
    email: string | null;
    role: UserSummary['role'];
    active: boolean;
    lockedUntil: Date | null;
  }): UserSummary => ({
    id: u.id,
    name: u.name,
    username: u.username,
    phone: u.phone,
    email: u.email,
    role: u.role,
    active: u.active,
    lockedUntil: u.lockedUntil && u.lockedUntil > new Date() ? u.lockedUntil.toISOString() : null,
  });

  app.get('/', ownerOrManager, async (request) => {
    const auth = getAuth(request);
    const users = await prisma.user.findMany({
      where: { companyId: auth.companyId, deletedAt: null },
      orderBy: { name: 'asc' },
    });
    return { users: users.map(toSummary) };
  });

  app.post('/', ownerOnly, async (request, reply) => {
    const auth = getAuth(request);
    const body = createUserRequestSchema.parse(request.body);

    const problem = passwordProblem(body.password, body);
    if (problem) throw badRequest(problem);
    await assertAccountFree(prisma, body);

    const passwordHash = await hashPassword(body.password);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          id: uuidv7(),
          companyId: auth.companyId,
          name: body.name,
          username: body.username,
          phone: body.phone,
          email: body.email ?? null,
          passwordHash,
          role: body.role,
          createdBy: auth.userId,
        },
      });
      await audit(tx, {
        companyId: auth.companyId,
        userId: auth.userId,
        action: 'user.created',
        entity: 'user',
        entityId: created.id,
        after: { role: created.role },
      });
      return created;
    });
    return reply.status(201).send({ user: toSummary(user) });
  });

  app.patch('/:id', ownerOnly, async (request) => {
    const auth = getAuth(request);
    const { id } = idParams.parse(request.params);
    const body = updateUserRequestSchema.parse(request.body);

    // Isolation : on ne trouve que les comptes de sa propre entreprise.
    const target = await prisma.user.findFirst({
      where: { id, companyId: auth.companyId, deletedAt: null },
    });
    if (!target) throw notFound();

    // Garde-fou : le patron ne peut pas se retirer ses propres droits (entreprise sans patron).
    if (
      target.id === auth.userId &&
      (body.active === false || (body.role && body.role !== 'owner'))
    ) {
      throw badRequest('cannot_demote_self');
    }

    if (body.username && body.username !== target.username) {
      await assertAccountFree(prisma, { username: body.username, phone: target.phone }, target.id);
    }
    if (body.password) {
      const problem = passwordProblem(body.password, {
        username: body.username ?? target.username,
        phone: target.phone,
      });
      if (problem) throw badRequest(problem);
    }

    const passwordHash = body.password ? await hashPassword(body.password) : undefined;
    const mustRevoke = body.active === false || passwordHash !== undefined;

    const user = await prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id },
        data: {
          name: body.name,
          username: body.username,
          role: body.role,
          active: body.active,
          passwordHash,
          // Un nouveau mot de passe donné par le patron lève le blocage pour mots de passe faux.
          ...(passwordHash ? { failedLogins: 0, lockedUntil: null } : {}),
          updatedAt: new Date(),
        },
      });
      // Désactivation ou changement de mot de passe : toutes les sessions sont fermées.
      if (mustRevoke) {
        await tx.refreshToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await audit(tx, {
        companyId: auth.companyId,
        userId: auth.userId,
        action: 'user.updated',
        entity: 'user',
        entityId: id,
        // Jamais le mot de passe : seulement le fait qu'il a changé.
        before: { role: target.role, active: target.active, username: target.username },
        after: {
          role: updated.role,
          active: updated.active,
          username: updated.username,
          passwordChanged: !!passwordHash,
        },
      });
      return updated;
    });
    return { user: toSummary(user) };
  });

  /** Déconnexion à distance : ferme toutes les sessions d'un utilisateur (téléphone perdu ou volé). */
  app.post('/:id/revoke-sessions', ownerOnly, async (request) => {
    const auth = getAuth(request);
    const { id } = idParams.parse(request.params);

    const target = await prisma.user.findFirst({
      where: { id, companyId: auth.companyId, deletedAt: null },
    });
    if (!target) throw notFound();

    const revoked = await prisma.$transaction(async (tx) => {
      const result = await tx.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await audit(tx, {
        companyId: auth.companyId,
        userId: auth.userId,
        action: 'user.sessions_revoked',
        entity: 'user',
        entityId: id,
        after: { revoked: result.count },
      });
      return result.count;
    });
    return { revoked };
  });
}
