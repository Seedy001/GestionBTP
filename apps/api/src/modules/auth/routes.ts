import {
  type AuthResponse,
  type SessionCompany,
  type SessionUser,
  OTP_MAX_ATTEMPTS,
  OTP_TTL_MINUTES,
  loginRequestSchema,
  normalizePhone,
  passwordForgotRequestSchema,
  passwordResetRequestSchema,
  refreshRequestSchema,
  registerRequestSchema,
  uuidv7,
} from '@chantier/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from '../../db';
import { audit } from '../../lib/audit';
import {
  clearSessionCookie,
  readCookie,
  SESSION_COOKIE,
  setSessionCookie,
} from '../../lib/cookies';
import { hmac, numericCode, randomToken, sameHash, sha256 } from '../../lib/crypto';
import { AppError, badRequest, conflict, forbidden, unauthorized } from '../../lib/errors';
import { hashPassword, verifyDummyPassword, verifyPassword } from '../../lib/passwords';
import { signAccessToken } from '../../lib/tokens';
import { readPayrollRules } from '../../lib/payroll-rules';
import { getAuth } from '../../plugins/auth';

interface UserRecord {
  id: string;
  companyId: string;
  name: string;
  phone: string;
  role: SessionUser['role'];
  privacyNoticeVersion?: string | null;
}

interface CompanyRecord {
  id: string;
  name: string;
  currency: string;
  vatRate: { toNumber(): number };
  retentionRate: { toNumber(): number };
  advanceRate: { toNumber(): number };
  payrollRules: unknown;
  hoursPerDay: { toNumber(): number };
  payPeriodDays: number;
  budgetAlertThreshold: { toNumber(): number };
}

export function toSessionUser(user: UserRecord): SessionUser {
  return {
    id: user.id,
    name: user.name,
    phone: user.phone,
    role: user.role,
    privacyNoticeVersion: user.privacyNoticeVersion ?? null,
  };
}

export function toSessionCompany(company: CompanyRecord): SessionCompany {
  return {
    id: company.id,
    name: company.name,
    settings: {
      currency: 'XOF',
      vatRate: company.vatRate.toNumber(),
      retentionRate: company.retentionRate.toNumber(),
      advanceRate: company.advanceRate.toNumber(),
      payroll: readPayrollRules(company.payrollRules),
      hoursPerDay: company.hoursPerDay.toNumber(),
      payPeriodDays: company.payPeriodDays,
      budgetAlertThreshold: company.budgetAlertThreshold.toNumber(),
    },
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export async function authRoutes(app: FastifyInstance): Promise<void> {
  const { prisma, env } = app;

  const refreshExpiry = () => new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * DAY_MS);

  const secureCookie = env.NODE_ENV === 'production';
  const cookieMaxAge = env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60;

  /** Pose le jeton de rafraîchissement en cookie httpOnly : il n'apparaît jamais dans le corps. */
  const giveSessionCookie = (reply: FastifyReply, token: string) =>
    setSessionCookie(reply, token, { maxAgeSeconds: cookieMaxAge, secure: secureCookie });

  /**
   * Jeton de rafraîchissement présenté : le cookie httpOnly, ou, pour la transition, le corps de
   * la requête (téléphones restés sur une version qui le gardait en mémoire locale).
   */
  const presentedRefreshToken = (request: FastifyRequest): string | null =>
    readCookie(request, SESSION_COOKIE) || bodyField(request, 'refreshToken');

  /** Ouvre une session pour un appareil : une seule session active par (utilisateur, appareil). */
  async function openSession(
    db: Db,
    user: UserRecord,
    company: CompanyRecord,
    deviceId: string,
  ): Promise<{ response: AuthResponse; refreshToken: string }> {
    await db.refreshToken.updateMany({
      where: { userId: user.id, deviceId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const refreshToken = randomToken();
    const sessionId = uuidv7();
    await db.refreshToken.create({
      data: {
        id: sessionId,
        companyId: user.companyId,
        userId: user.id,
        tokenHash: sha256(refreshToken),
        deviceId,
        expiresAt: refreshExpiry(),
      },
    });
    const response: AuthResponse = {
      accessToken: await signAccessToken(
        { userId: user.id, companyId: user.companyId, sessionId },
        env.JWT_SECRET,
        env.ACCESS_TOKEN_TTL_SECONDS,
      ),
      expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
      user: toSessionUser(user),
      company: toSessionCompany(company),
    };
    return { response, refreshToken };
  }

  // Limites strictes sur les routes sensibles (anti force brute).
  // Plusieurs téléphones d'un chantier peuvent partager la même adresse IP (réseau mobile de
  // l'opérateur, partage de connexion) : on ne limite donc pas seulement par adresse IP.
  const bodyField = (request: FastifyRequest, field: string): string | null => {
    const value = (request.body as Record<string, unknown> | null | undefined)?.[field];
    return typeof value === 'string' && value.length > 0 && value.length <= 512 ? value : null;
  };

  /** Inscription : par adresse IP. */
  const strictLimit = {
    config: { rateLimit: { max: app.loginRateLimit, timeWindow: '1 minute' } },
  };

  /** Connexion : par numéro ET adresse IP (deux personnes derrière la même IP ne se gênent pas). */
  const loginLimit = {
    config: {
      rateLimit: {
        max: app.loginRateLimit,
        timeWindow: '1 minute',
        // Après lecture du corps de la requête, pour connaître le numéro.
        hook: 'preHandler' as const,
        keyGenerator: (request: FastifyRequest) =>
          `login:${normalizePhone(bodyField(request, 'phone') ?? '')}:${request.ip}`,
      },
    },
  };

  /** Renouvellement de session : par jeton (donc par appareil), quelle que soit l'adresse IP. */
  const refreshLimit = {
    config: {
      rateLimit: {
        max: app.loginRateLimit,
        timeWindow: '1 minute',
        hook: 'preHandler' as const,
        keyGenerator: (request: FastifyRequest) => {
          const token = presentedRefreshToken(request);
          return token ? `refresh:${sha256(token)}` : `refresh-ip:${request.ip}`;
        },
      },
    },
  };

  /** Création d'une entreprise et de son compte patron. Désactivable par ALLOW_REGISTRATION. */
  app.post('/register', strictLimit, async (request, reply) => {
    if (!env.ALLOW_REGISTRATION) throw forbidden('registration_disabled');
    const body = registerRequestSchema.parse(request.body);

    const existing = await prisma.user.findUnique({ where: { phone: body.phone } });
    if (existing) throw conflict('phone_taken');

    const passwordHash = await hashPassword(body.password);
    const session = await prisma.$transaction(async (tx) => {
      const company = await tx.company.create({
        data: { id: uuidv7(), name: body.companyName },
      });
      await tx.syncState.create({ data: { companyId: company.id } });
      const user = await tx.user.create({
        data: {
          id: uuidv7(),
          companyId: company.id,
          name: body.ownerName,
          phone: body.phone,
          passwordHash,
          role: 'owner',
        },
      });
      await audit(tx, {
        companyId: company.id,
        userId: user.id,
        action: 'company.registered',
        entity: 'company',
        entityId: company.id,
        deviceId: body.deviceId,
      });
      return openSession(tx, user, company, body.deviceId);
    });
    giveSessionCookie(reply, session.refreshToken);
    return reply.status(201).send(session.response);
  });

  app.post('/login', loginLimit, async (request, reply) => {
    const body = loginRequestSchema.parse(request.body);

    const user = await prisma.user.findUnique({
      where: { phone: body.phone },
      include: { company: true },
    });
    const usable = user && user.active && !user.deletedAt && !user.company.deletedAt;
    const passwordOk = usable
      ? await verifyPassword(user.passwordHash, body.password)
      : await verifyDummyPassword(body.password);

    // Même réponse que le numéro soit inconnu, le compte désactivé ou le mot de passe faux.
    if (!usable || !passwordOk) throw unauthorized('invalid_credentials');

    const session = await openSession(prisma, user, user.company, body.deviceId);
    giveSessionCookie(reply, session.refreshToken);
    return session.response;
  });

  /**
   * Renouvelle le jeton d'accès. Le jeton de rafraîchissement n'est PAS remplacé (voir schéma) :
   * son expiration est simplement repoussée.
   */
  app.post('/refresh', refreshLimit, async (request, reply) => {
    const body = refreshRequestSchema.parse(request.body);
    const refreshToken = presentedRefreshToken(request);
    if (!refreshToken) throw unauthorized('session_expired');

    const session = await prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
      include: { user: { include: { company: true } } },
    });
    const valid =
      session &&
      !session.revokedAt &&
      session.expiresAt > new Date() &&
      session.deviceId === body.deviceId &&
      session.user.active &&
      !session.user.deletedAt &&
      // Comme à la connexion : une entreprise supprimée n'a plus accès.
      !session.user.company.deletedAt;
    if (!valid) {
      clearSessionCookie(reply, secureCookie);
      throw unauthorized('session_expired');
    }

    await prisma.refreshToken.update({
      where: { id: session.id },
      data: { expiresAt: refreshExpiry(), lastUsedAt: new Date() },
    });

    const { user } = session;
    const response: AuthResponse = {
      accessToken: await signAccessToken(
        { userId: user.id, companyId: user.companyId, sessionId: session.id },
        env.JWT_SECRET,
        env.ACCESS_TOKEN_TTL_SECONDS,
      ),
      expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
      user: toSessionUser(user),
      company: toSessionCompany(user.company),
    };
    // Repose le cookie : son expiration suit celle, glissante, de la session.
    giveSessionCookie(reply, refreshToken);
    return response;
  });

  app.post('/logout', async (request, reply) => {
    const refreshToken = presentedRefreshToken(request);
    if (refreshToken) {
      await prisma.refreshToken.updateMany({
        where: { tokenHash: sha256(refreshToken), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    clearSessionCookie(reply, secureCookie);
    return reply.status(204).send();
  });

  app.get('/me', { preHandler: app.authenticate }, async (request) => {
    const auth = getAuth(request);
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      include: { company: true },
    });
    return { user: toSessionUser(user), company: toSessionCompany(user.company) };
  });

  // -------------------------------------------------------------------------
  // Mot de passe oublié : code à usage unique par SMS ou WhatsApp
  // -------------------------------------------------------------------------

  /** Par numéro ET adresse IP, comme la connexion. */
  const otpLimit = (max: number) => ({
    config: {
      rateLimit: {
        max: Math.min(app.loginRateLimit, max),
        timeWindow: '1 minute',
        hook: 'preHandler' as const,
        keyGenerator: (request: FastifyRequest) =>
          `otp:${request.url}:${normalizePhone(bodyField(request, 'phone') ?? '')}:${request.ip}`,
      },
    },
  });

  /** Pas plus d'un code par minute et de 5 codes par heure pour un même compte. */
  const RESEND_DELAY_MS = 60_000;
  const MAX_CODES_PER_HOUR = 5;
  const codeHash = (resetId: string, code: string) => hmac(`${resetId}:${code}`, env.JWT_SECRET);

  /**
   * Demande d'un code. La réponse est TOUJOURS la même, que le numéro ait un compte ou non
   * (on ne révèle pas quels numéros sont inscrits). Rien n'est envoyé si aucun fournisseur
   * n'est configuré : le patron remet alors le mot de passe depuis l'écran Comptes.
   */
  app.post('/password/forgot', otpLimit(5), async (request, reply) => {
    const body = passwordForgotRequestSchema.parse(request.body);
    if (!app.otpSender.available) throw new AppError(503, 'otp_unavailable');

    const user = await prisma.user.findUnique({ where: { phone: body.phone } });
    if (user && user.active && !user.deletedAt) {
      const now = Date.now();
      const recent = await prisma.passwordReset.findMany({
        where: { userId: user.id, createdAt: { gte: new Date(now - 3_600_000) } },
        orderBy: { createdAt: 'desc' },
      });
      const tooSoon = recent[0] && now - recent[0].createdAt.getTime() < RESEND_DELAY_MS;
      if (!tooSoon && recent.length < MAX_CODES_PER_HOUR) {
        const code = numericCode();
        const id = uuidv7();
        await prisma.$transaction(async (tx) => {
          // Un seul code valable à la fois : les précédents sont annulés.
          await tx.passwordReset.updateMany({
            where: { userId: user.id, usedAt: null },
            data: { usedAt: new Date() },
          });
          await tx.passwordReset.create({
            data: {
              id,
              companyId: user.companyId,
              userId: user.id,
              codeHash: codeHash(id, code),
              channel: body.channel,
              expiresAt: new Date(now + OTP_TTL_MINUTES * 60_000),
            },
          });
          // Jamais le code dans le journal : seulement le canal.
          await audit(tx, {
            companyId: user.companyId,
            userId: user.id,
            action: 'password.reset_requested',
            entity: 'user',
            entityId: user.id,
            after: { channel: body.channel },
          });
        });
        try {
          await app.otpSender.send(user.phone, body.channel, code);
        } catch (error) {
          request.log.error({ err: error }, 'Échec d’envoi du code');
          throw new AppError(503, 'otp_unavailable');
        }
      }
    }
    return reply.status(202).send({ sent: true, expiresInMinutes: OTP_TTL_MINUTES });
  });

  /** Nouveau mot de passe avec le code reçu. Toutes les sessions du compte sont fermées. */
  app.post('/password/reset', otpLimit(10), async (request) => {
    const body = passwordResetRequestSchema.parse(request.body);
    const user = await prisma.user.findUnique({ where: { phone: body.phone } });
    const reset =
      user && user.active && !user.deletedAt
        ? await prisma.passwordReset.findFirst({
            where: { userId: user.id, usedAt: null, expiresAt: { gt: new Date() } },
            orderBy: { createdAt: 'desc' },
          })
        : null;
    if (!user || !reset) throw badRequest('invalid_code');

    if (!sameHash(reset.codeHash, codeHash(reset.id, body.code))) {
      const attempts = reset.attempts + 1;
      await prisma.$transaction(async (tx) => {
        await tx.passwordReset.update({
          where: { id: reset.id },
          // Trop d'essais : le code ne vaut plus rien, il faut en redemander un.
          data: { attempts, ...(attempts >= OTP_MAX_ATTEMPTS ? { usedAt: new Date() } : {}) },
        });
        if (attempts >= OTP_MAX_ATTEMPTS) {
          await audit(tx, {
            companyId: user.companyId,
            userId: user.id,
            action: 'password.reset_blocked',
            entity: 'user',
            entityId: user.id,
            after: { attempts },
          });
        }
      });
      throw badRequest(attempts >= OTP_MAX_ATTEMPTS ? 'too_many_attempts' : 'invalid_code');
    }

    const passwordHash = await hashPassword(body.password);
    await prisma.$transaction(async (tx) => {
      // Usage unique : la ligne n'est marquée utilisée que si elle ne l'était pas encore.
      const claimed = await tx.passwordReset.updateMany({
        where: { id: reset.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count === 0) throw badRequest('invalid_code');
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, updatedAt: new Date() },
      });
      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await audit(tx, {
        companyId: user.companyId,
        userId: user.id,
        action: 'password.reset',
        entity: 'user',
        entityId: user.id,
        after: { channel: reset.channel },
      });
    });
    return { reset: true };
  });
}
