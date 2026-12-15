import { z } from 'zod';
import { roleSchema } from './roles';
import { companySettingsSchema } from './settings';

/**
 * Normalise un numéro de téléphone (identifiant de connexion).
 * Règle : un numéro sénégalais saisi sur 9 chiffres (« 77 123 45 67 ») reçoit l'indicatif +221.
 * Tout autre numéro doit être saisi au format international (+…).
 */
export function normalizePhone(input: string): string {
  const cleaned = input.replace(/[\s.\-()]/g, '');
  if (/^\+\d{8,15}$/.test(cleaned)) return cleaned;
  if (/^00\d{8,15}$/.test(cleaned)) return `+${cleaned.slice(2)}`;
  if (/^[37]\d{8}$/.test(cleaned)) return `+221${cleaned}`;
  if (/^221[37]\d{8}$/.test(cleaned)) return `+${cleaned}`;
  return cleaned;
}

export const phoneSchema = z
  .string()
  .transform(normalizePhone)
  .pipe(z.string().regex(/^\+\d{8,15}$/, 'invalid_phone'));

/** Mot de passe : 8 caractères minimum (longueur plutôt que complexité, plus simple sur mobile). */
export const passwordSchema = z.string().min(8).max(200);

export const deviceIdSchema = z.string().min(8).max(64);

export const loginRequestSchema = z.object({
  phone: phoneSchema,
  password: z.string().min(1).max(200),
  deviceId: deviceIdSchema,
});
export type LoginRequest = z.input<typeof loginRequestSchema>;

export const registerRequestSchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  ownerName: z.string().trim().min(2).max(120),
  phone: phoneSchema,
  password: passwordSchema,
  deviceId: deviceIdSchema,
});
export type RegisterRequest = z.input<typeof registerRequestSchema>;

/**
 * Le jeton de rafraîchissement voyage dans le cookie httpOnly `cf_refresh`, jamais dans le
 * corps des réponses. Le champ `refreshToken` du corps n'est plus lu qu'en transition, pour les
 * téléphones qui l'avaient gardé en mémoire locale avec une version précédente.
 */
export const refreshRequestSchema = z.object({
  refreshToken: z.string().min(20).max(200).optional(),
  deviceId: deviceIdSchema,
});

export const sessionUserSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  phone: z.string(),
  role: roleSchema,
  /** Version de la note d'information lue par ce compte (`null` : jamais lue). */
  privacyNoticeVersion: z.string().nullable().optional(),
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

export const sessionCompanySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  settings: companySettingsSchema,
});
export type SessionCompany = z.infer<typeof sessionCompanySchema>;

export const authResponseSchema = z.object({
  accessToken: z.string(),
  /** Durée de validité du jeton d'accès, en secondes. */
  expiresIn: z.number(),
  user: sessionUserSchema,
  company: sessionCompanySchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const createUserRequestSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: phoneSchema,
  email: z.email().nullable().optional(),
  password: passwordSchema,
  role: roleSchema,
});
export type CreateUserRequest = z.input<typeof createUserRequestSchema>;

export const updateUserRequestSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    role: roleSchema,
    active: z.boolean(),
    password: passwordSchema,
  })
  .partial();

export const userSummarySchema = sessionUserSchema.extend({
  email: z.string().nullable(),
  active: z.boolean(),
});
export type UserSummary = z.infer<typeof userSummarySchema>;

/** Format d'erreur commun à toute l'API. `code` est une clé stable, traduite côté interface. */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string().optional(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

// ---------------------------------------------------------------------------
// Mot de passe oublié : code à usage unique envoyé par SMS ou WhatsApp
// ---------------------------------------------------------------------------

export const OTP_CHANNELS = ['sms', 'whatsapp'] as const;
export type OtpChannel = (typeof OTP_CHANNELS)[number];

/** Le code reste valable 10 minutes et accepte 5 essais au plus. */
export const OTP_TTL_MINUTES = 10;
export const OTP_MAX_ATTEMPTS = 5;

export const passwordForgotRequestSchema = z.object({
  phone: phoneSchema,
  channel: z.enum(OTP_CHANNELS),
});
export type PasswordForgotRequest = z.input<typeof passwordForgotRequestSchema>;

export const passwordResetRequestSchema = z.object({
  phone: phoneSchema,
  code: z.string().regex(/^\d{6}$/, 'invalid_code'),
  password: passwordSchema,
});
export type PasswordResetRequest = z.input<typeof passwordResetRequestSchema>;
