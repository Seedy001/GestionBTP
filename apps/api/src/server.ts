import { buildApp } from './app';
import { createPrisma } from './db';
import { loadEnv } from './env';
import { createSentryReporter } from './lib/error-reporter';

const env = loadEnv();
const prisma = createPrisma(env.DATABASE_URL);
const errorReporter = env.SENTRY_DSN
  ? createSentryReporter({
      dsn: env.SENTRY_DSN,
      environment: env.SENTRY_ENVIRONMENT,
      release: env.APP_RELEASE,
    })
  : undefined;
const app = await buildApp({ env, prisma, errorReporter });

// Arrêt propre : on laisse les requêtes en cours se terminer (important pendant une synchro).
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'Arrêt en cours');
    void app
      .close()
      .then(() => prisma.$disconnect())
      .then(() => app.errorReporter.flush())
      .then(() => process.exit(0));
  });
}

try {
  await app.listen({ host: env.API_HOST, port: env.API_PORT });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
