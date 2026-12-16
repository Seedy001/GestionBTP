import { uuidv7 } from '@chantier/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryPhotoStorage } from '../src/lib/photo-storage';
import {
  type Account,
  type TestContext,
  addForeman,
  addUser,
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

/** Étape 5 : journal du jour, photos, réserves et planning par lot. */

let ctx: TestContext;
let storage: MemoryPhotoStorage;
let owner: Account;
let foreman: Account;
let mine: { projectId: string; workerId: string; lotId: string };
let other: { projectId: string; workerId: string; lotId: string };

beforeAll(async () => {
  storage = new MemoryPhotoStorage();
  ctx = await createTestApp({ photoStorage: storage });
});
afterAll(() => closeTestApp(ctx));
beforeEach(async () => {
  await resetDb(ctx.prisma);
  storage.objects.clear();
  owner = await registerCompany(ctx);
  mine = await seedSite(ctx, owner);
  other = await seedSite(ctx, owner);
  foreman = await addForeman(ctx, owner, mine.projectId);
});

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0]);

const report = (overrides: Record<string, unknown> = {}) => ({
  projectId: mine.projectId,
  date: '2026-12-16',
  weather: 'ensoleille',
  headcount: 8,
  workDone: 'Coulage dalle R+1',
  ...overrides,
});

const photo = (overrides: Record<string, unknown> = {}) => ({
  projectId: mine.projectId,
  caption: 'Ferraillage poutre',
  takenAt: '2026-12-16T10:15:00.000Z',
  ...overrides,
});

describe('journal du jour', () => {
  it('le chef de chantier écrit le journal de son chantier, pas celui d’un autre', async () => {
    const { results } = await push(ctx, foreman, [
      mutation('dailyReport', 'create', uuidv7(), report()),
      mutation('dailyReport', 'create', uuidv7(), report({ projectId: other.projectId })),
    ]);
    expect(results.map((r) => r.status)).toEqual(['applied', 'rejected']);
    expect(results[1]!.error?.code).toBe('forbidden');
  });

  it('deux journaux du même jour (deux téléphones) : rien n’est perdu', async () => {
    const first = uuidv7();
    const second = uuidv7();
    await push(ctx, foreman, [mutation('dailyReport', 'create', first, report())]);
    const { results } = await push(ctx, owner, [
      mutation(
        'dailyReport',
        'create',
        second,
        report({ headcount: 11, weather: 'pluie', workDone: 'Pose des regards' }),
      ),
    ]);
    expect(results[0]).toMatchObject({ status: 'merged', canonicalId: first, needsReview: true });

    const row = await ctx.prisma.dailyReport.findUniqueOrThrow({ where: { id: first } });
    expect(row.workDone).toContain('Coulage dalle R+1');
    expect(row.workDone).toContain('Pose des regards');
    expect(row.headcount).toBe(11);
    expect(row.weather).toBe('pluie');

    // Une photo rattachée au journal fusionné suit la ligne conservée.
    const photoId = uuidv7();
    await push(ctx, owner, [
      mutation('photo', 'create', photoId, photo({ dailyReportId: second })),
    ]);
    const stored = await ctx.prisma.photo.findUniqueOrThrow({ where: { id: photoId } });
    expect(stored.dailyReportId).toBe(first);
  });

  it('le comptable lit le journal mais ne l’écrit pas', async () => {
    const accountant = await addUser(ctx, owner, 'accountant');
    const { results } = await push(ctx, accountant, [
      mutation('dailyReport', 'create', uuidv7(), report()),
    ]);
    expect(results[0]!.error?.code).toBe('forbidden');
  });
});

describe('réserves', () => {
  it('la levée est datée par le serveur, et effacée si la réserve est rouverte', async () => {
    const id = uuidv7();
    await push(ctx, foreman, [
      mutation('punchItem', 'create', id, {
        projectId: mine.projectId,
        lotId: mine.lotId,
        description: 'Fissure enduit façade nord',
        dueDate: '2026-12-20',
      }),
    ]);
    await push(ctx, foreman, [mutation('punchItem', 'update', id, { status: 'levee' })]);
    let row = await ctx.prisma.punchItem.findUniqueOrThrow({ where: { id } });
    expect(row.resolvedAt).toBeInstanceOf(Date);

    const { changes } = await pullAll(ctx, foreman);
    const change = changes.find((c) => c.id === id);
    expect(change?.data).toMatchObject({ status: 'levee', dueDate: '2026-12-20' });
    expect(typeof change?.data.resolvedAt).toBe('string');

    await push(ctx, foreman, [mutation('punchItem', 'update', id, { status: 'en_cours' })]);
    row = await ctx.prisma.punchItem.findUniqueOrThrow({ where: { id } });
    expect(row.resolvedAt).toBeNull();
  });

  it('refuse un lot d’un autre chantier', async () => {
    const { results } = await push(ctx, owner, [
      mutation('punchItem', 'create', uuidv7(), {
        projectId: mine.projectId,
        lotId: other.lotId,
        description: 'Joint carrelage',
      }),
    ]);
    expect(results[0]).toMatchObject({
      status: 'rejected',
      error: { code: 'invalid_reference', message: 'lotId' },
    });
  });

  it('le téléphone ne peut pas écrire lui-même la date de levée', async () => {
    const { results } = await push(ctx, owner, [
      mutation('punchItem', 'create', uuidv7(), {
        projectId: mine.projectId,
        description: 'Porte mal réglée',
        resolvedAt: '2026-12-16T10:00:00.000Z',
      }),
    ]);
    expect(results[0]!.error?.code).toBe('validation');
  });
});

describe('planning par lot', () => {
  it('dates prévues sur le lot, relevé d’avancement unique par lot et par jour', async () => {
    const { results } = await push(ctx, owner, [
      mutation('lot', 'update', mine.lotId, {
        plannedStart: '2026-12-01',
        plannedEnd: '2026-12-31',
      }),
    ]);
    expect(results[0]!.status).toBe('applied');

    const a = uuidv7();
    await push(ctx, foreman, [
      mutation('progressEntry', 'create', a, {
        projectId: mine.projectId,
        lotId: mine.lotId,
        date: '2026-12-16',
        percent: 40,
      }),
    ]);
    const second = await push(ctx, owner, [
      mutation('progressEntry', 'create', uuidv7(), {
        projectId: mine.projectId,
        lotId: mine.lotId,
        date: '2026-12-16',
        percent: 35,
      }),
    ]);
    expect(second.results[0]).toMatchObject({ status: 'merged', canonicalId: a });
    const row = await ctx.prisma.progressEntry.findUniqueOrThrow({ where: { id: a } });
    expect(Number(row.percent)).toBe(40);

    const { changes } = await pullAll(ctx, foreman);
    const lot = changes.find((c) => c.id === mine.lotId);
    expect(lot?.data).toMatchObject({ plannedStart: '2026-12-01', plannedEnd: '2026-12-31' });
    // Le chef de chantier ne voit aucun montant, même sur le lot.
    expect(lot?.data).not.toHaveProperty('amount');
  });

  it('le chef de chantier ne reçoit que les relevés et photos de ses chantiers', async () => {
    await push(ctx, owner, [
      mutation('photo', 'create', uuidv7(), photo({ projectId: other.projectId })),
      mutation('progressEntry', 'create', uuidv7(), {
        projectId: other.projectId,
        lotId: other.lotId,
        date: '2026-12-16',
        percent: 10,
      }),
    ]);
    const { changes } = await pullAll(ctx, foreman);
    expect(changes.filter((c) => c.entity === 'photo' || c.entity === 'progressEntry')).toEqual([]);
  });
});

describe('fichiers des photos', () => {
  const upload = (account: Account, id: string, body: Buffer = JPEG) =>
    http(ctx)
      .put(`/photos/${id}/file`)
      .set('Authorization', `Bearer ${account.token}`)
      .set('Content-Type', 'image/jpeg')
      .send(body);

  it('envoi après la fiche, idempotent, puis lecture', async () => {
    const id = uuidv7();
    await upload(foreman, id).expect(404); // fiche pas encore arrivée
    await push(ctx, foreman, [mutation('photo', 'create', id, photo())]);

    await upload(foreman, id).expect(204);
    await upload(foreman, id).expect(204); // renvoi après une réponse perdue
    expect(storage.objects.size).toBe(1);

    const row = await ctx.prisma.photo.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ uploadStatus: 'envoyee', sizeBytes: JPEG.length });
    expect(row.storageKey).toBe(`${owner.companyId}/${mine.projectId}/${id}.jpg`);

    // Les autres téléphones apprennent que le fichier est arrivé.
    const { changes } = await pullAll(ctx, owner);
    expect(changes.find((c) => c.id === id)?.data).toMatchObject({ uploadStatus: 'envoyee' });

    const res = await http(ctx)
      .get(`/photos/${id}/file`)
      .set('Authorization', `Bearer ${owner.token}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(Buffer.compare(res.body as Buffer, JPEG)).toBe(0);
  });

  it('refuse ce qui n’est pas un JPEG', async () => {
    const id = uuidv7();
    await push(ctx, foreman, [mutation('photo', 'create', id, photo())]);
    await upload(foreman, id, Buffer.from('<svg></svg>')).expect(400);
  });

  it('un chef de chantier ne voit pas les photos d’un autre chantier', async () => {
    const id = uuidv7();
    await push(ctx, owner, [
      mutation('photo', 'create', id, photo({ projectId: other.projectId })),
    ]);
    await upload(owner, id).expect(204);
    await http(ctx)
      .get(`/photos/${id}/file`)
      .set('Authorization', `Bearer ${foreman.token}`)
      .expect(404);
    await upload(foreman, id).expect(404);
  });

  it('une autre entreprise ne voit rien', async () => {
    const id = uuidv7();
    await push(ctx, owner, [mutation('photo', 'create', id, photo())]);
    await upload(owner, id).expect(204);
    const stranger = await registerCompany(ctx, 'Autre entreprise');
    await http(ctx)
      .get(`/photos/${id}/file`)
      .set('Authorization', `Bearer ${stranger.token}`)
      .expect(404);
  });

  it('sans stockage configuré : 503, la fiche reste synchronisée', async () => {
    const bare = await createTestApp({ photoStorage: null });
    try {
      const id = uuidv7();
      await push(bare, owner, [mutation('photo', 'create', id, photo())]);
      await http(bare)
        .put(`/photos/${id}/file`)
        .set('Authorization', `Bearer ${owner.token}`)
        .set('Content-Type', 'image/jpeg')
        .send(JPEG)
        .expect(503);
    } finally {
      await closeTestApp(bare);
    }
  });
});

describe('journal de chantier en PDF', () => {
  const pdf = (account: Account, projectId: string) =>
    http(ctx)
      .get('/exports/daily-report')
      .query({ projectId, date: '2026-12-16' })
      .set('Authorization', `Bearer ${account.token}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

  it('reprend le journal, le pointage et les photos du jour ; chef de chantier : ses chantiers', async () => {
    const photoId = uuidv7();
    await push(ctx, foreman, [
      mutation('dailyReport', 'create', uuidv7(), report({ incidents: 'Pluie à 15 h' })),
      mutation('attendance', 'create', uuidv7(), {
        projectId: mine.projectId,
        workerId: mine.workerId,
        date: '2026-12-16',
        status: 'present',
      }),
      mutation('photo', 'create', photoId, photo()),
    ]);
    await http(ctx)
      .put(`/photos/${photoId}/file`)
      .set('Authorization', `Bearer ${foreman.token}`)
      .set('Content-Type', 'image/jpeg')
      .send(JPEG)
      .expect(204);

    const res = await pdf(foreman, mine.projectId).expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect(res.headers['content-disposition']).toContain('journal-villa-almadies-2026-12-16.pdf');

    await pdf(foreman, other.projectId).expect(404);
    await pdf(owner, other.projectId).expect(200); // jour sans journal : pointage seul
  });
});
