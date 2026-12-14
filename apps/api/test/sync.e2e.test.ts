/**
 * Tests de bout en bout du cœur du produit : le VRAI moteur client (@chantier/sync-client,
 * IndexedDB simulé) contre la VRAIE API et un vrai PostgreSQL, avec pannes réseau simulées.
 */
import 'fake-indexeddb/auto';
import {
  type FetchRowsRequest,
  type FetchRowsResponse,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  uuidv7,
} from '@chantier/shared';
import { type SyncTransport, LocalDb, SyncClient, TransportError } from '@chantier/sync-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type Account,
  type TestContext,
  addForeman,
  addUser,
  closeTestApp,
  createTestApp,
  http,
  mutation,
  push,
  registerCompany,
  resetDb,
} from './helpers';

let ctx: TestContext;
let owner: Account;
let projectId: string;
let workerIds: string[];

/** Réseau d'un téléphone, avec interrupteur et pannes programmables. */
class PhoneNetwork implements SyncTransport {
  online = true;
  /** La requête atteint le serveur, mais la réponse se perd (coupure en plein envoi). */
  loseNextPushResponse = false;
  pushRequests = 0;

  constructor(private readonly account: Account) {}

  private get auth() {
    return { Authorization: `Bearer ${this.account.token}` };
  }

  async push(request: PushRequest): Promise<PushResponse> {
    if (!this.online) throw new TransportError('network');
    this.pushRequests += 1;
    const res = await http(ctx).post('/sync/push').set(this.auth).send(request);
    if (this.loseNextPushResponse) {
      this.loseNextPushResponse = false;
      throw new TransportError('network', 'réponse perdue');
    }
    if (res.status !== 200) throw new TransportError(res.status === 401 ? 'auth' : 'server');
    return res.body as PushResponse;
  }

  async pull(cursor: number, limit: number): Promise<PullResponse> {
    if (!this.online) throw new TransportError('network');
    const res = await http(ctx).get('/sync/pull').query({ cursor, limit }).set(this.auth);
    if (res.status !== 200) throw new TransportError(res.status === 401 ? 'auth' : 'server');
    return res.body as PullResponse;
  }

  async fetchRows(request: FetchRowsRequest): Promise<FetchRowsResponse> {
    if (!this.online) throw new TransportError('network');
    const res = await http(ctx).post('/sync/fetch').set(this.auth).send(request);
    if (res.status !== 200) throw new TransportError(res.status === 401 ? 'auth' : 'server');
    return res.body as FetchRowsResponse;
  }
}

async function phoneFor(account: Account, options: { pushBatchSize?: number } = {}) {
  const network = new PhoneNetwork(account);
  const db = new LocalDb(`phone-${uuidv7()}`);
  const client = new SyncClient(db, network, options);
  await client.bindUser(account.userId);
  return { network, db, client };
}

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(() => closeTestApp(ctx));

beforeEach(async () => {
  await resetDb(ctx.prisma);
  owner = await registerCompany(ctx);
  projectId = uuidv7();
  workerIds = Array.from({ length: 6 }, () => uuidv7());
  const names = [
    'Modou Fall',
    'Ibrahima Sarr',
    'Cheikh Diop',
    'Mamadou Ba',
    'Ousmane Sow',
    'Abdou Ndiaye',
  ];
  const { results } = await push(ctx, owner, [
    mutation('project', 'create', projectId, {
      name: 'Immeuble R+2 – Mermoz',
      contractAmount: 250_000_000,
    }),
    ...workerIds.flatMap((id, i) => [
      mutation('worker', 'create', id, { name: names[i], dailyRate: 5000 + i * 500 }),
      mutation('projectWorker', 'create', uuidv7(), { projectId, workerId: id }),
    ]),
  ]);
  expect(results.every((r) => r.status === 'applied')).toBe(true);
});

const TODAY = '2026-11-11';

describe('scénario terrain : pointage hors ligne', () => {
  it('le chef de chantier pointe sans réseau, ferme l’application, retrouve le réseau : tout est synchronisé, sans doublon', async () => {
    const foreman = await addForeman(ctx, owner, projectId);
    const phone = await phoneFor(foreman, { pushBatchSize: 4 });

    // Le matin, au bureau : première synchronisation.
    await phone.client.sync();
    expect(await phone.db.worker.count()).toBe(6);

    // Sur le chantier : plus de réseau.
    phone.network.online = false;
    for (const workerId of workerIds) {
      await phone.client.create('attendance', {
        projectId,
        workerId,
        date: TODAY,
        status: 'present',
      });
    }
    await phone.client.update(
      'attendance',
      (await phone.db.attendance.filter((row) => row.workerId === workerIds[5]).first())!.id,
      { status: 'absent' },
    );
    await phone.client.sync();
    expect(phone.client.getStatus().lastError).toBe('network');
    expect(await ctx.prisma.attendance.count()).toBe(0);

    // L'application est fermée puis rouverte : nouvelle instance, même base locale.
    const dbName = phone.db.name;
    phone.db.close();
    const reopenedDb = new LocalDb(dbName);
    const network = new PhoneNetwork(foreman);
    const reopened = new SyncClient(reopenedDb, network, { pushBatchSize: 4 });
    expect(await reopenedDb.outbox.count()).toBe(6); // rien n'a été perdu

    // Le réseau revient, mais coupe au milieu du premier envoi.
    network.loseNextPushResponse = true;
    await reopened.sync();
    expect(reopened.getStatus().lastError).toBe('network');
    expect(await ctx.prisma.attendance.count()).toBe(4); // le serveur a bien reçu le 1er lot
    expect(await reopenedDb.outbox.count()).toBe(6); // …mais le téléphone ne le sait pas

    // Nouvel essai : le premier lot est rejoué, puis le reste part.
    const report = await reopened.sync();
    expect(reopened.getStatus()).toMatchObject({ phase: 'idle', lastError: null });
    expect(report.pushed).toBe(6);
    expect(await reopenedDb.outbox.count()).toBe(0);

    // Côté serveur : exactement un pointage par ouvrier, avec la correction.
    const rows = await ctx.prisma.attendance.findMany({ orderBy: { workerId: 'asc' } });
    expect(rows).toHaveLength(6);
    expect(new Set(rows.map((r) => r.workerId)).size).toBe(6);
    expect(rows.filter((r) => r.status === 'absent').map((r) => r.workerId)).toEqual([
      workerIds[5],
    ]);
    expect(rows.every((r) => r.createdBy === foreman.userId)).toBe(true);
    expect(await ctx.prisma.syncMutation.count({ where: { entity: 'attendance' } })).toBe(6);

    // Côté téléphone : même contenu, lignes maintenant confirmées par le serveur.
    const local = await reopenedDb.attendance.toArray();
    expect(local).toHaveLength(6);
    expect(local.every((r) => typeof r.serverSeq === 'number')).toBe(true);

    // Une synchro de plus ne change rien.
    await reopened.sync();
    expect(await ctx.prisma.attendance.count()).toBe(6);
  });

  it('le téléphone du chef de chantier ne contient jamais de salaire ni de montant', async () => {
    const foreman = await addForeman(ctx, owner, projectId);
    const phone = await phoneFor(foreman);
    await phone.client.sync();

    const everything = JSON.stringify([
      await phone.db.worker.toArray(),
      await phone.db.project.toArray(),
    ]);
    expect(everything).toContain('Modou Fall');
    expect(everything).not.toMatch(/dailyRate|contractAmount|internalBudget/);
  });
});

describe('scénario terrain : deux téléphones', () => {
  it('deux chefs pointent le même ouvrier hors ligne : une seule ligne, signalée « à vérifier », identique partout', async () => {
    const amadou = await phoneFor(await addForeman(ctx, owner, projectId));
    const fatou = await phoneFor(await addForeman(ctx, owner, projectId));
    await amadou.client.sync();
    await fatou.client.sync();

    const workerId = workerIds[0]!;
    amadou.network.online = false;
    fatou.network.online = false;
    await amadou.client.create('attendance', {
      projectId,
      workerId,
      date: TODAY,
      status: 'present',
      overtimeHours: 2,
    });
    const fatouLocalId = await fatou.client.create('attendance', {
      projectId,
      workerId,
      date: TODAY,
      status: 'absent',
    });

    amadou.network.online = true;
    fatou.network.online = true;
    await amadou.client.sync();
    const report = await fatou.client.sync();
    await amadou.client.sync(); // Amadou récupère la fusion

    expect(report.merged).toBe(1);
    expect(await ctx.prisma.attendance.count()).toBe(1);

    const a = await amadou.db.attendance.toArray();
    const f = await fatou.db.attendance.toArray();
    expect(a).toHaveLength(1);
    expect(f).toHaveLength(1);
    expect(f[0]!.id).toBe(a[0]!.id);
    expect(f[0]!.id).not.toBe(fatouLocalId); // la copie locale de Fatou a été remplacée
    for (const row of [a[0]!, f[0]!]) {
      expect(row).toMatchObject({ status: 'absent', overtimeHours: 2, needsReview: true });
    }
  });

  it('modifications croisées d’un ouvrier : les deux champs sont conservés sur les deux téléphones', async () => {
    const manager = await addUser(ctx, owner, 'manager');
    const office = await phoneFor(owner);
    const field = await phoneFor(manager);
    await office.client.sync();
    await field.client.sync();

    const workerId = workerIds[1]!;
    field.network.online = false;
    await field.client.update('worker', workerId, { trade: 'ferrailleur' });
    await office.client.update('worker', workerId, { dailyRate: 7500 });
    await office.client.sync();

    field.network.online = true;
    await field.client.sync();
    await office.client.sync();

    for (const phone of [office, field]) {
      expect(await phone.db.worker.get(workerId)).toMatchObject({
        name: 'Ibrahima Sarr',
        trade: 'ferrailleur',
        dailyRate: 7500,
      });
    }
  });

  it('une saisie refusée reste sur le téléphone, avec son motif, et ne bloque pas la suite', async () => {
    const foreman = await addForeman(ctx, owner, projectId);
    const phone = await phoneFor(foreman);
    await phone.client.sync();

    // Le pointage d'hier a été validé au bureau pendant que le chef était hors ligne.
    const yesterday = uuidv7();
    await push(ctx, foreman, [
      mutation('attendance', 'create', yesterday, {
        projectId,
        workerId: workerIds[0],
        date: '2026-11-10',
        status: 'present',
      }),
    ]);
    await phone.client.sync();
    await ctx.prisma.attendance.update({
      where: { id: yesterday },
      data: { validatedAt: new Date() },
    });

    await phone.client.update('attendance', yesterday, { status: 'absent' }); // sera refusé
    await phone.client.create('attendance', {
      projectId,
      workerId: workerIds[1]!,
      date: TODAY,
      status: 'present',
    });
    const report = await phone.client.sync();

    expect(report).toMatchObject({ pushed: 1, rejected: 1 });
    const stuck = await phone.db.outbox.toArray();
    expect(stuck).toHaveLength(1);
    expect(stuck[0]).toMatchObject({ status: 'error', lastError: { code: 'locked' } });
    expect(await ctx.prisma.attendance.count()).toBe(2);
    // La synchronisation elle-même a réussi : l'erreur est portée par l'élément, pas par le réseau.
    expect(phone.client.getStatus().lastError).toBeNull();
  });

  it('session révoquée : la synchro signale « reconnexion », les saisies restent en file', async () => {
    const foreman = await addForeman(ctx, owner, projectId);
    const phone = await phoneFor(foreman);
    await phone.client.sync();
    await phone.client.create('attendance', {
      projectId,
      workerId: workerIds[2]!,
      date: TODAY,
      status: 'present',
    });

    await http(ctx)
      .post(`/users/${foreman.userId}/revoke-sessions`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);

    await phone.client.sync();
    expect(phone.client.getStatus().lastError).toBe('auth');
    expect(await phone.db.outbox.count()).toBe(1);
    expect(await ctx.prisma.attendance.count()).toBe(0);
  });
});
