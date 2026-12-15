import { uuidv7 } from '@chantier/shared';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { attendanceSheet, daysBetween, lateText } from '../src/modules/exports/documents';
import { toWinAnsi } from '../src/modules/exports/pdf';
import { safeFileName } from '../src/modules/exports/table';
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
  seedSite,
} from './helpers';

let ctx: TestContext;
let owner: Account;
let site: { projectId: string; workerId: string; lotId: string };

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(() => closeTestApp(ctx));
beforeEach(async () => {
  await resetDb(ctx.prisma);
  owner = await registerCompany(ctx);
  site = await seedSite(ctx, owner);
});

const bearer = (account: Account) => ({ Authorization: `Bearer ${account.token}` });
const WEEK = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];

/** Lit une réponse binaire (supertest ne bufferise pas les types inconnus). */
const binary = (
  res: { on: (event: string, listener: (chunk?: Buffer) => void) => void },
  done: (err: Error | null, body: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on('data', (chunk) => chunks.push(chunk!));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};

/** Charge un classeur Excel reçu de l'API. */
async function loadWorkbook(body: unknown): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(new Uint8Array(body as Buffer).buffer);
  return workbook;
}

async function pointAndClose(): Promise<string> {
  const { results } = await push(
    ctx,
    owner,
    WEEK.map((date, i) =>
      mutation('attendance', 'create', uuidv7(), {
        projectId: site.projectId,
        workerId: site.workerId,
        date,
        status: i === 4 ? 'demi_journee' : 'present',
        overtimeHours: i === 0 ? 2 : 0,
      }),
    ),
  );
  expect(results.every((r) => r.status === 'applied')).toBe(true);
  await http(ctx)
    .post('/attendance/validate')
    .set(bearer(owner))
    .send({ projectId: site.projectId, from: '2026-12-07', to: '2026-12-13' })
    .expect(200);
  const closed = await http(ctx)
    .post('/payroll/close')
    .set(bearer(owner))
    .send({ projectId: site.projectId, from: '2026-12-07', to: '2026-12-13' })
    .expect(201);
  return closed.body.id as string;
}

describe('exports : fiche de pointage', () => {
  it('produit un PDF avec l’en-tête de l’entreprise', async () => {
    await http(ctx)
      .patch('/company')
      .set(bearer(owner))
      .send({ ninea: '0012345 2G3', address: 'Dakar, Sicap Liberté' })
      .expect(200);
    await pointAndClose();
    const res = await http(ctx)
      .get('/exports/attendance')
      .set(bearer(owner))
      .query({ projectId: site.projectId, from: '2026-12-07', to: '2026-12-13', format: 'pdf' })
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="pointage-villa-almadies-2026-12-07-2026-12-13.pdf"',
    );
    const body = res.body as Buffer;
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(body.length).toBeGreaterThan(1000);
  });

  it('produit un fichier Excel lisible, sans montant', async () => {
    await pointAndClose();
    const res = await http(ctx)
      .get('/exports/attendance')
      .set(bearer(owner))
      .query({ projectId: site.projectId, from: '2026-12-07', to: '2026-12-13', format: 'xlsx' })
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    const workbook = await loadWorkbook(res.body);
    const sheet = workbook.getWorksheet('Pointage')!;
    const values: unknown[] = [];
    sheet.eachRow((row) => values.push(...(row.values as unknown[])));
    expect(values).toContain('Fiche de pointage');
    expect(values).toContain('Modou Fall');
    expect(values).toContain('P+2');
    expect(values).toContain('½');
    expect(values).toContain(4.5); // jours travaillés
    expect(values.some((v) => typeof v === 'string' && v.includes('FCFA'))).toBe(false);
  });

  it('le chef de chantier exporte ses chantiers seulement', async () => {
    const mine = await addForeman(ctx, owner, site.projectId);
    const other = await addForeman(ctx, owner);
    const query = {
      projectId: site.projectId,
      from: '2026-12-07',
      to: '2026-12-13',
      format: 'pdf',
    };
    await http(ctx).get('/exports/attendance').set(bearer(mine)).query(query).expect(200);
    await http(ctx).get('/exports/attendance').set(bearer(other)).query(query).expect(404);
  });

  it('refuse une période de plus de 31 jours', async () => {
    const res = await http(ctx)
      .get('/exports/attendance')
      .set(bearer(owner))
      .query({ projectId: site.projectId, from: '2026-11-01', to: '2026-12-13', format: 'pdf' })
      .expect(400);
    expect(res.body.error.code).toBe('validation');
  });
});

describe('exports : état de paie', () => {
  it('produit le PDF et l’Excel d’une paie clôturée', async () => {
    const id = await pointAndClose();
    const pdf = await http(ctx)
      .get(`/exports/payroll/${id}`)
      .set(bearer(owner))
      .query({ format: 'pdf' })
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    const xlsx = await http(ctx)
      .get(`/exports/payroll/${id}`)
      .set(bearer(owner))
      .query({ format: 'xlsx' })
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    const workbook = await loadWorkbook(xlsx.body);
    const sheet = workbook.getWorksheet('Paie')!;
    const rows: unknown[][] = [];
    sheet.eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
    const worker = rows.find((r) => r[0] === 'Modou Fall')!;
    // 4,5 jours à 6 000 FCFA + 2 h sup à 750 FCFA de l'heure (base 1 500, pas de majoration
    // sous les 40 h de la semaine).
    // Colonne « Retards » vide : aucun retard sur la période.
    expect(worker.slice(2, 9)).toEqual([4.5, 2, 0, '', 6000, 0, 28500]);
    const total = rows.find((r) => r[0] === 'Total')!;
    expect(total[8]).toBe(28500);
  });

  it('est réservé aux profils qui voient les montants', async () => {
    const id = await pointAndClose();
    const foreman = await addForeman(ctx, owner, site.projectId);
    await http(ctx)
      .get(`/exports/payroll/${id}`)
      .set(bearer(foreman))
      .query({ format: 'pdf' })
      .expect(403);
    const accountant = await addUser(ctx, owner, 'accountant');
    await http(ctx)
      .get(`/exports/payroll/${id}`)
      .set(bearer(accountant))
      .query({ format: 'pdf' })
      .expect(200);
  });
});

describe('exports : outils', () => {
  it('rend les textes compatibles avec les polices du PDF', () => {
    expect(toWinAnsi('1\u202f250\u202f000 FCFA')).toBe('1\u00a0250\u00a0000 FCFA');
    expect(toWinAnsi('Œuvre – Ndèye ½')).toBe('Œuvre – Ndèye ½');
    expect(toWinAnsi('Ŋoor')).toBe('?oor');
    expect(toWinAnsi('Ā')).toBe('A');
  });

  it('fabrique des noms de fichiers sûrs', () => {
    expect(safeFileName('paie-Villa – Almadies/2')).toBe('paie-villa-almadies-2');
  });

  it('liste les jours et marque les pointages non validés ou à vérifier', () => {
    expect(daysBetween('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
    const doc = attendanceSheet({
      header: { companyName: 'BTP', ninea: null, address: null, phone: null, logoDataUrl: null },
      projectName: 'Chantier',
      from: '2026-12-07',
      to: '2026-12-08',
      workers: [{ id: 'w1', name: 'A', trade: null }],
      attendances: [
        {
          workerId: 'w1',
          date: '2026-12-07',
          status: 'retard',
          overtimeHours: 0,
          nightHours: 0,
          lateMinutes: 15,
          validated: false,
          needsReview: false,
        },
        {
          workerId: 'w1',
          date: '2026-12-08',
          status: 'present',
          overtimeHours: 1.5,
          nightHours: 1,
          lateMinutes: null,
          validated: false,
          needsReview: true,
        },
      ],
      generatedAt: new Date(),
    });
    expect(doc.rows[0]).toEqual(['A', '', "R15'*", 'P+1,5!', 2, 1.5, 1, '1 (15 min)']);
    expect(doc.notes.join(' ')).toContain('2 pointage(s) pas encore validé(s)');
    expect(doc.notes.join(' ')).toContain('1 pointage(s) à vérifier');
  });
});

describe('exports : retards', () => {
  it('écrit le nombre de retards et leur durée', () => {
    expect(lateText(0, 0)).toBe('');
    expect(lateText(1, 0)).toBe('1');
    expect(lateText(2, 35)).toBe('2 (35 min)');
  });
});
