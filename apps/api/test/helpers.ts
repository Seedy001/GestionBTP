import {
  type AuthResponse,
  type Mutation,
  type MutationOp,
  type PullResponse,
  type PushResponse,
  type Role,
  type SyncEntity,
  uuidv7,
} from '@chantier/shared';
import type { FastifyInstance } from 'fastify';
import supertest from 'supertest';
import { buildApp } from '../src/app';
import { type PrismaClient, createPrisma } from '../src/db';
import { type Env, loadEnv } from '../src/env';
import type { ErrorReporter } from '../src/lib/error-reporter';
import type { OtpSender } from '../src/lib/otp';
import { MemoryPhotoStorage, type PhotoStorage } from '../src/lib/photo-storage';

export interface TestContext {
  app: FastifyInstance;
  prisma: PrismaClient;
  env: Env;
}

export async function createTestApp(
  options: {
    loginRateLimit?: number;
    otpSender?: OtpSender;
    errorReporter?: ErrorReporter;
    photoStorage?: PhotoStorage | null;
  } = {},
): Promise<TestContext> {
  const env = loadEnv();
  const prisma = createPrisma(env.DATABASE_URL);
  const app = await buildApp({
    env,
    prisma,
    loginRateLimit: options.loginRateLimit ?? 100_000,
    otpSender: options.otpSender,
    errorReporter: options.errorReporter,
    photoStorage:
      options.photoStorage !== undefined ? options.photoStorage : new MemoryPhotoStorage(),
  });
  await app.ready();
  return { app, prisma, env };
}

export async function closeTestApp(ctx: TestContext): Promise<void> {
  await ctx.app.close();
  await ctx.prisma.$disconnect();
}

/** Vide toutes les tables (sauf l'historique des migrations). */
export async function resetDb(prisma: PrismaClient): Promise<void> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  const list = tables.map((t) => `"${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE ${list} CASCADE`);
}

export const http = (ctx: TestContext) => supertest(ctx.app.server);

let phoneCounter = 0;
/** Numéro sénégalais unique (+22177…). */
export const nextPhone = () => `+22177${String(1_000_000 + ++phoneCounter).slice(-7)}`;

export const PASSWORD = 'Motdepasse-solide-2026';

let usernameCounter = 0;
/** Nom d'utilisateur unique pour les tests. */
export const nextUsername = (prefix = 'compte') => `${prefix}.${++usernameCounter}`;

export interface Account {
  token: string;
  refreshToken: string;
  userId: string;
  companyId: string;
  username: string;
  phone: string;
  deviceId: string;
}

/** Jeton de rafraîchissement lu dans le cookie httpOnly posé par la réponse. */
export function sessionCookieToken(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const cookies = Array.isArray(raw) ? (raw as string[]) : typeof raw === 'string' ? [raw] : [];
  const cookie = cookies.find((c) => c.startsWith('cf_refresh='));
  if (!cookie) throw new Error('Cookie de session absent de la réponse');
  return decodeURIComponent(cookie.slice('cf_refresh='.length).split(';')[0]!);
}

/** En-tête Cookie présentant la session d'un compte, comme le ferait le navigateur. */
export const sessionCookie = (account: Account) => ({
  Cookie: `cf_refresh=${encodeURIComponent(account.refreshToken)}`,
});

const toAccount = (
  res: { body: unknown; headers: Record<string, unknown> },
  deviceId: string,
): Account => {
  const session = res.body as AuthResponse;
  return {
    token: session.accessToken,
    refreshToken: sessionCookieToken(res),
    userId: session.user.id,
    companyId: session.company.id,
    username: session.user.username,
    phone: session.user.phone,
    deviceId,
  };
};

/** Crée une entreprise et son patron. */
export async function registerCompany(
  ctx: TestContext,
  name = 'Entreprise Test',
): Promise<Account> {
  const deviceId = `device-${uuidv7()}`;
  const res = await http(ctx)
    .post('/auth/register')
    .send({
      companyName: name,
      ownerName: 'Patron',
      username: nextUsername('patron'),
      phone: nextPhone(),
      password: PASSWORD,
      deviceId,
    })
    .expect(201);
  return toAccount(res, deviceId);
}

/** Crée un utilisateur dans l'entreprise du patron, puis le connecte. */
export async function addUser(ctx: TestContext, owner: Account, role: Role): Promise<Account> {
  const username = nextUsername(role);
  await http(ctx)
    .post('/users')
    .set('Authorization', `Bearer ${owner.token}`)
    .send({ name: `Utilisateur ${role}`, username, phone: nextPhone(), password: PASSWORD, role })
    .expect(201);
  return login(ctx, username);
}

export async function login(
  ctx: TestContext,
  username: string,
  password = PASSWORD,
): Promise<Account> {
  const deviceId = `device-${uuidv7()}`;
  const res = await http(ctx)
    .post('/auth/login')
    .send({ username, password, deviceId })
    .expect(200);
  return toAccount(res, deviceId);
}

/** Affecte un compte à un chantier (le chef de chantier ne pointe que sur ses chantiers). */
export async function assign(
  ctx: TestContext,
  owner: Account,
  account: Account,
  projectId: string,
): Promise<string> {
  const id = uuidv7();
  const { results } = await push(ctx, owner, [
    mutation('projectMember', 'create', id, { projectId, userId: account.userId }),
  ]);
  if (results[0]?.status === 'rejected') {
    throw new Error(`Affectation refusée : ${JSON.stringify(results)}`);
  }
  return id;
}

/** Crée un chef de chantier affecté aux chantiers indiqués. */
export async function addForeman(
  ctx: TestContext,
  owner: Account,
  ...projectIds: string[]
): Promise<Account> {
  const foreman = await addUser(ctx, owner, 'foreman');
  for (const projectId of projectIds) await assign(ctx, owner, foreman, projectId);
  return foreman;
}

/** Construit une mutation de synchronisation. */
export function mutation(
  entity: SyncEntity,
  op: MutationOp,
  entityId: string,
  payload: Record<string, unknown> = {},
  overrides: Partial<Mutation> = {},
): Mutation {
  return {
    mutationId: uuidv7(),
    entity,
    op,
    entityId,
    payload,
    baseSeq: null,
    clientTimestamp: new Date().toISOString(),
    ...overrides,
  };
}

export async function push(
  ctx: TestContext,
  account: Account,
  mutations: Mutation[],
): Promise<PushResponse> {
  const res = await http(ctx)
    .post('/sync/push')
    .set('Authorization', `Bearer ${account.token}`)
    .send({ deviceId: account.deviceId, mutations })
    .expect(200);
  return res.body as PushResponse;
}

export async function pull(
  ctx: TestContext,
  account: Account,
  cursor = 0,
  limit?: number,
): Promise<PullResponse> {
  const res = await http(ctx)
    .get('/sync/pull')
    .query({ cursor, ...(limit ? { limit } : {}) })
    .set('Authorization', `Bearer ${account.token}`)
    .expect(200);
  return res.body as PullResponse;
}

/** Tire toutes les pages depuis le début. */
export async function pullAll(ctx: TestContext, account: Account, limit?: number) {
  const changes: PullResponse['changes'] = [];
  let cursor = 0;
  for (;;) {
    const page = await pull(ctx, account, cursor, limit);
    changes.push(...page.changes);
    cursor = page.nextCursor;
    if (!page.hasMore) return { changes, cursor };
  }
}

/** Jeu de données minimal : un chantier, un ouvrier affecté. */
export async function seedSite(ctx: TestContext, owner: Account) {
  const projectId = uuidv7();
  const workerId = uuidv7();
  const lotId = uuidv7();
  const { results } = await push(ctx, owner, [
    mutation('project', 'create', projectId, {
      name: 'Villa – Almadies',
      contractAmount: 85_000_000,
    }),
    mutation('lot', 'create', lotId, { projectId, name: 'Gros œuvre', amount: 40_000_000 }),
    mutation('worker', 'create', workerId, { name: 'Modou Fall', trade: 'maçon', dailyRate: 6000 }),
    mutation('projectWorker', 'create', uuidv7(), { projectId, workerId }),
  ]);
  if (results.some((r) => r.status !== 'applied')) {
    throw new Error(`Jeu de données refusé : ${JSON.stringify(results)}`);
  }
  return { projectId, workerId, lotId };
}
