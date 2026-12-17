import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import type { PrismaClient } from './db';
import type { Env } from './env';
import { AppError } from './lib/errors';
import { type ErrorReporter, noopErrorReporter } from './lib/error-reporter';
import { maskUrl } from './lib/log';
import { ConsoleOtpSender, DisabledOtpSender, type OtpSender } from './lib/otp';
import { type PhotoStorage, S3PhotoStorage, s3SettingsFromEnv } from './lib/photo-storage';
import { attendanceRoutes } from './modules/attendance/routes';
import { authRoutes } from './modules/auth/routes';
import { companyRoutes } from './modules/company/routes';
import { exportRoutes } from './modules/exports/routes';
import { operationsRoutes } from './modules/operations/routes';
import { payrollRoutes } from './modules/payroll/routes';
import { clientLinkRoutes, publicClientRoutes } from './modules/client/routes';
import { progressRoutes } from './modules/progress/routes';
import { photoRoutes } from './modules/photos/routes';
import { privacyRoutes } from './modules/privacy/routes';
import { syncRoutes } from './modules/sync/routes';
import { userRoutes } from './modules/users/routes';
import { authPlugin } from './plugins/auth';

export interface AppOptions {
  env: Env;
  prisma: PrismaClient;
  /** Nombre de tentatives de connexion par minute et par adresse IP. */
  loginRateLimit?: number;
  /** Envoi des codes « mot de passe oublié » (les tests passent un envoi en mémoire). */
  otpSender?: OtpSender;
  /** Suivi des erreurs (Sentry) ; par défaut, journaux seulement. */
  errorReporter?: ErrorReporter;
  /**
   * Stockage des fichiers de photos. Par défaut : S3 d'après l'environnement, ou aucun (les
   * envois de fichiers sont alors refusés, les fiches restent synchronisées).
   */
  photoStorage?: PhotoStorage | null;
}

declare module 'fastify' {
  interface FastifyInstance {
    prisma: PrismaClient;
    env: Env;
    loginRateLimit: number;
    otpSender: OtpSender;
    errorReporter: ErrorReporter;
  }
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const { env, prisma } = options;

  const app = Fastify({
    logger:
      env.NODE_ENV === 'test'
        ? false
        : {
            level: env.LOG_LEVEL,
            // Jamais de donnée sensible dans les logs : les en-têtes d'authentification sont masqués
            // et Fastify ne journalise pas le corps des requêtes.
            redact: ['req.headers.authorization', 'req.headers.cookie'],
            // Le jeton des liens du client (étape 7) est masqué dans l'adresse journalisée.
            serializers: {
              req: (request: { method: string; url: string; hostname?: string; ip?: string }) => ({
                method: request.method,
                url: maskUrl(request.url),
                hostname: request.hostname,
                remoteAddress: request.ip,
              }),
            },
            ...(env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : {}),
          },
    // Derrière un proxy (HTTPS terminé en amont) : nécessaire pour limiter par adresse IP réelle.
    trustProxy: true,
    bodyLimit: 1024 * 1024,
  });

  app.decorate('prisma', prisma);
  app.decorate('env', env);
  app.decorate('loginRateLimit', options.loginRateLimit ?? 10);
  app.decorate('errorReporter', options.errorReporter ?? noopErrorReporter);
  app.decorate(
    'otpSender',
    options.otpSender ??
      (env.OTP_PROVIDER === 'console' ? new ConsoleOtpSender(app.log) : new DisabledOtpSender()),
  );

  // L'API ne sert que du JSON et des fichiers : elle n'a besoin d'aucune ressource, et rien ne
  // doit l'afficher dans un cadre. La politique de l'application web est posée au build (Vite).
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
  });
  await app.register(cors, {
    origin: env.CORS_ORIGINS,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    // Le cookie de session doit pouvoir voyager si l'API est sur une autre origine en développement.
    credentials: true,
  });
  await app.register(rateLimit, {
    max: 600,
    timeWindow: '1 minute',
    errorResponseBuilder: () => new AppError(429, 'rate_limited'),
  });

  // Format d'erreur unique : { error: { code, message? } }.
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply
        .status(error.statusCode)
        .send({ error: { code: error.code, message: error.message } });
    }
    if (error instanceof ZodError) {
      const message = error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      // Règle du mot de passe ou du nom d'utilisateur : code précis, traduit par l'application.
      const precise = error.issues.find((i) => /^(password_|invalid_username$)/.test(i.message));
      return reply.status(400).send({ error: { code: precise?.message ?? 'validation', message } });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.status(status).send({ error: { code: 'bad_request' } });
    }
    request.log.error({ err: error }, 'Erreur interne');
    app.errorReporter.serverError(error, {
      method: request.method,
      route: request.routeOptions.url,
      role: request.auth?.role,
      companyId: request.auth?.companyId,
    });
    return reply.status(500).send({ error: { code: 'internal' } });
  });

  app.setNotFoundHandler((_request, reply) =>
    reply.status(404).send({ error: { code: 'not_found' } }),
  );

  // Appelée toutes les 15 secondes par Docker et par la surveillance : pas dans les journaux.
  app.get('/health', { logLevel: 'warn' }, async () => {
    await prisma.$queryRaw`SELECT 1`;
    return { status: 'ok' };
  });

  await app.register(authPlugin);
  await app.register(authRoutes, { prefix: '/auth' });
  await app.register(userRoutes, { prefix: '/users' });
  await app.register(syncRoutes, { prefix: '/sync' });
  await app.register(attendanceRoutes, { prefix: '/attendance' });
  await app.register(companyRoutes, { prefix: '/company' });
  await app.register(payrollRoutes, { prefix: '/payroll' });
  const s3 = s3SettingsFromEnv(env);
  const photoStorage =
    options.photoStorage !== undefined ? options.photoStorage : s3 ? new S3PhotoStorage(s3) : null;
  await app.register(exportRoutes, { prefix: '/exports', storage: photoStorage });
  await app.register(privacyRoutes, { prefix: '/privacy' });
  await app.register(photoRoutes, { prefix: '/photos', storage: photoStorage });
  await app.register(progressRoutes, { prefix: '/progress' });
  await app.register(clientLinkRoutes, { prefix: '/client-links' });
  await app.register(publicClientRoutes, { prefix: '/public/client', storage: photoStorage });
  await app.register(operationsRoutes);

  return app;
}
