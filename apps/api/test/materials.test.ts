import { uuidv7 } from '@chantier/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type Account,
  type TestContext,
  addForeman,
  addUser,
  closeTestApp,
  createTestApp,
  mutation,
  pullAll,
  push,
  registerCompany,
  resetDb,
  seedSite,
} from './helpers';

/** Étape 6 : matériaux du chantier (catalogue, livraisons, sorties, demandes au bureau). */

let ctx: TestContext;
let owner: Account;
let foreman: Account;
let mine: { projectId: string; workerId: string; lotId: string };
let other: { projectId: string; workerId: string; lotId: string };
let cement: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(() => closeTestApp(ctx));
beforeEach(async () => {
  await resetDb(ctx.prisma);
  owner = await registerCompany(ctx);
  mine = await seedSite(ctx, owner);
  other = await seedSite(ctx, owner);
  foreman = await addForeman(ctx, owner, mine.projectId);
  cement = uuidv7();
  const { results } = await push(ctx, owner, [
    mutation('material', 'create', cement, { name: 'Ciment CPJ 42,5', unit: 'sac' }),
  ]);
  expect(results[0]!.status).toBe('applied');
});

const delivery = (overrides: Record<string, unknown> = {}) => ({
  projectId: mine.projectId,
  materialId: cement,
  type: 'entree',
  quantity: 200,
  voucherNumber: 'BL-0042',
  date: '2026-12-16',
  ...overrides,
});

const request = (overrides: Record<string, unknown> = {}) => ({
  projectId: mine.projectId,
  items: [{ materialId: cement, quantity: 100 }],
  neededBy: '2026-12-18',
  ...overrides,
});

/** Statut d'une demande en base. */
async function statusOf(id: string) {
  return (await ctx.prisma.materialRequest.findUniqueOrThrow({ where: { id } })).status;
}

describe('catalogue des matériaux', () => {
  it('le chef de chantier ajoute un matériau qui manque, sans pouvoir toucher aux autres', async () => {
    const sand = uuidv7();
    const { results } = await push(ctx, foreman, [
      mutation('material', 'create', sand, { name: 'Sable de dune', unit: 'voyage' }),
      mutation('material', 'update', sand, { name: 'Sable de mer' }),
      mutation('material', 'update', cement, { alertThreshold: 20 }),
      mutation('material', 'delete', cement),
    ]);
    expect(results.map((r) => r.status)).toEqual(['applied', 'applied', 'rejected', 'rejected']);
    expect(results[2]!.error?.code).toBe('forbidden');

    const owners = await push(ctx, owner, [
      mutation('material', 'update', sand, { alertThreshold: 1 }),
    ]);
    expect(owners.results[0]!.status).toBe('applied');
  });

  it('le comptable consulte le catalogue mais n’écrit pas', async () => {
    const accountant = await addUser(ctx, owner, 'accountant');
    const { results } = await push(ctx, accountant, [
      mutation('material', 'create', uuidv7(), { name: 'Fer de 10', unit: 'barre' }),
    ]);
    expect(results[0]!.error?.code).toBe('forbidden');
  });

  it('aucun prix ne circule : ni reçu, ni envoyé, même au patron', async () => {
    const { results } = await push(ctx, owner, [
      mutation('material', 'create', uuidv7(), {
        name: 'Gravier',
        unit: 'm3',
        indicativePrice: 15_000,
      }),
      mutation('stockMovement', 'create', uuidv7(), delivery({ unitPrice: 4_500 })),
    ]);
    expect(results.map((r) => r.error?.code)).toEqual(['validation', 'validation']);

    // Prix saisi directement en base (ancienne donnée) : il ne part jamais vers un téléphone.
    await ctx.prisma.material.update({ where: { id: cement }, data: { indicativePrice: 4_500n } });
    await push(ctx, owner, [mutation('material', 'update', cement, { alertThreshold: 10 })]);
    for (const account of [owner, foreman]) {
      const { changes } = await pullAll(ctx, account);
      const row = changes.find((c) => c.entity === 'material' && c.id === cement);
      expect(row?.data).toBeDefined();
      expect(row!.data).not.toHaveProperty('indicativePrice');
    }
  });
});

describe('livraisons et sorties', () => {
  it('le chef de chantier reçoit une livraison avec la photo du bon, puis note une sortie', async () => {
    const supplierId = uuidv7();
    const photoId = uuidv7();
    const entryId = uuidv7();
    const { results } = await push(ctx, foreman, [
      mutation('supplier', 'create', supplierId, { name: 'Sococim Distribution' }),
      mutation(
        'stockMovement',
        'create',
        entryId,
        delivery({ supplierId, voucherPhotoId: photoId }),
      ),
      mutation('stockMovement', 'create', uuidv7(), {
        projectId: mine.projectId,
        materialId: cement,
        type: 'sortie',
        quantity: 35,
        lotId: mine.lotId,
        date: '2026-12-16',
      }),
    ]);
    expect(results.map((r) => r.status)).toEqual(['applied', 'applied', 'applied']);

    const row = await ctx.prisma.stockMovement.findUniqueOrThrow({ where: { id: entryId } });
    expect(row.voucherPhotoId).toBe(photoId);
    expect(row.createdBy).toBe(foreman.userId);
  });

  it('le chef de chantier ne touche pas au stock d’un chantier où il n’est pas', async () => {
    const { results } = await push(ctx, foreman, [
      mutation('stockMovement', 'create', uuidv7(), delivery({ projectId: other.projectId })),
    ]);
    expect(results[0]!.error?.code).toBe('forbidden');

    const { changes } = await pullAll(ctx, foreman);
    const ownerEntry = uuidv7();
    await push(ctx, owner, [
      mutation('stockMovement', 'create', ownerEntry, delivery({ projectId: other.projectId })),
    ]);
    const after = await pullAll(ctx, foreman);
    expect(after.changes.some((c) => c.id === ownerEntry)).toBe(false);
    expect(changes.some((c) => c.entity === 'material' && c.id === cement)).toBe(true);
  });

  it('une sortie ne peut pas viser le lot d’un autre chantier', async () => {
    const { results } = await push(ctx, owner, [
      mutation('stockMovement', 'create', uuidv7(), {
        projectId: mine.projectId,
        materialId: cement,
        type: 'sortie',
        quantity: 5,
        lotId: other.lotId,
        date: '2026-12-16',
      }),
    ]);
    expect(results[0]!.error).toEqual({ code: 'invalid_reference', message: 'lotId' });
  });

  it('quantités : positives pour une entrée, signées pour un ajustement, trois décimales', async () => {
    const { results } = await push(ctx, owner, [
      mutation('stockMovement', 'create', uuidv7(), delivery({ quantity: 0 })),
      mutation('stockMovement', 'create', uuidv7(), delivery({ quantity: -3 })),
      mutation('stockMovement', 'create', uuidv7(), delivery({ quantity: 1.2345 })),
      mutation('stockMovement', 'create', uuidv7(), delivery({ type: 'ajustement', quantity: -3 })),
      mutation('stockMovement', 'create', uuidv7(), delivery({ type: 'ajustement', quantity: 0 })),
      mutation('stockMovement', 'create', uuidv7(), delivery({ quantity: 2.5 })),
    ]);
    expect(results.map((r) => r.status)).toEqual([
      'rejected',
      'rejected',
      'rejected',
      'applied',
      'rejected',
      'applied',
    ]);
  });
});

describe('demandes de matériaux', () => {
  it('suivi complet : demandée par le chantier, validée par le bureau, livrée', async () => {
    const requestId = uuidv7();
    const created = await push(ctx, foreman, [
      mutation('materialRequest', 'create', requestId, request({ note: 'Pour la dalle R+1' })),
    ]);
    expect(created.results[0]!.status).toBe('applied');
    expect(await statusOf(requestId)).toBe('demandee');

    // Le chef de chantier ne valide pas lui-même.
    const selfValidated = await push(ctx, foreman, [
      mutation('materialRequest', 'update', requestId, { status: 'validee' }),
    ]);
    expect(selfValidated.results[0]!.error?.code).toBe('forbidden');

    const validated = await push(ctx, owner, [
      mutation('materialRequest', 'update', requestId, {
        status: 'validee',
        officeNote: 'Livraison jeudi matin',
      }),
    ]);
    expect(validated.results[0]!.status).toBe('applied');
    const row = await ctx.prisma.materialRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect(row.decidedAt).not.toBeNull();

    // Validée : le chef de chantier ne modifie plus les quantités, mais dit la demande livrée.
    const edits = await push(ctx, foreman, [
      mutation('materialRequest', 'update', requestId, {
        items: [{ materialId: cement, quantity: 300 }],
      }),
      mutation('stockMovement', 'create', uuidv7(), delivery({ materialRequestId: requestId })),
      mutation('materialRequest', 'update', requestId, { status: 'livree' }),
    ]);
    expect(edits.results.map((r) => r.status)).toEqual(['rejected', 'applied', 'applied']);
    expect(edits.results[0]!.error?.code).toBe('locked');
    expect(await statusOf(requestId)).toBe('livree');

    const { changes } = await pullAll(ctx, foreman);
    const pulled = changes.find((c) => c.id === requestId);
    expect(pulled?.data).toMatchObject({
      status: 'livree',
      officeNote: 'Livraison jeudi matin',
      items: [{ materialId: cement, quantity: 100 }],
    });
    expect(typeof pulled?.data.decidedAt).toBe('string');
  });

  it('le chef de chantier annule ou corrige sa demande tant qu’elle n’est pas traitée', async () => {
    const first = uuidv7();
    const second = uuidv7();
    const { results } = await push(ctx, foreman, [
      mutation('materialRequest', 'create', first, request()),
      mutation('materialRequest', 'update', first, {
        items: [{ materialId: cement, quantity: 150 }],
      }),
      mutation('materialRequest', 'update', first, { status: 'annulee' }),
      mutation('materialRequest', 'create', second, request()),
      mutation('materialRequest', 'delete', second),
    ]);
    expect(results.map((r) => r.status)).toEqual([
      'applied',
      'applied',
      'applied',
      'applied',
      'applied',
    ]);
    expect(await statusOf(first)).toBe('annulee');

    // Une demande annulée est close pour lui.
    const reopen = await push(ctx, foreman, [
      mutation('materialRequest', 'update', first, { status: 'demandee' }),
    ]);
    expect(reopen.results[0]!.error?.code).toBe('locked');
  });

  it('refusée par le bureau : le chef de chantier ne la supprime plus, ne la réécrit pas', async () => {
    const id = uuidv7();
    await push(ctx, foreman, [mutation('materialRequest', 'create', id, request())]);
    await push(ctx, owner, [
      mutation('materialRequest', 'update', id, {
        status: 'refusee',
        officeNote: 'Stock suffisant',
      }),
    ]);
    const { results } = await push(ctx, foreman, [
      mutation('materialRequest', 'delete', id),
      mutation('materialRequest', 'update', id, { officeNote: 'Non' }),
    ]);
    expect(results.map((r) => r.error?.code)).toEqual(['locked', 'forbidden']);
    expect(await statusOf(id)).toBe('refusee');
  });

  it('le chef de chantier ne crée pas une demande déjà validée ni avec la réponse du bureau', async () => {
    const { results } = await push(ctx, foreman, [
      mutation('materialRequest', 'create', uuidv7(), request({ status: 'validee' })),
      mutation('materialRequest', 'create', uuidv7(), request({ officeNote: 'OK' })),
      mutation('materialRequest', 'create', uuidv7(), request({ projectId: other.projectId })),
    ]);
    expect(results.map((r) => r.error?.code)).toEqual(['forbidden', 'forbidden', 'forbidden']);
  });

  it('les matériaux demandés doivent exister dans l’entreprise', async () => {
    const { results } = await push(ctx, foreman, [
      mutation(
        'materialRequest',
        'create',
        uuidv7(),
        request({ items: [{ materialId: uuidv7(), quantity: 4 }] }),
      ),
      mutation(
        'materialRequest',
        'create',
        uuidv7(),
        request({
          items: [
            { materialId: cement, quantity: 4 },
            { materialId: cement, quantity: 2 },
          ],
        }),
      ),
      mutation('materialRequest', 'create', uuidv7(), request({ items: [] })),
    ]);
    expect(results.map((r) => r.error?.code)).toEqual([
      'invalid_reference',
      'validation',
      'validation',
    ]);
  });

  it('une livraison ne se rattache pas à la demande d’un autre chantier', async () => {
    const otherRequest = uuidv7();
    await push(ctx, owner, [
      mutation('materialRequest', 'create', otherRequest, request({ projectId: other.projectId })),
    ]);
    const { results } = await push(ctx, owner, [
      mutation('stockMovement', 'create', uuidv7(), delivery({ materialRequestId: otherRequest })),
    ]);
    expect(results[0]!.error).toEqual({ code: 'invalid_reference', message: 'materialRequestId' });
  });
});
