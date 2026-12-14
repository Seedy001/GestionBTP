import { uuidv7 } from '@chantier/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type Account,
  type TestContext,
  addUser,
  assign,
  closeTestApp,
  createTestApp,
  http,
  mutation,
  pullAll,
  push,
  registerCompany,
  resetDb,
  seedSite,
} from './helpers';

let ctx: TestContext;
let owner: Account;
let manager: Account;
let foreman: Account;
let site: { projectId: string; workerId: string; lotId: string };

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(() => closeTestApp(ctx));
beforeEach(async () => {
  await resetDb(ctx.prisma);
  owner = await registerCompany(ctx);
  manager = await addUser(ctx, owner, 'manager');
  foreman = await addUser(ctx, owner, 'foreman');
  site = await seedSite(ctx, owner);
  await assign(ctx, owner, foreman, site.projectId);
});

const pointage = (date: string, overrides: Record<string, unknown> = {}) => ({
  projectId: site.projectId,
  workerId: site.workerId,
  date,
  status: 'present',
  ...overrides,
});

const validate = (account: Account, body: Record<string, unknown>) =>
  http(ctx)
    .post('/attendance/validate')
    .set('Authorization', `Bearer ${account.token}`)
    .send(body);

const confirm = (account: Account, ids: string[]) =>
  http(ctx)
    .post('/attendance/confirm')
    .set('Authorization', `Bearer ${account.token}`)
    .send({ ids });

describe('validation des pointages', () => {
  it('valide une semaine : les pointages sont verrouillés et le verrou arrive sur les téléphones', async () => {
    const monday = uuidv7();
    const tuesday = uuidv7();
    const nextWeek = uuidv7();
    await push(ctx, foreman, [
      mutation('attendance', 'create', monday, pointage('2026-11-09')),
      mutation('attendance', 'create', tuesday, pointage('2026-11-10')),
      mutation('attendance', 'create', nextWeek, pointage('2026-11-16')),
    ]);

    const res = await validate(manager, {
      projectId: site.projectId,
      from: '2026-11-09',
      to: '2026-11-15',
    }).expect(200);
    expect(res.body).toEqual({ validated: 2 });

    const rows = await ctx.prisma.attendance.findMany({ orderBy: { date: 'asc' } });
    expect(rows[0]).toMatchObject({ validatedBy: manager.userId });
    expect(rows[0]!.validatedAt).not.toBeNull();
    expect(rows[1]!.validatedAt).not.toBeNull();
    expect(rows[2]!.validatedAt).toBeNull();

    // Le chef de chantier ne peut plus corriger un jour validé.
    const { results } = await push(ctx, foreman, [
      mutation('attendance', 'update', monday, { status: 'absent' }),
      mutation('attendance', 'update', nextWeek, { status: 'absent' }),
    ]);
    expect(results.map((r) => r.error?.code ?? r.status)).toEqual(['locked', 'applied']);

    const synced = (await pullAll(ctx, foreman)).changes.find((c) => c.id === monday)!;
    expect(typeof synced.data.validatedAt).toBe('string');

    // Revalider ne compte rien en double et laisse une trace d'audit.
    const again = await validate(manager, {
      projectId: site.projectId,
      from: '2026-11-09',
      to: '2026-11-15',
    }).expect(200);
    expect(again.body).toEqual({ validated: 0 });
    expect(await ctx.prisma.auditLog.count({ where: { action: 'attendance.validated' } })).toBe(1);
  });

  it('une ligne « à vérifier » bloque la validation jusqu’à sa confirmation', async () => {
    const id = uuidv7();
    await push(ctx, foreman, [mutation('attendance', 'create', id, pointage('2026-11-11'))]);
    // Deuxième saisie contradictoire (autre téléphone) : fusion, ligne « à vérifier ».
    await push(ctx, owner, [
      mutation('attendance', 'create', uuidv7(), pointage('2026-11-11', { status: 'absent' })),
    ]);
    expect((await ctx.prisma.attendance.findUniqueOrThrow({ where: { id } })).needsReview).toBe(
      true,
    );

    const blocked = await validate(manager, {
      projectId: site.projectId,
      from: '2026-11-11',
      to: '2026-11-11',
    }).expect(409);
    expect(blocked.body.error.code).toBe('needs_review');
    expect((await ctx.prisma.attendance.findUniqueOrThrow({ where: { id } })).validatedAt).toBe(
      null,
    );

    // Le conducteur corrige si besoin, puis confirme.
    await push(ctx, manager, [mutation('attendance', 'update', id, { status: 'present' })]);
    expect((await confirm(manager, [id]).expect(200)).body).toEqual({ confirmed: 1 });
    const confirmed = await ctx.prisma.attendance.findUniqueOrThrow({ where: { id } });
    expect(confirmed).toMatchObject({ needsReview: false, status: 'present' });

    await validate(manager, {
      projectId: site.projectId,
      from: '2026-11-11',
      to: '2026-11-11',
    }).expect(200);
  });

  it('réservée au patron et au conducteur de travaux', async () => {
    const body = { projectId: site.projectId, from: '2026-11-11', to: '2026-11-11' };
    await validate(foreman, body).expect(403);
    await confirm(foreman, [uuidv7()]).expect(403);
    const accountant = await addUser(ctx, owner, 'accountant');
    await validate(accountant, body).expect(403);
    await validate(owner, body).expect(200);
    await http(ctx).post('/attendance/validate').send(body).expect(401);
  });

  it('refuse une période à l’envers ou trop longue, et le chantier d’une autre entreprise', async () => {
    await validate(manager, {
      projectId: site.projectId,
      from: '2026-11-12',
      to: '2026-11-11',
    }).expect(400);
    await validate(manager, {
      projectId: site.projectId,
      from: '2026-10-01',
      to: '2026-11-11',
    }).expect(400);

    const rival = await registerCompany(ctx, 'Concurrent');
    const rivalSite = await seedSite(ctx, rival);
    await validate(manager, {
      projectId: rivalSite.projectId,
      from: '2026-11-11',
      to: '2026-11-11',
    }).expect(404);
  });

  it('ne confirme pas les lignes d’une autre entreprise', async () => {
    const rival = await registerCompany(ctx, 'Concurrent');
    const rivalSite = await seedSite(ctx, rival);
    const id = uuidv7();
    await push(ctx, rival, [
      mutation('attendance', 'create', id, {
        projectId: rivalSite.projectId,
        workerId: rivalSite.workerId,
        date: '2026-11-11',
        status: 'present',
      }),
    ]);
    await ctx.prisma.attendance.update({ where: { id }, data: { needsReview: true } });
    expect((await confirm(manager, [id]).expect(200)).body).toEqual({ confirmed: 0 });
  });
});
