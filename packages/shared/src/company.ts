import { z } from 'zod';
import { payrollRulesSchema } from './payroll';
import { companySettingsSchema } from './settings';

/**
 * Fiche de l'entreprise (en-tête des documents) et paramètres modifiables par le patron.
 * Routes « en ligne uniquement ».
 */

/** Logo en image JPEG ou PNG encodée (data URL), réduit sur le téléphone avant l'envoi. */
export const MAX_LOGO_BYTES = 200 * 1024;
export const logoDataUrlSchema = z
  .string()
  .regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/, 'invalid_logo')
  .max(Math.ceil((MAX_LOGO_BYTES * 4) / 3) + 40, 'logo_too_large');

export const companyProfileSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** Numéro d'identification national des entreprises et associations. */
  ninea: z.string().nullable(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  logoDataUrl: z.string().nullable(),
  settings: companySettingsSchema,
});
export type CompanyProfile = z.infer<typeof companyProfileSchema>;

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const companyUpdateSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(120),
    ninea: optionalText(30),
    address: optionalText(240),
    phone: optionalText(30),
    logoDataUrl: logoDataUrlSchema.nullable(),
    hoursPerDay: companySettingsSchema.shape.hoursPerDay,
    payPeriodDays: companySettingsSchema.shape.payPeriodDays,
    payroll: payrollRulesSchema,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty_patch' });
export type CompanyUpdate = z.input<typeof companyUpdateSchema>;

export const publicHolidaySchema = z.object({
  id: z.uuid(),
  date: z.iso.date(),
  name: z.string(),
});
export type PublicHoliday = z.infer<typeof publicHolidaySchema>;

export const publicHolidayCreateSchema = z.object({
  date: z.iso.date(),
  name: z.string().trim().min(2).max(80),
});

export const holidayFillSchema = z.object({
  year: z.number().int().min(2000).max(2100),
});
