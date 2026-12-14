/**
 * Prépare la base de test : la crée si besoin, puis applique les migrations.
 * Usage : pnpm db:test:prepare
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import pg from 'pg';

const rootEnv = new URL('../../../.env', import.meta.url);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const testUrl =
  process.env.TEST_DATABASE_URL ??
  'postgresql://chantier:chantier@localhost:5432/chantierfacile_test';
const dbName = new URL(testUrl).pathname.slice(1);

if (!/test/i.test(dbName)) {
  // Garde-fou : cette base est vidée à chaque lancement des tests.
  console.error(`Refus : « ${dbName} » ne ressemble pas à une base de test.`);
  process.exit(1);
}

// Connexion à la base d'administration pour créer la base de test si elle n'existe pas.
const adminUrl = new URL(testUrl);
adminUrl.pathname = '/postgres';
const admin = new pg.Client({ connectionString: adminUrl.toString() });
await admin.connect();
const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
if (!rowCount) {
  await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
  console.log(`Base « ${dbName} » créée.`);
}
await admin.end();

const result = spawnSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: testUrl },
  shell: process.platform === 'win32',
});
process.exit(result.status ?? 1);
