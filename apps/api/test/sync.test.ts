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

const pointage = (overrides: Record<string, unknown> = {}) => ({
  projectId: site.projectId,
  workerId: site.workerId,
  date: '2026-11-11',
  status: 'present',
  ...overrides,
});

describe('push : idempotence', () => {
  it('rejouer une mutation ne crée jamais de doublon', async () => {
    const m = mutation('attendance', 'create', uuidv7(), pointage());

    const first = await push(ctx, foreman, [m]);
    const second = await push(ctx, foreman, [m]);
    const third = await push(ctx, foreman, [m]);

    expect(first.results[0]).toMatchObject({ status: 'applied' });
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(await ctx.prisma.attendance.count()).toBe(1);
    expect(await ctx.prisma.syncMutation.count({ where: { id: m.mutationId } })).toBe(1);
  });

  it('la même mutation envoyée 8 fois EN PARALLÈLE n’est appliquée qu’une fois', async () => {
    const m = mutation('attendance', 'create', uuidv7(), pointage());
    const responses = await Promise.all(Array.from({ length: 8 }, () => push(ctx, foreman, [m])));

    for (const response of responses) expect(response).toEqual(responses[0]);
    expect(await ctx.prisma.attendance.count()).toBe(1);
  });

  it('un refus est lui aussi mémorisé : le rejeu renvoie le même refus', async () => {
    const m = mutation('attendance', 'create', uuidv7(), pointage({ status: 'en_vacances' }));
    const first = await push(ctx, foreman, [m]);
    expect(first.results[0]).toMatchObject({ status: 'rejected', error: { code: 'validation' } });
    expect(await push(ctx, foreman, [m])).toEqual(first);
    expect(await ctx.prisma.attendance.count()).toBe(0);
  });

  it('une création déjà faite sous un autre identifiant de mutation ne duplique rien', async () => {
    const id = uuidv7();
    await push(ctx, foreman, [mutation('attendance', 'create', id, pointage())]);
    const again = await push(ctx, foreman, [mutation('attendance', 'create', id, pointage())]);
    expect(again.results[0]).toMatchObject({ status: 'applied' });
    expect(await ctx.prisma.attendance.count()).toBe(1);
  });

  it('traite un lot dans l’ordre : création puis correction dans la même requête', async () => {
    const id = uuidv7();
    const { results } = await push(ctx, foreman, [
      mutation('attendance', 'create', id, pointage()),
      mutation('attendance', 'update', id, { status: 'demi_journee' }),
    ]);
    expect(results.map((r) => r.status)).toEqual(['applied', 'applied']);
    expect(results[1]!.serverSeq).toBeGreaterThan(results[0]!.serverSeq!);
    const row = await ctx.prisma.attendance.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('demi_journee');
  });
});

describe('pull', () => {
  it('renvoie les changements dans l’ordre, avec dates et montants au bon format', async () => {
    const { changes, cursor } = await pullAll(ctx, owner);

    expect(changes.map((c) => c.entity)).toEqual([
      'project',
      'lot',
      'worker',
      'projectWorker',
      'projectMember',
    ]);
    const seqs = changes.map((c) => c.serverSeq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(cursor).toBe(seqs[seqs.length - 1]);

    const project = changes[0]!.data;
    expect(project).toMatchObject({ name: 'Villa – Almadies', contractAmount: 85_000_000 });
    expect(project).not.toHaveProperty('companyId');
    expect(typeof project.createdAt).toBe('string');

    await push(ctx, foreman, [mutation('attendance', 'create', uuidv7(), pointage())]);
    const next = await pull(ctx, owner, cursor);
    expect(next.changes).toHaveLength(1);
    expect(next.changes[0]!.data).toMatchObject({ date: '2026-11-11', overtimeHours: 0 });
  });

  it('pagine sans trou ni doublon', async () => {
    const workers = Array.from({ length: 7 }, (_, i) =>
      mutation('worker', 'create', uuidv7(), { name: `Ouvrier ${i}` }),
    );
    await push(ctx, owner, workers);

    const seen: string[] = [];
    let cursor = 0;
    let pages = 0;
    for (;;) {
      const page = await pull(ctx, owner, cursor, 3);
      expect(page.changes.length).toBeLessThanOrEqual(3);
      expect(page.nextCursor).toBeGreaterThanOrEqual(cursor);
      seen.push(...page.changes.map((c) => `${c.entity}:${c.id}`));
      cursor = page.nextCursor;
      pages += 1;
      if (!page.hasMore) break;
    }
    expect(pages).toBeGreaterThanOrEqual(4); // 12 lignes par pages de 3
    expect(seen).toHaveLength(12);
    expect(new Set(seen).size).toBe(12);

    const empty = await pull(ctx, owner, cursor);
    expect(empty).toEqual({ changes: [], nextCursor: cursor, hasMore: false, scope: 'company' });
  });

  it('signale une suppression logique', async () => {
    const before = await pullAll(ctx, owner);
    const del = await push(ctx, owner, [mutation('worker', 'delete', site.workerId)]);
    expect(del.results[0]!.status).toBe('applied');

    const after = await pull(ctx, owner, before.cursor);
    expect(after.changes).toHaveLength(1);
    expect(after.changes[0]).toMatchObject({ entity: 'worker', id: site.workerId, deleted: true });

    // Supprimer deux fois est un succès, sans nouveau changement.
    const again = await push(ctx, owner, [mutation('worker', 'delete', site.workerId)]);
    expect(again.results[0]!.status).toBe('applied');
    expect((await pull(ctx, owner, after.nextCursor)).changes).toHaveLength(0);
  });

  it('aucun changement n’est sauté quand écritures et lectures se croisent', async () => {
    const start = (await pullAll(ctx, owner)).cursor;
    const ids = Array.from({ length: 30 }, () => uuidv7());

    // 30 écritures concurrentes pendant qu'un « téléphone » tire en boucle.
    const collected = new Set<string>();
    let cursor = start;
    let writing = true;
    const reader = (async () => {
      while (writing) {
        const page = await pull(ctx, manager, cursor, 4);
        for (const change of page.changes) {
          expect(change.serverSeq).toBeGreaterThan(cursor);
          collected.add(change.id);
        }
        cursor = page.nextCursor;
      }
    })();
    await Promise.all(
      ids.map((id, i) =>
        push(ctx, i % 2 ? owner : manager, [
          mutation('worker', 'create', id, { name: `Ouvrier ${i}` }),
        ]),
      ),
    );
    writing = false;
    await reader;

    // Dernières pages après la fin des écritures.
    for (;;) {
      const page = await pull(ctx, manager, cursor, 4);
      for (const change of page.changes) collected.add(change.id);
      cursor = page.nextCursor;
      if (!page.hasMore) break;
    }
    expect(ids.filter((id) => !collected.has(id))).toEqual([]);

    // Les numéros de séquence de l'entreprise sont tous distincts.
    const rows = await ctx.prisma.worker.findMany({ select: { serverSeq: true } });
    expect(new Set(rows.map((r) => r.serverSeq)).size).toBe(rows.length);
  });
});

describe('rôles (contrôle côté serveur)', () => {
  it('le chef de chantier pointe, mais ne crée ni chantier ni ouvrier', async () => {
    const { results } = await push(ctx, foreman, [
      mutation('project', 'create', uuidv7(), { name: 'Chantier pirate' }),
      mutation('worker', 'create', uuidv7(), { name: 'Ouvrier pirate' }),
      mutation('attendance', 'create', uuidv7(), pointage()),
    ]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'applied']);
    expect(results[0]!.error?.code).toBe('forbidden');
    expect(await ctx.prisma.project.count()).toBe(1);
  });

  it('le chef de chantier ne reçoit AUCUN montant ni salaire', async () => {
    const forForeman = (await pullAll(ctx, foreman)).changes;
    const forOwner = (await pullAll(ctx, owner)).changes;
    const pick = (changes: typeof forOwner, entity: string) =>
      changes.find((c) => c.entity === entity)!.data;

    expect(pick(forOwner, 'worker')).toHaveProperty('dailyRate', 6000);
    expect(pick(forOwner, 'project')).toHaveProperty('contractAmount', 85_000_000);
    expect(pick(forOwner, 'lot')).toHaveProperty('amount', 40_000_000);

    expect(pick(forForeman, 'worker')).not.toHaveProperty('dailyRate');
    expect(pick(forForeman, 'project')).not.toHaveProperty('contractAmount');
    expect(pick(forForeman, 'project')).not.toHaveProperty('internalBudget');
    expect(pick(forForeman, 'lot')).not.toHaveProperty('amount');
    expect(pick(forForeman, 'worker')).toHaveProperty('name', 'Modou Fall');
    expect(JSON.stringify(forForeman)).not.toMatch(/dailyRate|contractAmount|idNumber/);
  });

  it('le rôle viewer ne synchronise pas', async () => {
    const viewer = await addUser(ctx, owner, 'viewer');
    const auth = { Authorization: `Bearer ${viewer.token}` };
    await http(ctx).get('/sync/pull').set(auth).expect(403);
    await http(ctx)
      .post('/sync/push')
      .set(auth)
      .send({
        deviceId: viewer.deviceId,
        mutations: [mutation('attendance', 'create', uuidv7(), pointage())],
      })
      .expect(403);
  });

  it('exige une authentification', async () => {
    await http(ctx).get('/sync/pull').expect(401);
    await http(ctx).post('/sync/push').send({}).expect(401);
  });
});

describe('isolation entre entreprises', () => {
  let rival: Account;
  beforeEach(async () => {
    rival = await registerCompany(ctx, 'Concurrent BTP');
  });

  it('une entreprise ne reçoit jamais les données d’une autre', async () => {
    expect((await pullAll(ctx, rival)).changes).toHaveLength(0);
    await push(ctx, rival, [
      mutation('worker', 'create', uuidv7(), { name: 'Ouvrier du concurrent' }),
    ]);
    const mine = (await pullAll(ctx, owner)).changes;
    expect(JSON.stringify(mine)).not.toContain('concurrent');
  });

  it('refuse de rattacher une ligne au chantier ou à l’ouvrier d’une autre entreprise', async () => {
    const { results } = await push(ctx, rival, [
      mutation('lot', 'create', uuidv7(), { projectId: site.projectId, name: 'Lot pirate' }),
      mutation('attendance', 'create', uuidv7(), pointage()),
    ]);
    expect(results.map((r) => r.error?.code)).toEqual(['invalid_reference', 'invalid_reference']);
    expect(await ctx.prisma.lot.count()).toBe(1);
  });

  it('refuse de modifier, supprimer ou réutiliser une ligne d’une autre entreprise', async () => {
    const { results } = await push(ctx, rival, [
      mutation('project', 'update', site.projectId, { name: 'Renommé par le concurrent' }),
      mutation('project', 'create', site.projectId, { name: 'Même identifiant' }),
      mutation('project', 'delete', site.projectId),
    ]);
    expect(results[0]).toMatchObject({ status: 'rejected', error: { code: 'not_found' } });
    expect(results[1]).toMatchObject({ status: 'rejected', error: { code: 'conflict' } });
    // Supprimer une ligne « absente » est sans effet (et ne révèle rien).
    expect(results[2]!.status).toBe('applied');

    const project = await ctx.prisma.project.findUniqueOrThrow({ where: { id: site.projectId } });
    expect(project).toMatchObject({ name: 'Villa – Almadies', deletedAt: null });
  });

  it('rejouer l’identifiant de mutation d’une autre entreprise ne révèle rien', async () => {
    const m = mutation('worker', 'create', uuidv7(), { name: 'Secret', dailyRate: 9999 });
    await push(ctx, owner, [m]);
    const replayed = await push(ctx, rival, [m]);
    expect(replayed.results[0]).toEqual({
      mutationId: m.mutationId,
      status: 'rejected',
      error: { code: 'conflict' },
    });
  });

  it('chaque entreprise a son propre compteur de synchronisation', async () => {
    await push(ctx, rival, [mutation('worker', 'create', uuidv7(), { name: 'A' })]);
    const page = await pull(ctx, rival);
    expect(page.changes[0]!.serverSeq).toBe(1);
  });
});

describe('conflits', () => {
  it('données modifiables : dernière écriture gagnante CHAMP PAR CHAMP', async () => {
    // Deux téléphones partent de la même version et modifient hors ligne des champs différents.
    const base = (await pullAll(ctx, owner)).cursor;
    await push(ctx, owner, [
      mutation('worker', 'update', site.workerId, { trade: 'coffreur' }, { baseSeq: base }),
    ]);
    await push(ctx, manager, [
      mutation('worker', 'update', site.workerId, { phone: '77 000 00 00' }, { baseSeq: base }),
    ]);
    let worker = await ctx.prisma.worker.findUniqueOrThrow({ where: { id: site.workerId } });
    expect(worker).toMatchObject({ name: 'Modou Fall', trade: 'coffreur', phone: '77 000 00 00' });

    // Même champ : la dernière arrivée au serveur gagne.
    await push(ctx, owner, [mutation('worker', 'update', site.workerId, { trade: 'ferrailleur' })]);
    await push(ctx, manager, [mutation('worker', 'update', site.workerId, { trade: 'maçon' })]);
    worker = await ctx.prisma.worker.findUniqueOrThrow({ where: { id: site.workerId } });
    expect(worker.trade).toBe('maçon');
  });

  it('doublon de pointage : fusion déterministe, signalée, sans ligne en double', async () => {
    const first = uuidv7();
    const second = uuidv7();
    await push(ctx, foreman, [
      mutation('attendance', 'create', first, pointage({ status: 'present', overtimeHours: 2 })),
    ]);
    const { results } = await push(ctx, manager, [
      mutation('attendance', 'create', second, pointage({ status: 'absent', overtimeHours: 0 })),
    ]);

    expect(results[0]).toMatchObject({ status: 'merged', canonicalId: first, needsReview: true });
    const rows = await ctx.prisma.attendance.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: first, status: 'absent', needsReview: true });
    expect(Number(rows[0]!.overtimeHours)).toBe(2); // on ne perd jamais d'heures déclarées

    // Le téléphone reçoit le signalement avec la ligne.
    const { changes } = await pullAll(ctx, foreman);
    expect(changes.find((c) => c.id === first)!.data).toMatchObject({ needsReview: true });
  });

  it('retard : la durée est gardée, envoyée au téléphone et la plus longue gagne à la fusion', async () => {
    const first = uuidv7();
    await push(ctx, foreman, [
      mutation('attendance', 'create', first, pointage({ status: 'retard', lateMinutes: 10 })),
    ]);
    const { results } = await push(ctx, manager, [
      mutation('attendance', 'create', uuidv7(), pointage({ status: 'retard', lateMinutes: 25 })),
    ]);
    expect(results[0]).toMatchObject({ status: 'merged', canonicalId: first, needsReview: true });
    const row = await ctx.prisma.attendance.findUniqueOrThrow({ where: { id: first } });
    expect(row.lateMinutes).toBe(25);

    const { changes } = await pullAll(ctx, foreman);
    expect(changes.find((c) => c.id === first)!.data).toMatchObject({ lateMinutes: 25 });

    // Une saisie « présent » efface la durée : elle n'a de sens qu'avec un retard.
    await push(ctx, owner, [
      mutation('attendance', 'create', uuidv7(), pointage({ status: 'present' })),
    ]);
    const after = await ctx.prisma.attendance.findUniqueOrThrow({ where: { id: first } });
    expect(after).toMatchObject({ status: 'present', lateMinutes: null });
  });

  it('deux saisies identiques fusionnent sans alerte', async () => {
    await push(ctx, foreman, [mutation('attendance', 'create', uuidv7(), pointage())]);
    const { results } = await push(ctx, manager, [
      mutation('attendance', 'create', uuidv7(), pointage()),
    ]);
    expect(results[0]).toMatchObject({ status: 'merged', needsReview: false });
    expect(await ctx.prisma.attendance.count()).toBe(1);
  });

  it('une correction visant l’identifiant fusionné est redirigée vers la ligne conservée', async () => {
    const first = uuidv7();
    const second = uuidv7();
    await push(ctx, foreman, [mutation('attendance', 'create', first, pointage())]);
    const { results } = await push(ctx, manager, [
      mutation('attendance', 'create', second, pointage({ status: 'absent' })),
      mutation('attendance', 'update', second, { status: 'retard' }),
    ]);
    expect(results[1]).toMatchObject({ status: 'applied', canonicalId: first });
    const row = await ctx.prisma.attendance.findUniqueOrThrow({ where: { id: first } });
    expect(row.status).toBe('retard');
  });

  it('un pointage supprimé puis ressaisi est réactivé, pas dupliqué', async () => {
    const first = uuidv7();
    await push(ctx, foreman, [
      mutation('attendance', 'create', first, pointage()),
      mutation('attendance', 'delete', first),
    ]);
    const { results } = await push(ctx, foreman, [
      mutation('attendance', 'create', uuidv7(), pointage({ status: 'retard' })),
    ]);
    expect(results[0]).toMatchObject({ status: 'merged', canonicalId: first, needsReview: false });
    const rows = await ctx.prisma.attendance.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'retard', deletedAt: null, needsReview: false });
  });
});

describe('éléments verrouillés', () => {
  let attendanceId: string;
  beforeEach(async () => {
    attendanceId = uuidv7();
    await push(ctx, foreman, [mutation('attendance', 'create', attendanceId, pointage())]);
    // Validation par le conducteur de travaux.
    await http(ctx)
      .post('/attendance/validate')
      .set('Authorization', `Bearer ${manager.token}`)
      .send({ projectId: site.projectId, from: '2026-11-11', to: '2026-11-11' })
      .expect(200);
  });

  it('refuse au chef de chantier de modifier ou supprimer un pointage validé', async () => {
    const { results } = await push(ctx, foreman, [
      mutation('attendance', 'update', attendanceId, { status: 'absent' }),
      mutation('attendance', 'delete', attendanceId),
      mutation('attendance', 'create', uuidv7(), pointage({ status: 'absent' })),
    ]);
    expect(results.map((r) => r.error?.code)).toEqual(['locked', 'locked', 'locked']);
    const row = await ctx.prisma.attendance.findUniqueOrThrow({ where: { id: attendanceId } });
    expect(row).toMatchObject({ status: 'present', deletedAt: null });
    expect(await ctx.prisma.auditLog.count({ where: { entity: 'attendance' } })).toBe(0);
  });

  it('autorise un responsable, avec trace avant / après dans le journal d’audit', async () => {
    const { results } = await push(ctx, manager, [
      mutation('attendance', 'update', attendanceId, { status: 'absent' }),
    ]);
    expect(results[0]!.status).toBe('applied');

    const traces = await ctx.prisma.auditLog.findMany({ where: { entity: 'attendance' } });
    expect(traces).toHaveLength(1);
    expect(traces[0]).toMatchObject({
      action: 'attendance.update_locked',
      userId: manager.userId,
      entityId: attendanceId,
      deviceId: manager.deviceId,
    });
    expect(traces[0]!.before).toMatchObject({ status: 'present' });
    expect(traces[0]!.after).toMatchObject({ status: 'absent' });
  });
});

describe('validation des données', () => {
  it('refuse champs inconnus, identifiants forgés et lots trop gros', async () => {
    const { results } = await push(ctx, owner, [
      // Tentative de forcer l'entreprise ou la validation depuis le téléphone.
      mutation('worker', 'create', uuidv7(), { name: 'X', companyId: uuidv7() }),
      mutation(
        'attendance',
        'create',
        uuidv7(),
        pointage({ validatedAt: new Date().toISOString() }),
      ),
      mutation('attendance', 'create', uuidv7(), pointage({ date: '2026-13-45' })),
      mutation('lot', 'create', uuidv7(), { projectId: uuidv7(), name: 'Lot orphelin' }),
      mutation('projectMember', 'update', uuidv7(), { projectId: site.projectId }),
      mutation('worker', 'update', uuidv7(), { name: 'Fantôme' }),
    ]);
    expect(results.map((r) => r.error?.code)).toEqual([
      'validation',
      'validation',
      'validation',
      'invalid_reference',
      'validation',
      'not_found',
    ]);

    const auth = { Authorization: `Bearer ${owner.token}` };
    const tooMany = Array.from({ length: 51 }, () =>
      mutation('worker', 'create', uuidv7(), { name: 'X' }),
    );
    await http(ctx)
      .post('/sync/push')
      .set(auth)
      .send({ deviceId: owner.deviceId, mutations: tooMany })
      .expect(400);
    await http(ctx)
      .post('/sync/push')
      .set(auth)
      .send({ deviceId: owner.deviceId, mutations: [{ entity: 'worker' }] })
      .expect(400);
  });

  it('conserve les montants FCFA au-delà de 2 milliards', async () => {
    const id = uuidv7();
    await push(ctx, owner, [
      mutation('project', 'create', id, { name: 'Grand marché', contractAmount: 3_500_000_000 }),
    ]);
    const { changes } = await pullAll(ctx, owner);
    expect(changes.find((c) => c.id === id)!.data.contractAmount).toBe(3_500_000_000);
  });
});
