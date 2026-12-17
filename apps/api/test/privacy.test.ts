import { PRIVACY_NOTICE_VERSION, uuidv7 } from '@chantier/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { purgeExpired } from '../src/modules/privacy/retention';
import {
  type Account,
  type TestContext,
  PASSWORD,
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

const bearer = (account: Account) => ({ Authorization: `Bearer ${account.token}` });

async function validatedDay(date: string) {
  await push(ctx, foreman, [
    mutation('attendance', 'create', uuidv7(), {
      projectId: site.projectId,
      workerId: site.workerId,
      date,
      status: 'present',
    }),
  ]);
  await http(ctx)
    .post('/attendance/validate')
    .set(bearer(manager))
    .send({ projectId: site.projectId, from: date, to: date })
    .expect(200);
}

describe('note d’information', () => {
  it('enregistre la lecture de la version courante, visible dans la session', async () => {
    const before = await http(ctx).get('/auth/me').set(bearer(foreman)).expect(200);
    expect(before.body.user.privacyNoticeVersion).toBeNull();

    const res = await http(ctx).post('/privacy/accept').set(bearer(foreman)).expect(200);
    expect(res.body.privacyNoticeVersion).toBe(PRIVACY_NOTICE_VERSION);

    const after = await http(ctx).get('/auth/me').set(bearer(foreman)).expect(200);
    expect(after.body.user.privacyNoticeVersion).toBe(PRIVACY_NOTICE_VERSION);
  });

  it('garde le jour où l’ouvrier a été informé, synchronisé comme les autres champs', async () => {
    const { results } = await push(ctx, owner, [
      mutation('worker', 'update', site.workerId, { informedAt: '2026-12-15' }),
    ]);
    expect(results[0]!.status).toBe('applied');
    const { changes } = await pullAll(ctx, foreman);
    const worker = changes.find((c) => c.entity === 'worker' && c.id === site.workerId);
    expect(worker?.data.informedAt).toBe('2026-12-15');
  });
});

describe('export des données d’une personne', () => {
  it('donne à chacun ses propres données, sans empreinte de jeton', async () => {
    const res = await http(ctx).get('/privacy/me/export').set(bearer(foreman)).expect(200);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="mes-donnees-/);
    const data = JSON.parse(res.text);
    expect(data.account.id).toBe(foreman.userId);
    expect(data.projects).toEqual([expect.objectContaining({ project: 'Villa – Almadies' })]);
    expect(data.sessions.length).toBeGreaterThan(0);
    expect(res.text).not.toMatch(/tokenHash|passwordHash|token_hash/);
  });

  it('exporte un ouvrier avec ses pointages ; les montants seulement aux rôles qui les voient', async () => {
    await validatedDay('2026-12-01');
    const res = await http(ctx)
      .get(`/privacy/workers/${site.workerId}/export`)
      .set(bearer(manager))
      .expect(200);
    const data = JSON.parse(res.text);
    expect(data.worker).toMatchObject({ name: 'Modou Fall', dailyRate: 6000 });
    expect(data.attendances).toEqual([
      expect.objectContaining({
        date: '2026-12-01',
        status: 'present',
        project: 'Villa – Almadies',
      }),
    ]);
    await http(ctx)
      .get(`/privacy/workers/${site.workerId}/export`)
      .set(bearer(foreman))
      .expect(403);
  });

  it('réserve l’export d’un autre compte au patron', async () => {
    await http(ctx).get(`/privacy/users/${foreman.userId}/export`).set(bearer(manager)).expect(403);
    await http(ctx).get(`/privacy/users/${foreman.userId}/export`).set(bearer(owner)).expect(200);
  });
});

describe('effacement d’un ouvrier', () => {
  it('refuse tant qu’un pointage n’est pas validé', async () => {
    await push(ctx, foreman, [
      mutation('attendance', 'create', uuidv7(), {
        projectId: site.projectId,
        workerId: site.workerId,
        date: '2026-12-02',
        status: 'present',
      }),
    ]);
    const res = await http(ctx)
      .post(`/privacy/workers/${site.workerId}/erase`)
      .set(bearer(owner))
      .expect(409);
    expect(res.body.error.code).toBe('open_attendance');
  });

  it('anonymise la fiche et ses copies, garde les pointages validés, prévient les téléphones', async () => {
    await validatedDay('2026-12-01');
    await push(ctx, owner, [
      mutation('worker', 'update', site.workerId, { phone: '77 000 00 00' }),
    ]);

    await http(ctx)
      .post(`/privacy/workers/${site.workerId}/erase`)
      .set(bearer(manager))
      .expect(403);
    await http(ctx).post(`/privacy/workers/${site.workerId}/erase`).set(bearer(owner)).expect(200);

    const worker = await ctx.prisma.worker.findUniqueOrThrow({ where: { id: site.workerId } });
    expect(worker.name).not.toContain('Modou');
    expect(worker.phone).toBeNull();
    expect(worker.deletedAt).not.toBeNull();
    expect(worker.anonymizedAt).not.toBeNull();
    expect(await ctx.prisma.attendance.count({ where: { workerId: site.workerId } })).toBe(1);

    // Plus aucune copie du nom ni du numéro dans le registre de synchronisation ou l'audit.
    const mutations = await ctx.prisma.syncMutation.findMany({ where: { entity: 'worker' } });
    expect(JSON.stringify(mutations)).not.toMatch(/Modou|77 000/);

    // Les téléphones reçoivent le nom effacé et la suppression.
    const { changes } = await pullAll(ctx, foreman);
    const change = changes.find((c) => c.entity === 'worker' && c.id === site.workerId);
    expect(change?.data.name).toBe(worker.name);
    expect(change?.deleted).toBe(true);

    // Une saisie tardive d'un téléphone est refusée et son contenu n'est pas gardé.
    const late = await push(ctx, owner, [
      mutation('worker', 'update', site.workerId, { name: 'Modou Fall' }),
    ]);
    expect(late.results[0]!.status).toBe('rejected');
    const stored = await ctx.prisma.syncMutation.findMany({ where: { entity: 'worker' } });
    expect(JSON.stringify(stored)).not.toContain('Modou');
  });
});

describe('effacement d’un compte', () => {
  it('anonymise le compte, ferme ses sessions et libère son nom et son numéro', async () => {
    await http(ctx).post(`/privacy/users/${foreman.userId}/erase`).set(bearer(owner)).expect(200);

    const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: foreman.userId } });
    expect(user.name).toBe('Compte effacé');
    expect(user.phone).not.toBe(foreman.phone);
    expect(user.username).not.toBe(foreman.username);
    expect(user.active).toBe(false);
    expect(await ctx.prisma.refreshToken.count({ where: { userId: foreman.userId } })).toBe(0);
    expect(
      await ctx.prisma.projectMember.count({ where: { userId: foreman.userId, deletedAt: null } }),
    ).toBe(0);

    await http(ctx).get('/auth/me').set(bearer(foreman)).expect(401);
    await http(ctx)
      .post('/auth/login')
      .send({ username: foreman.username, password: PASSWORD, deviceId: foreman.deviceId })
      .expect(401);
    // Le nom et le numéro peuvent servir à un nouveau compte.
    await http(ctx)
      .post('/users')
      .set(bearer(owner))
      .send({
        name: 'Nouveau chef',
        username: foreman.username,
        phone: foreman.phone,
        password: PASSWORD,
        role: 'foreman',
      })
      .expect(201);
  });

  it('le patron ne s’efface pas lui-même', async () => {
    const res = await http(ctx)
      .post(`/privacy/users/${owner.userId}/erase`)
      .set(bearer(owner))
      .expect(400);
    expect(res.body.error.code).toBe('cannot_erase_self');
  });
});

describe('durées de conservation', () => {
  it('purge les sessions fermées depuis plus de 90 jours, pas les autres', async () => {
    const old = new Date(Date.now() - 100 * 24 * 3_600_000);
    await ctx.prisma.refreshToken.updateMany({
      where: { userId: manager.userId },
      data: { revokedAt: old },
    });
    const result = await purgeExpired(ctx.prisma);
    expect(result.sessions).toBe(1);
    expect(await ctx.prisma.refreshToken.count({ where: { userId: owner.userId } })).toBe(1);
  });
});
