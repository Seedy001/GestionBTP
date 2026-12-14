import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Le fichier .env vit à la racine du dépôt (partagé par l'API et le frontend).
const rootEnv = new URL('../../.env', import.meta.url);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // Valeur de repli : permet « prisma generate » sans base (CI, installation).
    url: process.env.DATABASE_URL ?? 'postgresql://chantier:chantier@localhost:5432/chantierfacile',
  },
});
