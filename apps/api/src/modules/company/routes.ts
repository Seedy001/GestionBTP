import {
  type CompanyProfile,
  type PublicHoliday,
  type SessionCompany,
  canSeeAmounts,
  companyUpdateSchema,
  computableHolidays,
  holidayFillSchema,
  publicHolidayCreateSchema,
  uuidv7,
} from '@chantier/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { audit } from '../../lib/audit';
import { conflict, forbidden, notFound } from '../../lib/errors';
import { getAuth, requireRole } from '../../plugins/auth';
import { toSessionCompany } from '../auth/routes';
import { dateOnly, isoDay } from '../payroll/service';

const idParams = z.object({ id: z.uuid() });
const yearQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100) });

type CompanyRow = Parameters<typeof toSessionCompany>[0] & {
  ninea: string | null;
  address: string | null;
  phone: string | null;
  logoDataUrl: string | null;
};

function toProfile(company: CompanyRow): CompanyProfile {
  return {
    id: company.id,
    name: company.name,
    ninea: company.ninea,
    address: company.address,
    phone: company.phone,
    logoDataUrl: company.logoDataUrl,
    settings: toSessionCompany(company).settings,
  };
}

/**
 * Fiche de l'entreprise (en-tête des documents), réglages de paie et jours fériés.
 * Lecture : rôles qui voient les montants. Modification : le patron (les jours fériés,
 * aussi le conducteur de travaux, qui organise les chantiers).
 */
export async function companyRoutes(app: FastifyInstance): Promise<void> {
  const { prisma } = app;

  const requireAmounts = async (request: FastifyRequest) => {
    if (!canSeeAmounts(getAuth(request).role)) throw forbidden();
  };
  const readers = { preHandler: [app.authenticate, requireAmounts] };
  const ownerOnly = { preHandler: [app.authenticate, requireRole('owner')] };
  const planners = { preHandler: [app.authenticate, requireRole('owner', 'manager')] };

  app.get('/', readers, async (request): Promise<{ company: CompanyProfile }> => {
    const auth = getAuth(request);
    const company = await prisma.company.findUniqueOrThrow({ where: { id: auth.companyId } });
    return { company: toProfile(company) };
  });

  app.patch(
    '/',
    ownerOnly,
    async (request): Promise<{ company: CompanyProfile; session: SessionCompany }> => {
      const auth = getAuth(request);
      const body = companyUpdateSchema.parse(request.body);

      const updated = await prisma.$transaction(async (tx) => {
        const before = await tx.company.findUniqueOrThrow({ where: { id: auth.companyId } });
        const company = await tx.company.update({
          where: { id: auth.companyId },
          data: {
            name: body.name,
            ninea: body.ninea,
            address: body.address,
            phone: body.phone,
            logoDataUrl: body.logoDataUrl,
            hoursPerDay: body.hoursPerDay,
            payPeriodDays: body.payPeriodDays,
            payrollRules: body.payroll,
            updatedAt: new Date(),
          },
        });
        // Journal : quels réglages ont changé (le logo seulement « changé », pas son contenu).
        const changed = Object.keys(body).filter((key) => key !== 'logoDataUrl');
        await audit(tx, {
          companyId: auth.companyId,
          userId: auth.userId,
          action: 'company.updated',
          entity: 'company',
          entityId: auth.companyId,
          before: {
            hoursPerDay: before.hoursPerDay.toNumber(),
            payPeriodDays: before.payPeriodDays,
            payroll: toSessionCompany(before).settings.payroll,
          },
          after: { changed, logoChanged: 'logoDataUrl' in body },
        });
        return company;
      });
      return { company: toProfile(updated), session: toSessionCompany(updated) };
    },
  );

  app.get('/holidays', readers, async (request): Promise<{ holidays: PublicHoliday[] }> => {
    const auth = getAuth(request);
    const { year } = yearQuery.parse(request.query);
    const rows = await prisma.publicHoliday.findMany({
      where: {
        companyId: auth.companyId,
        date: { gte: dateOnly(`${year}-01-01`), lte: dateOnly(`${year}-12-31`) },
      },
      orderBy: { date: 'asc' },
    });
    return { holidays: rows.map((r) => ({ id: r.id, date: isoDay(r.date), name: r.name })) };
  });

  app.post('/holidays', planners, async (request, reply) => {
    const auth = getAuth(request);
    const body = publicHolidayCreateSchema.parse(request.body);
    const existing = await prisma.publicHoliday.findUnique({
      where: { companyId_date: { companyId: auth.companyId, date: dateOnly(body.date) } },
    });
    if (existing) throw conflict('holiday_exists');
    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.publicHoliday.create({
        data: {
          id: uuidv7(),
          companyId: auth.companyId,
          date: dateOnly(body.date),
          name: body.name,
          createdBy: auth.userId,
        },
      });
      await audit(tx, {
        companyId: auth.companyId,
        userId: auth.userId,
        action: 'holiday.created',
        entity: 'public_holiday',
        entityId: row.id,
        after: body,
      });
      return row;
    });
    return reply
      .status(201)
      .send({ holiday: { id: created.id, date: isoDay(created.date), name: created.name } });
  });

  /** Ajoute d'un coup les fêtes à date fixe ou calculable d'une année (déjà présentes : ignorées). */
  app.post('/holidays/fill', planners, async (request) => {
    const auth = getAuth(request);
    const { year } = holidayFillSchema.parse(request.body);
    const added = await prisma.$transaction(async (tx) => {
      let count = 0;
      for (const holiday of computableHolidays(year)) {
        const result = await tx.publicHoliday.createMany({
          data: [
            {
              id: uuidv7(),
              companyId: auth.companyId,
              date: dateOnly(holiday.date),
              name: holiday.name,
              createdBy: auth.userId,
            },
          ],
          skipDuplicates: true,
        });
        count += result.count;
      }
      if (count > 0) {
        await audit(tx, {
          companyId: auth.companyId,
          userId: auth.userId,
          action: 'holiday.filled',
          entity: 'public_holiday',
          after: { year, added: count },
        });
      }
      return count;
    });
    return { added };
  });

  app.delete('/holidays/:id', planners, async (request) => {
    const auth = getAuth(request);
    const { id } = idParams.parse(request.params);
    const row = await prisma.publicHoliday.findFirst({ where: { id, companyId: auth.companyId } });
    if (!row) throw notFound();
    // Une paie clôturée garde sa propre copie des jours fériés : la supprimer ici ne la change pas.
    await prisma.$transaction(async (tx) => {
      await tx.publicHoliday.delete({ where: { id } });
      await audit(tx, {
        companyId: auth.companyId,
        userId: auth.userId,
        action: 'holiday.deleted',
        entity: 'public_holiday',
        entityId: id,
        before: { date: isoDay(row.date), name: row.name },
      });
    });
    return { deleted: true };
  });
}
