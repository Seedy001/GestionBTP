import { z } from 'zod';

/**
 * Validation des pointages par le conducteur de travaux (ou le patron).
 * Route « en ligne uniquement » : elle verrouille les pointages (validatedAt), qui servent
 * ensuite à la paie. Une période ne se valide que si aucune ligne n'est « à vérifier ».
 */

/** Une validation couvre au plus 31 jours (un jour, une semaine, une quinzaine, un mois). */
export const MAX_VALIDATION_DAYS = 31;

const DAY_MS = 24 * 60 * 60 * 1000;

export const attendanceValidateRequestSchema = z
  .object({
    projectId: z.uuid(),
    /** Premier jour inclus, « AAAA-MM-JJ ». */
    from: z.iso.date(),
    /** Dernier jour inclus, « AAAA-MM-JJ ». */
    to: z.iso.date(),
  })
  .refine((v) => v.from <= v.to, { message: 'from_after_to', path: ['to'] })
  .refine(
    (v) => (Date.parse(v.to) - Date.parse(v.from)) / DAY_MS < MAX_VALIDATION_DAYS,
    { message: 'range_too_long', path: ['to'] },
  );
export type AttendanceValidateRequest = z.infer<typeof attendanceValidateRequestSchema>;

export const attendanceValidateResponseSchema = z.object({
  /** Pointages validés par cet appel (ceux déjà validés ne sont pas comptés). */
  validated: z.number().int().nonnegative(),
});
export type AttendanceValidateResponse = z.infer<typeof attendanceValidateResponseSchema>;

/** Confirmation de lignes « à vérifier » après contrôle (et correction éventuelle). */
export const attendanceConfirmRequestSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(200),
});
export type AttendanceConfirmRequest = z.infer<typeof attendanceConfirmRequestSchema>;

export const attendanceConfirmResponseSchema = z.object({
  confirmed: z.number().int().nonnegative(),
});
export type AttendanceConfirmResponse = z.infer<typeof attendanceConfirmResponseSchema>;
