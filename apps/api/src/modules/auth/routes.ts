import {
  type AuthResponse,
  type SessionCompany,
  type SessionUser,
  loginRequestSchema,
  normalizePhone,
  logoutRequestSchema,
  refreshRequestSchema,
  registerRequestSchema,
  uuidv7,
} from '@chantier/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Db } from '../../db';
import { audit } from '../../lib/audit';
import { randomToken, sha256 } from '../../lib/crypto';
import { conflict, forbidden, unauthorized } from '../../lib/errors';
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
  return { id: user.id, name: user.name, phone: user.phone, role: user.role };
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

  /** Ouvre une session pour un appareil : une seule session active par (utilisateur, appareil). */
  async function openSession(
    db: Db,
    user: UserRecord,
    company: CompanyRecord,
    deviceId: string,
  ): Promise<AuthResponse> {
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
    return {
      accessToken: await signAccessToken(
        { userId: user.id, companyId: user.companyId, sessionId },
        env.JWT_SECRET,
        env.ACCESS_TOKEN_TTL_SECONDS,
      ),
      refreshToken,
      expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
      user: toSessionUser(user),
      company: toSessionCompany(company),
    };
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
          const token = bodyField(request, 'refreshToken');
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
    return reply.status(201).send(session);
  });

  app.post('/login', loginLimit, async (request) => {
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

    return openSession(prisma, user, user.company, body.deviceId);
  });

  /**
   * Renouvelle le jeton d'accès. Le jeton de rafraîchissement n'est PAS remplacé (voir schéma) :
   * son expiration est simplement repoussée.
   */
  app.post('/refresh', refreshLimit, async (request) => {
    const body = refreshRequestSchema.parse(request.body);

    const session = await prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(body.refreshToken) },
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
    if (!valid) throw unauthorized('session_expired');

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
      refreshToken: body.refreshToken,
      expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
      user: toSessionUser(user),
      company: toSessionCompany(user.company),
    };
    return response;
  });

  app.post('/logout', async (request, reply) => {
    const body = logoutRequestSchema.parse(request.body);
    await prisma.refreshToken.updateMany({
      where: { tokenHash: sha256(body.refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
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
}
