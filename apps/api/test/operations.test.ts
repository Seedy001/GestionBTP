import { type ClientErrorReport, type RejectionReport, uuidv7 } from '@chantier/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/env';
import type { ErrorReporter } from '../src/lib/error-reporter';
import { CompanyCreationError, createCompanyAsOperator } from '../src/modules/company/create';
import {
  type TestContext,
  PASSWORD,
  addUser,
  closeTestApp,
  createTestApp,
  http,
  mutation,
  nextPhone,
  push,
  registerCompany,
  resetDb,
  seedSite,
} from './helpers';

const production = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://x:y@db:5432/z',
  JWT_SECRET: 'un-vrai-secret-de-production-0123456789-abcdef',
  OTP_PROVIDER: 'disabled',
  S3_BUCKET: 'chantierfacile',
  S3_ACCESS_KEY: 'cle-photos',
  S3_SECRET_KEY: 'un-vrai-secret-photos',
};

describe('réglages de production', () => {
  it('démarre avec des réglages de production corrects, inscription fermée par défaut', () => {
    const env = loadEnv(production);
    expect(env.ALLOW_REGISTRATION).toBe(false);
  });

  it("refuse l'inscription publique ouverte en production", () => {
    expect(() => loadEnv({ ...production, ALLOW_REGISTRATION: 'true' })).toThrow(
      /ALLOW_REGISTRATION/,
    );
  });

  it("refuse le secret d'exemple et les codes dans les journaux", () => {
    expect(() =>
      loadEnv({ ...production, JWT_SECRET: 'change-me-change-me-change-me-change-me' }),
    ).toThrow(/JWT_SECRET/);
    expect(() => loadEnv({ ...production, OTP_PROVIDER: 'console' })).toThrow(/OTP_PROVIDER/);
  });

  it('refuse de démarrer sans stockage des photos, ou avec le secret d’exemple', () => {
    expect(() => loadEnv({ ...production, S3_BUCKET: '' })).toThrow(/S3_BUCKET/);
    expect(() => loadEnv({ ...production, S3_SECRET_KEY: 'minioadmin' })).toThrow(/S3_SECRET_KEY/);
  });
});

describe("création d'une entreprise par l'exploitant", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => closeTestApp(ctx));
  beforeEach(() => resetDb(ctx.prisma));

  it('crée l’entreprise et son patron, qui peut ensuite se connecter', async () => {
    const phone = nextPhone();
    const { company } = await createCompanyAsOperator(ctx.prisma, {
      companyName: 'BTP Pilote',
      ownerName: 'Awa Diop',
      username: 'Awa.Diop',
      phone,
      password: PASSWORD,
    });
    expect(await ctx.prisma.syncState.findUnique({ where: { companyId: company.id } })).not.toBe(
      null,
    );
    const entry = await ctx.prisma.auditLog.findFirst({ where: { companyId: company.id } });
    expect(entry?.action).toBe('company.created_by_operator');

    const res = await http(ctx)
      .post('/auth/login')
      .send({ username: 'awa.diop', password: PASSWORD, deviceId: 'appareil-pilote-1' });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('owner');
    expect(res.body.user.username).toBe('awa.diop');
  });

  it('refuse un nom d’utilisateur ou un numéro déjà pris, et un mot de passe faible', async () => {
    const phone = nextPhone();
    const input = {
      companyName: 'BTP A',
      ownerName: 'Awa Diop',
      username: 'awa.diop',
      phone,
      password: PASSWORD,
    };
    await createCompanyAsOperator(ctx.prisma, input);
    await expect(
      createCompanyAsOperator(ctx.prisma, { ...input, phone: nextPhone() }),
    ).rejects.toThrow(CompanyCreationError);
    await expect(
      createCompanyAsOperator(ctx.prisma, { ...input, username: 'awa.diop2' }),
    ).rejects.toThrow(CompanyCreationError);
    await expect(
      createCompanyAsOperator(ctx.prisma, {
        ...input,
        username: 'awa.diop3',
        phone: nextPhone(),
        password: 'motdepasse',
      }),
    ).rejects.toThrow();
  });
});

describe('suivi des erreurs et saisies refusées', () => {
  let ctx: TestContext;
  const clientErrors: ClientErrorReport[] = [];
  const reporter: ErrorReporter = {
    serverError: () => {},
    clientError: (report) => clientErrors.push(report),
    flush: async () => {},
  };
  beforeAll(async () => {
    ctx = await createTestApp({ errorReporter: reporter });
  });
  afterAll(() => closeTestApp(ctx));
  beforeEach(async () => {
    clientErrors.length = 0;
    await resetDb(ctx.prisma);
  });

  const report = {
    kind: 'error',
    message: "Cannot read properties of undefined (reading 'name')",
    stack: 'TypeError: …\n    at WorkerPage (index-abc.js:1:200)',
    path: '/ouvriers/…',
    appVersion: '0.4.0',
  };

  it("transmet l'erreur d'un téléphone au suivi, sans connexion", async () => {
    await http(ctx).post('/client-errors').send(report).expect(204);
    expect(clientErrors).toEqual([report]);
  });

  it('refuse un rapport mal formé ou trop gros', async () => {
    await http(ctx)
      .post('/client-errors')
      .send({ ...report, kind: 'autre' })
      .expect(400);
    await http(ctx)
      .post('/client-errors')
      .send({ ...report, stack: 'x'.repeat(10_000) })
      .expect(413);
    expect(clientErrors).toEqual([]);
  });

  it('montre au patron les saisies refusées de son entreprise seulement', async () => {
    const owner = await registerCompany(ctx);
    const other = await registerCompany(ctx, 'Autre entreprise');
    await seedSite(ctx, owner);
    const { results } = await push(ctx, owner, [
      mutation('worker', 'create', uuidv7(), { trade: 'maçon' }),
    ]);
    expect(results[0]?.status).toBe('rejected');

    const res = await http(ctx)
      .get('/operations/rejections')
      .query({ days: 30 })
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    const body = res.body as RejectionReport;
    expect(body).toMatchObject({
      days: 30,
      received: 5,
      rejected: 1,
      byCode: [{ code: 'validation', count: 1 }],
    });
    expect(body.latest[0]).toMatchObject({
      entity: 'worker',
      op: 'create',
      code: 'validation',
      userName: 'Patron',
      deviceId: owner.deviceId,
    });

    const otherRes = await http(ctx)
      .get('/operations/rejections')
      .set('Authorization', `Bearer ${other.token}`)
      .expect(200);
    expect(otherRes.body).toMatchObject({ days: 7, received: 0, rejected: 0, latest: [] });
  });

  it("réserve l'écran au patron et au conducteur de travaux", async () => {
    const owner = await registerCompany(ctx);
    const manager = await addUser(ctx, owner, 'manager');
    const foreman = await addUser(ctx, owner, 'foreman');
    await http(ctx)
      .get('/operations/rejections')
      .set('Authorization', `Bearer ${manager.token}`)
      .expect(200);
    await http(ctx)
      .get('/operations/rejections')
      .set('Authorization', `Bearer ${foreman.token}`)
      .expect(403);
    await http(ctx)
      .get('/operations/rejections')
      .query({ days: 365 })
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(400);
  });
});
