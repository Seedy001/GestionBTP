import { type ClientLinkCreated, type ClientView, uuidv7 } from '@chantier/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { maskUrl } from '../src/lib/log';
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

/** Étape 7 : avancement par lot (quantités), validation par le bureau, page du client. */

let ctx: TestContext;
let storage: MemoryPhotoStorage;
let owner: Account;
let manager: Account;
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
  manager = await addUser(ctx, owner, 'manager');
  mine = await seedSite(ctx, owner);
  other = await seedSite(ctx, owner);
  foreman = await addForeman(ctx, owner, mine.projectId);
  // Le lot « Gros œuvre » se suit en m² : 200 m² prévus.
  const { results } = await push(ctx, owner, [
    mutation('lot', 'update', mine.lotId, {
      unit: 'm2',
      plannedQuantity: 200,
      plannedStart: '2026-12-01',
      plannedEnd: '2026-12-31',
    }),
  ]);
  expect(results[0]!.status).toBe('applied');
});

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0]);

const reading = (overrides: Record<string, unknown> = {}) => ({
  projectId: mine.projectId,
  lotId: mine.lotId,
  date: '2026-12-16',
  percent: 25,
  quantity: 50,
  ...overrides,
});

const bearer = (account: Account) => ({ Authorization: `Bearer ${account.token}` });

const validate = (account: Account, ids: string[]) =>
  http(ctx).post('/progress/validate').set(bearer(account)).send({ ids });

const confirm = (account: Account, ids: string[]) =>
  http(ctx).post('/progress/confirm').set(bearer(account)).send({ ids });

async function createLink(projectId = mine.projectId): Promise<ClientLinkCreated> {
  const res = await http(ctx)
    .post('/client-links')
    .set(bearer(owner))
    .send({ projectId, label: 'M. Diop (maître d’ouvrage)' })
    .expect(201);
  return res.body as ClientLinkCreated;
}

describe('quantités par lot', () => {
  it('le lot garde unité et quantité prévue ; le relevé, la quantité faite', async () => {
    const id = uuidv7();
    const { results } = await push(ctx, foreman, [
      mutation('progressEntry', 'create', id, reading()),
    ]);
    expect(results[0]!.status).toBe('applied');

    const { changes } = await pullAll(ctx, foreman);
    expect(changes.find((c) => c.id === mine.lotId)?.data).toMatchObject({
      unit: 'm2',
      plannedQuantity: 200,
    });
    expect(changes.find((c) => c.id === id)?.data).toMatchObject({
      quantity: 50,
      needsReview: false,
      validatedAt: null,
    });
  });

  it('le téléphone ne peut pas se déclarer « validé » ni « vérifié »', async () => {
    const { results } = await push(ctx, foreman, [
      mutation('progressEntry', 'create', uuidv7(), {
        ...reading(),
        validatedAt: '2026-12-16T10:00:00.000Z',
      }),
    ]);
    expect(results[0]!.status).toBe('rejected');
  });

  it('deux relevés différents du même jour : le plus avancé, « à vérifier »', async () => {
    const first = uuidv7();
    await push(ctx, foreman, [mutation('progressEntry', 'create', first, reading())]);
    const second = await push(ctx, owner, [
      mutation('progressEntry', 'create', uuidv7(), reading({ percent: 30, quantity: 60 })),
    ]);
    expect(second.results[0]).toMatchObject({ status: 'merged', canonicalId: first });
    const row = await ctx.prisma.progressEntry.findUniqueOrThrow({ where: { id: first } });
    expect(Number(row.quantity)).toBe(60);
    expect(Number(row.percent)).toBe(30);
    expect(row.needsReview).toBe(true);
  });

  it('le même relevé envoyé deux fois n’est pas « à vérifier »', async () => {
    const first = uuidv7();
    await push(ctx, foreman, [mutation('progressEntry', 'create', first, reading())]);
    await push(ctx, owner, [mutation('progressEntry', 'create', uuidv7(), reading())]);
    const row = await ctx.prisma.progressEntry.findUniqueOrThrow({ where: { id: first } });
    expect(row.needsReview).toBe(false);
  });
});

describe('validation des relevés par le bureau', () => {
  it('« à vérifier » bloque la validation tant que le bureau n’a pas confirmé', async () => {
    const first = uuidv7();
    await push(ctx, foreman, [mutation('progressEntry', 'create', first, reading())]);
    await push(ctx, owner, [
      mutation('progressEntry', 'create', uuidv7(), reading({ quantity: 70, percent: 35 })),
    ]);

    const refused = await validate(manager, [first]).expect(409);
    expect(refused.body.error.code).toBe('needs_review');

    const confirmed = await confirm(manager, [first]).expect(200);
    expect(confirmed.body).toEqual({ confirmed: 1 });
    const done = await validate(manager, [first]).expect(200);
    expect(done.body).toEqual({ validated: 1 });

    const row = await ctx.prisma.progressEntry.findUniqueOrThrow({ where: { id: first } });
    expect(row.validatedBy).toBe(manager.userId);
    expect(row.validatedAt).not.toBeNull();
    expect(
      await ctx.prisma.auditLog.count({
        where: { action: { in: ['progress.validated', 'progress.review_confirmed'] } },
      }),
    ).toBe(2);

    // Les téléphones apprennent la validation.
    const { changes } = await pullAll(ctx, foreman);
    expect(changes.find((c) => c.id === first)?.data.validatedAt).toEqual(expect.any(String));
  });

  it('seuls le patron et le conducteur de travaux valident', async () => {
    const id = uuidv7();
    await push(ctx, foreman, [mutation('progressEntry', 'create', id, reading())]);
    await validate(foreman, [id]).expect(403);
    const accountant = await addUser(ctx, owner, 'accountant');
    await validate(accountant, [id]).expect(403);
  });

  it('les relevés d’une autre entreprise sont ignorés', async () => {
    const id = uuidv7();
    await push(ctx, foreman, [mutation('progressEntry', 'create', id, reading())]);
    const stranger = await registerCompany(ctx);
    const res = await validate(stranger, [id]).expect(200);
    expect(res.body).toEqual({ validated: 0 });
  });

  it('relevé validé : verrouillé pour le chef, corrigeable par le bureau avec trace', async () => {
    const id = uuidv7();
    await push(ctx, foreman, [mutation('progressEntry', 'create', id, reading())]);
    await validate(owner, [id]).expect(200);

    const locked = await push(ctx, foreman, [
      mutation('progressEntry', 'update', id, { quantity: 90 }),
    ]);
    expect(locked.results[0]!.error?.code).toBe('locked');

    const fixed = await push(ctx, manager, [
      mutation('progressEntry', 'update', id, { quantity: 55 }),
    ]);
    expect(fixed.results[0]!.status).toBe('applied');
    expect(
      await ctx.prisma.auditLog.count({ where: { entity: 'progressEntry', entityId: id } }),
    ).toBe(1);
  });
});

describe('photos choisies pour le client', () => {
  it('seul le bureau choisit les photos montrées au client', async () => {
    const id = uuidv7();
    const photo = {
      projectId: mine.projectId,
      caption: 'Dalle coulée',
      takenAt: '2026-12-16T10:00:00.000Z',
    };
    await push(ctx, foreman, [mutation('photo', 'create', id, photo)]);
    const refused = await push(ctx, foreman, [
      mutation('photo', 'update', id, { clientVisible: true }),
    ]);
    expect(refused.results[0]!.error?.code).toBe('forbidden');
    const accepted = await push(ctx, manager, [
      mutation('photo', 'update', id, { clientVisible: true }),
    ]);
    expect(accepted.results[0]!.status).toBe('applied');
  });
});

describe('liens de lecture du client', () => {
  it('le bureau crée, liste et retire un lien ; le jeton n’est jamais gardé en clair', async () => {
    const link = await createLink();
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const stored = await ctx.prisma.clientLink.findUniqueOrThrow({ where: { id: link.id } });
    expect(stored.tokenHash).not.toBe(link.token);
    expect(JSON.stringify(stored)).not.toContain(link.token);

    const list = await http(ctx)
      .get('/client-links')
      .query({ projectId: mine.projectId })
      .set(bearer(manager))
      .expect(200);
    expect(list.body).toEqual([expect.objectContaining({ id: link.id, lastViewedAt: null })]);
    expect(list.body[0]).not.toHaveProperty('token');

    await http(ctx).get(`/public/client/${link.token}`).expect(200);
    await http(ctx).delete(`/client-links/${link.id}`).set(bearer(owner)).expect(204);
    await http(ctx).get(`/public/client/${link.token}`).expect(404);
    expect(
      await ctx.prisma.auditLog.count({
        where: { action: { in: ['client_link.created', 'client_link.revoked'] } },
      }),
    ).toBe(2);
  });

  it('le chef de chantier et le comptable ne gèrent pas les liens', async () => {
    await http(ctx)
      .post('/client-links')
      .set(bearer(foreman))
      .send({ projectId: mine.projectId, label: 'Client' })
      .expect(403);
    const accountant = await addUser(ctx, owner, 'accountant');
    await http(ctx)
      .get('/client-links')
      .query({ projectId: mine.projectId })
      .set(bearer(accountant))
      .expect(403);
  });

  it('pas de lien pour le chantier d’une autre entreprise', async () => {
    const stranger = await registerCompany(ctx);
    await http(ctx)
      .post('/client-links')
      .set(bearer(stranger))
      .send({ projectId: mine.projectId, label: 'Client' })
      .expect(404);
  });

  it('le jeton n’apparaît pas dans les journaux du serveur', () => {
    const token = 'a'.repeat(43);
    expect(maskUrl(`/public/client/${token}/photos/x?y=1`)).toBe('/public/client/***/photos/x?y=1');
    expect(maskUrl('/sync/pull?cursor=3')).toBe('/sync/pull?cursor=3');
  });

  it('un jeton inconnu ou mal formé ne montre rien', async () => {
    await http(ctx)
      .get(`/public/client/${'a'.repeat(43)}`)
      .expect(404);
    await http(ctx).get('/public/client/court').expect(400);
  });
});

describe('page du client', () => {
  async function prepare() {
    const validated = uuidv7();
    const pending = uuidv7();
    const shown = uuidv7();
    const hidden = uuidv7();
    await push(ctx, foreman, [
      mutation('progressEntry', 'create', validated, reading({ note: 'Modou a coulé la dalle' })),
      mutation('photo', 'create', shown, {
        projectId: mine.projectId,
        lotId: mine.lotId,
        caption: 'Dalle coulée',
        takenAt: '2026-12-16T10:00:00.000Z',
      }),
      mutation('photo', 'create', hidden, {
        projectId: mine.projectId,
        caption: 'Fissure à reprendre',
        takenAt: '2026-12-16T11:00:00.000Z',
      }),
    ]);
    await validate(owner, [validated]).expect(200);
    // Relevé plus récent, pas encore validé : le client ne le voit pas.
    await push(ctx, foreman, [
      mutation('progressEntry', 'create', pending, reading({ date: '2026-12-17', quantity: 120 })),
    ]);
    for (const id of [shown, hidden]) {
      await http(ctx)
        .put(`/photos/${id}/file`)
        .set(bearer(foreman))
        .set('Content-Type', 'image/jpeg')
        .send(JPEG)
        .expect(204);
    }
    await push(ctx, owner, [mutation('photo', 'update', shown, { clientVisible: true })]);
    return { shown, hidden };
  }

  it('avancement validé, planning et photos choisies ; aucun montant ni nom', async () => {
    const { shown, hidden } = await prepare();
    const link = await createLink();
    const res = await http(ctx).get(`/public/client/${link.token}`).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const view = res.body as ClientView;

    expect(view.project.name).toBe('Villa – Almadies');
    expect(view.lastValidatedDate).toBe('2026-12-16');
    const lot = view.lots.find((l) => l.name === 'Gros œuvre');
    expect(lot).toMatchObject({
      unit: 'm2',
      plannedQuantity: 200,
      doneQuantity: 50,
      percent: 25,
      state: 'in_progress',
      plannedStart: '2026-12-01',
      plannedEnd: '2026-12-31',
    });
    expect(view.photos.map((p) => p.id)).toEqual([shown]);
    expect(view.photos[0]).toMatchObject({ caption: 'Dalle coulée', lotName: 'Gros œuvre' });

    const text = JSON.stringify(view);
    // Ni montant (marché, lot, salaire), ni ouvrier, ni note interne du chef.
    expect(text).not.toMatch(/amount|dailyRate|85000000|40000000/i);
    expect(text).not.toContain('Modou');
    expect(text).not.toContain(hidden);

    // La visite est notée (une fois par heure au plus).
    const stored = await ctx.prisma.clientLink.findUniqueOrThrow({ where: { id: link.id } });
    expect(stored.lastViewedAt).not.toBeNull();
  });

  it('le client ne voit que les photos choisies de son chantier', async () => {
    const { shown, hidden } = await prepare();
    const link = await createLink();
    const ok = await http(ctx).get(`/public/client/${link.token}/photos/${shown}`).expect(200);
    expect(ok.headers['content-type']).toBe('image/jpeg');
    await http(ctx).get(`/public/client/${link.token}/photos/${hidden}`).expect(404);

    // Le lien d'un autre chantier n'ouvre pas cette photo.
    const otherLink = await createLink(other.projectId);
    await http(ctx).get(`/public/client/${otherLink.token}/photos/${shown}`).expect(404);
  });

  it('PDF d’avancement pour le client et pour le bureau', async () => {
    await prepare();
    const link = await createLink();
    const publicPdf = await http(ctx)
      .get(`/public/client/${link.token}/pdf`)
      .buffer(true)
      .expect(200);
    expect(publicPdf.headers['content-type']).toBe('application/pdf');
    expect(publicPdf.headers['content-disposition']).toContain('avancement-');

    const office = await http(ctx)
      .get('/exports/progress')
      .query({ projectId: mine.projectId })
      .set(bearer(foreman))
      .buffer(true)
      .expect(200);
    expect(office.headers['content-type']).toBe('application/pdf');

    // Le chef de chantier n'a pas le PDF d'un chantier qui n'est pas le sien.
    await http(ctx)
      .get('/exports/progress')
      .query({ projectId: other.projectId })
      .set(bearer(foreman))
      .expect(404);
  });

  it('chantier supprimé : le lien ne montre plus rien', async () => {
    const link = await createLink();
    await push(ctx, owner, [mutation('project', 'delete', mine.projectId)]);
    await http(ctx).get(`/public/client/${link.token}`).expect(404);
  });
});
