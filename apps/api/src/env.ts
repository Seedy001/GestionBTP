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
  FIELD_ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, {
    message: 'FIELD_ENCRYPTION_KEY doit contenir 32 octets encodés en base64',
  }),
  ALLOW_REGISTRATION: booleanString.default(false),
  /** Envoi des codes « mot de passe oublié » : `console` (dév.) ou `disabled`. Voir lib/otp.ts. */
  OTP_PROVIDER: z.enum(['console', 'disabled']).default('console'),
});

export type Env = z.infer<typeof envSchema>;

const INSECURE_DEFAULTS = [
  'change-me-change-me-change-me-change-me',
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
];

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
    if (
      INSECURE_DEFAULTS.includes(env.JWT_SECRET) ||
      INSECURE_DEFAULTS.includes(env.FIELD_ENCRYPTION_KEY)
    ) {
      throw new Error(
        'Secrets d’exemple détectés : définir JWT_SECRET et FIELD_ENCRYPTION_KEY avant la mise en production.',
      );
    }
    // Les codes écrits dans les journaux ne protègent rien : interdit en production.
    if (env.OTP_PROVIDER === 'console') {
      throw new Error(
        'OTP_PROVIDER=console est réservé au développement : choisir un fournisseur SMS/WhatsApp ou OTP_PROVIDER=disabled.',
      );
    }
  }
  return env;
}
