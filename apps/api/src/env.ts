import { existsSync } from 'node:fs';
import { z } from 'zod';

// Le fichier .env vit à la racine du dépôt. En production (Docker), les variables sont
// injectées par l'environnement et ce fichier n'existe pas.
const rootEnv = new URL('../../../.env', import.meta.url);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1),
  TEST_DATABASE_URL: z.string().min(1).optional(),
  API_HOST: z.string().default('0.0.0.0'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173,http://localhost:4173')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET doit faire au moins 32 caractères'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).default(30),
  ALLOW_REGISTRATION: booleanString.default(false),
  /** Envoi des codes « mot de passe oublié » : `console` (dév.) ou `disabled`. Voir lib/otp.ts. */
  OTP_PROVIDER: z.enum(['console', 'disabled']).default('console'),
  /** Suivi des erreurs (Sentry ou GlitchTip). Vide : erreurs dans les journaux seulement. */
  SENTRY_DSN: z
    .url()
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /** Nom de l'environnement dans le suivi des erreurs (production, recette…). */
  SENTRY_ENVIRONMENT: z.string().default('production'),
  /** Version déployée (commit), écrite par le déploiement. */
  APP_RELEASE: z.string().default('dev'),
  /**
   * Stockage des photos, compatible S3 (stockage objet de l'hébergeur ou serveur S3 local).
   * Sans S3_BUCKET + clés, l'envoi des photos est refusé (503) ; obligatoire en production.
   */
  S3_ENDPOINT: z
    .url()
    .optional()
    .or(z.literal('').transform(() => undefined)),
  S3_REGION: z.string().min(1).default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: booleanString.default(true),
});

export type Env = z.infer<typeof envSchema>;

const INSECURE_DEFAULTS = ['change-me-change-me-change-me-change-me'];
const INSECURE_S3_SECRETS = ['minioadmin', 'photos-dev-secret'];

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Configuration invalide (voir .env.example) :\n${details}`);
  }
  const env = parsed.data;

  // Les tests tournent sur une base dédiée, vidée à chaque exécution.
  if (env.NODE_ENV === 'test') {
    if (!env.TEST_DATABASE_URL) {
      throw new Error('TEST_DATABASE_URL est requis pour lancer les tests (voir .env.example).');
    }
    env.DATABASE_URL = env.TEST_DATABASE_URL;
  }

  // Garde-fou : refuser de démarrer en production avec les secrets d'exemple.
  if (env.NODE_ENV === 'production') {
    if (INSECURE_DEFAULTS.includes(env.JWT_SECRET)) {
      throw new Error('Secret d’exemple détecté : définir JWT_SECRET avant la mise en production.');
    }
    // N'importe qui pourrait créer une entreprise : en production, l'exploitant les crée avec
    // la commande company:create (voir docs/EXPLOITATION.md).
    if (env.ALLOW_REGISTRATION) {
      throw new Error(
        'ALLOW_REGISTRATION=true est interdit en production : créer les entreprises avec la commande company:create.',
      );
    }
    // Les codes écrits dans les journaux ne protègent rien : interdit en production.
    if (env.OTP_PROVIDER === 'console') {
      throw new Error(
        'OTP_PROVIDER=console est réservé au développement : choisir un fournisseur SMS/WhatsApp ou OTP_PROVIDER=disabled.',
      );
    }
    // Les photos de chantier sont une donnée de l'application : pas de production sans stockage.
    if (!env.S3_BUCKET || !env.S3_ACCESS_KEY || !env.S3_SECRET_KEY) {
      throw new Error(
        'Stockage des photos manquant : définir S3_BUCKET, S3_ACCESS_KEY et S3_SECRET_KEY (voir docs/EXPLOITATION.md).',
      );
    }
    if (INSECURE_S3_SECRETS.includes(env.S3_SECRET_KEY)) {
      throw new Error(
        'Secret d’exemple détecté : définir S3_SECRET_KEY avant la mise en production.',
      );
    }
  }
  return env;
}
