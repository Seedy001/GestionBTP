import { DEFAULT_PAYROLL_RULES, uuidv7 } from '@chantier/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type Account,
  type TestContext,
  addUser,
  closeTestApp,
  createTestApp,
  http,
  mutation,
  push,
  registerCompany,
  resetDb,
  seedSite,
} from './helpers';

let ctx: TestContext;
let owner: Account;
let manager: Account;
let site: { projectId: string; workerId: string; lotId: string };

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(() => closeTestApp(ctx));
beforeEach(async () => {
  await resetDb(ctx.prisma);
  owner = await registerCompany(ctx);
  manager = await addUser(ctx, owner, 'manager');
  site = await seedSite(ctx, owner); // taux journalier 6 000 → 750 FCFA de l'heure
});

const bearer = (account: Account) => ({ Authorization: `Bearer ${account.token}` });

/** Pointe l'ouvrier présent sur les jours donnés ; renvoie les identifiants des pointages. */
async function pointer(days: string[], extra: Record<string, unknown> = {}): Promise<string[]> {
  const ids = days.map(() => uuidv7());
  const { results } = await push(
    ctx,
    owner,
    days.map((date, i) =>
      mutation('attendance', 'create', ids[i]!, {
        projectId: site.projectId,
        workerId: site.workerId,
        date,
        status: 'present',
        ...extra,
      }),
    ),
  );
  expect(results.every((r) => r.status === 'applied')).toBe(true);
  return ids;
}

const validate = (from: string, to: string) =>
  http(ctx)
    .post('/attendance/validate')
    .set(bearer(manager))
    .send({ projectId: site.projectId, from, to })
    .expect(200);

const preview = (account: Account, from: string, to: string) =>
  http(ctx)
    .get('/payroll/preview')
    .set(bearer(account))
    .query({ projectId: site.projectId, from, to });

const close = (account: Account, from: string, to: string) =>
  http(ctx)
    .post('/payroll/close')
    .set(bearer(account))
    .send({ projectId: site.projectId, from, to });

// Semaine du lundi 7 au dimanche 13 décembre 2026.
const WEEK = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'];

describe('paie : aperçu et clôture', () => {
  it('ne compte que les pointages validés et refuse la clôture tant qu’il en reste', async () => {
    await pointer(WEEK);
    const before = await preview(owner, '2026-12-07', '2026-12-13').expect(200);
    expect(before.body).toMatchObject({ unvalidated: 6, total: 0, lines: [] });

    const refused = await close(owner, '2026-12-07', '2026-12-13').expect(409);
    expect(refused.body.error.code).toBe('not_validated');

    await validate('2026-12-07', '2026-12-13');
    const after = await preview(owner, '2026-12-07', '2026-12-13').expect(200);
    // 48 h : 40 h au taux de base + 8 h à +15 % (900 FCFA de majoration).
    expect(after.body.lines[0]).toMatchObject({
      daysWorked: 6,
      premiums: 900,
      gross: 36_900,
      belowSmig: false,
    });
    expect(after.body.unvalidated).toBe(0);

    const closed = await close(owner, '2026-12-07', '2026-12-13').expect(201);
    expect(closed.body).toMatchObject({ status: 'cloturee', total: 36_900 });
    expect(closed.body.lines).toHaveLength(1);

    const lines = await ctx.prisma.payLine.findMany();
    expect(lines.map((l) => Number(l.gross))).toEqual([36_900]);
    const log = await ctx.prisma.auditLog.findFirst({ where: { action: 'pay_period.closed' } });
    expect(log?.after).toMatchObject({ total: 36_900, workers: 1 });
  });

  it('verrouille les pointages de la paie clôturée pour tout le monde, patron compris', async () => {
    const [mondayId] = await pointer(WEEK);
    await validate('2026-12-07', '2026-12-13');
    await close(manager, '2026-12-07', '2026-12-13').expect(201);

    const { results } = await push(ctx, owner, [
      mutation('attendance', 'update', mondayId!, { status: 'absent' }),
      mutation('attendance', 'delete', mondayId!),
      mutation('attendance', 'create', uuidv7(), {
        projectId: site.projectId,
        workerId: site.workerId,
        date: '2026-12-13',
        status: 'present',
      }),
    ]);
    expect(results.map((r) => r.error?.code)).toEqual(['locked', 'locked', 'locked']);

    // Le lendemain de la période reste libre.
    const next = await push(ctx, owner, [
      mutation('attendance', 'create', uuidv7(), {
        projectId: site.projectId,
        workerId: site.workerId,
        date: '2026-12-14',
        status: 'present',
      }),
    ]);
    expect(next.results[0]!.status).toBe('applied');

    const overlap = await close(owner, '2026-12-13', '2026-12-14').expect(409);
    expect(overlap.body.error.code).toBe('period_overlap');
  });

  it('fige la grille à la clôture : la changer ensuite ne modifie pas la paie clôturée', async () => {
    await pointer(WEEK);
    await validate('2026-12-07', '2026-12-13');
    const closed = await close(owner, '2026-12-07', '2026-12-13').expect(201);

    await http(ctx)
      .patch('/company')
      .set(bearer(owner))
      .send({
        payroll: {
          ...DEFAULT_PAYROLL_RULES,
          bands: [
            { upToHour: 48, rate: 25 },
            { upToHour: null, rate: 50 },
          ],
        },
      })
      .expect(200);

    const detail = await http(ctx)
      .get(`/payroll/periods/${closed.body.id}`)
      .set(bearer(owner))
      .expect(200);
    expect(detail.body.total).toBe(36_900);
    expect(detail.body.rules.bands[0].rate).toBe(15);

    const list = await http(ctx)
      .get('/payroll/periods')
      .set(bearer(owner))
      .query({ projectId: site.projectId })
      .expect(200);
    expect(list.body.periods).toEqual([
      expect.objectContaining({
        id: closed.body.id,
        total: 36_900,
        workers: 1,
        status: 'cloturee',
      }),
    ]);
  });

  it('seul le patron rouvre une paie, avec trace ; les pointages redeviennent modifiables', async () => {
    const [mondayId] = await pointer(WEEK);
    await validate('2026-12-07', '2026-12-13');
    const closed = await close(owner, '2026-12-07', '2026-12-13').expect(201);

    await http(ctx)
      .post(`/payroll/periods/${closed.body.id}/reopen`)
      .set(bearer(manager))
      .expect(403);
    await http(ctx)
      .post(`/payroll/periods/${closed.body.id}/reopen`)
      .set(bearer(owner))
      .expect(200);

    const { results } = await push(ctx, owner, [
      mutation('attendance', 'update', mondayId!, { status: 'demi_journee' }),
    ]);
    expect(results[0]!.status).toBe('applied');
    const log = await ctx.prisma.auditLog.findFirst({ where: { action: 'pay_period.reopened' } });
    expect(log?.before).toMatchObject({ total: 36_900 });
    await http(ctx).get(`/payroll/periods/${closed.body.id}`).set(bearer(owner)).expect(404);
  });

  it('réserve la paie aux rôles qui voient les montants', async () => {
    const foreman = await addUser(ctx, owner, 'foreman');
    const accountant = await addUser(ctx, owner, 'accountant');
    await preview(foreman, '2026-12-07', '2026-12-13').expect(403);
    await close(foreman, '2026-12-07', '2026-12-13').expect(403);
    await preview(accountant, '2026-12-07', '2026-12-13').expect(200);
  });

  it('refuse une période de plus de 31 jours', async () => {
    await preview(owner, '2026-12-01', '2027-01-15').expect(400);
  });
});

describe('jours fériés et réglages', () => {
  it('ajoute les fêtes de l’année et majore les heures d’un jour férié travaillé', async () => {
    const fill = await http(ctx)
      .post('/company/holidays/fill')
      .set(bearer(manager))
      .send({ year: 2026 })
      .expect(200);
    expect(fill.body.added).toBe(9);
    const again = await http(ctx)
      .post('/company/holidays/fill')
      .set(bearer(owner))
      .send({ year: 2026 })
      .expect(200);
    expect(again.body.added).toBe(0);

    // Lundi 21 au vendredi 25 décembre (Noël) : 32 h normales + 8 h fériées à +100 %.
    await pointer(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25']);
    await validate('2026-12-21', '2026-12-27');
    const res = await preview(owner, '2026-12-21', '2026-12-27').expect(200);
    expect(res.body.holidays).toEqual([{ date: '2026-12-25', name: 'Noël' }]);
    expect(res.body.lines[0]).toMatchObject({ premiums: 6_000, gross: 36_000 });
    expect(res.body.lines[0].hours.holiday).toBe(8);
  });

  it('ajoute une fête religieuse à la main et refuse un doublon', async () => {
    const created = await http(ctx)
      .post('/company/holidays')
      .set(bearer(owner))
      .send({ date: '2026-03-20', name: 'Korité' })
      .expect(201);
    await http(ctx)
      .post('/company/holidays')
      .set(bearer(owner))
      .send({ date: '2026-03-20', name: 'Korité' })
      .expect(409);
    const list = await http(ctx)
      .get('/company/holidays')
      .set(bearer(owner))
      .query({ year: 2026 })
      .expect(200);
    expect(list.body.holidays).toEqual([
      { id: created.body.holiday.id, date: '2026-03-20', name: 'Korité' },
    ]);
    await http(ctx)
      .delete(`/company/holidays/${created.body.holiday.id}`)
      .set(bearer(owner))
      .expect(200);
  });

  it('le patron change la grille et l’en-tête ; le conducteur ne peut pas', async () => {
    await http(ctx).patch('/company').set(bearer(manager)).send({ ninea: '123' }).expect(403);
    const res = await http(ctx)
      .patch('/company')
      .set(bearer(owner))
      .send({
        ninea: '0012345 2G3',
        address: 'Dakar, Sicap Liberté',
        payroll: { ...DEFAULT_PAYROLL_RULES, lateDeductionHours: 1 },
        logoDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      })
      .expect(200);
    expect(res.body.company).toMatchObject({
      ninea: '0012345 2G3',
      logoDataUrl: expect.any(String),
    });
    expect(res.body.session.settings.payroll.lateDeductionHours).toBe(1);

    // La session suivante porte la nouvelle grille.
    const read = await http(ctx).get('/company').set(bearer(manager)).expect(200);
    expect(read.body.company.settings.payroll.lateDeductionHours).toBe(1);

    // Grille incohérente refusée (dernière tranche bornée).
    await http(ctx)
      .patch('/company')
      .set(bearer(owner))
      .send({ payroll: { ...DEFAULT_PAYROLL_RULES, bands: [{ upToHour: 48, rate: 15 }] } })
      .expect(400);
  });
});
