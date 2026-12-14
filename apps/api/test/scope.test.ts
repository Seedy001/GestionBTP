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
  pull,
  pullAll,
  push,
  registerCompany,
  resetDb,
  seedSite,
} from './helpers';

let ctx: TestContext;
let owner: Account;
let foreman: Account;
let mine: { projectId: string; workerId: string; lotId: string };
let other: { projectId: string; workerId: string; lotId: string };

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(() => closeTestApp(ctx));
beforeEach(async () => {
  await resetDb(ctx.prisma);
  owner = await registerCompany(ctx);
  foreman = await addUser(ctx, owner, 'foreman');
  mine = await seedSite(ctx, owner);
  other = await seedSite(ctx, owner);
  await assign(ctx, owner, foreman, mine.projectId);
});

const pointage = (site: typeof mine, overrides: Record<string, unknown> = {}) => ({
  projectId: site.projectId,
  workerId: site.workerId,
  date: '2026-11-11',
  status: 'present',
  ...overrides,
});

describe('chef de chantier : écriture limitée à ses chantiers', () => {
  it('pointe sur son chantier, est refusé sur un chantier où il n’est pas affecté', async () => {
    const { results } = await push(ctx, foreman, [
      mutation('attendance', 'create', uuidv7(), pointage(mine)),
      mutation('attendance', 'create', uuidv7(), pointage(other)),
    ]);
    expect(results.map((r) => r.status)).toEqual(['applied', 'rejected']);
    expect(results[1]!.error?.code).toBe('forbidden');
    expect(await ctx.prisma.attendance.count()).toBe(1);
  });

  it('ne modifie ni ne supprime un pointage d’un autre chantier', async () => {
    const id = uuidv7();
    await push(ctx, owner, [mutation('attendance', 'create', id, pointage(other))]);

    const { results } = await push(ctx, foreman, [
      mutation('attendance', 'update', id, { status: 'absent' }),
      mutation('attendance', 'delete', id),
    ]);
    expect(results.map((r) => r.error?.code)).toEqual(['forbidden', 'forbidden']);
    const row = await ctx.prisma.attendance.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ status: 'present', deletedAt: null });
  });

  it('une affectation retirée coupe l’écriture tout de suite', async () => {
    const membership = await ctx.prisma.projectMember.findFirstOrThrow({
      where: { userId: foreman.userId },
    });
    await push(ctx, owner, [mutation('projectMember', 'delete', membership.id)]);

    const { results } = await push(ctx, foreman, [
      mutation('attendance', 'create', uuidv7(), pointage(mine)),
    ]);
    expect(results[0]!.error?.code).toBe('forbidden');
  });

  it('le patron et le conducteur de travaux pointent sur tous les chantiers', async () => {
    const manager = await addUser(ctx, owner, 'manager');
    const { results } = await push(ctx, manager, [
      mutation('attendance', 'create', uuidv7(), pointage(other)),
    ]);
    expect(results[0]!.status).toBe('applied');
  });
});

describe('chef de chantier : synchronisation limitée à ses chantiers', () => {
  it('ne reçoit que son chantier, ses lots, ses ouvriers et ses pointages', async () => {
    await push(ctx, owner, [
      mutation('attendance', 'create', uuidv7(), pointage(mine)),
      mutation('attendance', 'create', uuidv7(), pointage(other)),
    ]);

    const { changes } = await pullAll(ctx, foreman);
    const ids = new Set(changes.map((c) => c.id));
    expect(ids.has(mine.projectId)).toBe(true);
    expect(ids.has(mine.lotId)).toBe(true);
    expect(ids.has(mine.workerId)).toBe(true);
    expect(ids.has(other.projectId)).toBe(false);
    expect(ids.has(other.lotId)).toBe(false);
    expect(ids.has(other.workerId)).toBe(false);
    for (const change of changes) {
      if ('projectId' in change.data) expect(change.data.projectId).toBe(mine.projectId);
    }
    expect(changes.filter((c) => c.entity === 'attendance')).toHaveLength(1);

    // Le patron, lui, reçoit tout.
    const forOwner = (await pullAll(ctx, owner)).changes;
    expect(forOwner.filter((c) => c.entity === 'project')).toHaveLength(2);
  });

  it('une nouvelle affectation change l’empreinte du périmètre et rend visibles les anciennes lignes', async () => {
    const before = await pullAll(ctx, foreman);
    const first = await pull(ctx, foreman, before.cursor);
    expect(first.scope).toBeDefined();

    await assign(ctx, owner, foreman, other.projectId);

    // Le pull incrémental ne contient pas le chantier (inchangé depuis sa création)...
    const incremental = await pull(ctx, foreman, before.cursor);
    expect(incremental.changes.some((c) => c.id === other.projectId)).toBe(false);
    // ... mais l'empreinte a changé : le téléphone repart de zéro et le reçoit.
    expect(incremental.scope).not.toBe(first.scope);
    const full = await pullAll(ctx, foreman);
    expect(full.changes.some((c) => c.id === other.projectId)).toBe(true);
    expect(full.changes.some((c) => c.id === other.workerId)).toBe(true);
  });

  it('l’empreinte ne change pas tant que le périmètre est le même', async () => {
    const a = await pull(ctx, foreman, 0);
    await push(ctx, foreman, [mutation('attendance', 'create', uuidv7(), pointage(mine))]);
    const b = await pull(ctx, foreman, 0);
    expect(b.scope).toBe(a.scope);
    expect((await pull(ctx, owner, 0)).scope).toBe('company');
  });
});

describe('relecture de lignes (annulation d’une modification refusée)', () => {
  it('renvoie la version serveur, dans le périmètre et sans montants pour le chef', async () => {
    const res = await http(ctx)
      .post('/sync/fetch')
      .set('Authorization', `Bearer ${foreman.token}`)
      .send({ entity: 'worker', ids: [mine.workerId, other.workerId, uuidv7()] })
      .expect(200);
    const changes = res.body.changes as { id: string; data: Record<string, unknown> }[];
    expect(changes.map((c) => c.id)).toEqual([mine.workerId]);
    expect(changes[0]!.data).toHaveProperty('name', 'Modou Fall');
    expect(changes[0]!.data).not.toHaveProperty('dailyRate');
  });

  it('exige une authentification et refuse le rôle viewer', async () => {
    await http(ctx).post('/sync/fetch').send({ entity: 'worker', ids: [uuidv7()] }).expect(401);
    const viewer = await addUser(ctx, owner, 'viewer');
    await http(ctx)
      .post('/sync/fetch')
      .set('Authorization', `Bearer ${viewer.token}`)
      .send({ entity: 'worker', ids: [uuidv7()] })
      .expect(403);
  });
});
