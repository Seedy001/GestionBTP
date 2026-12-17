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

/**
 * Nom d'utilisateur : identifiant de connexion, unique sur toute la plateforme (étape 9).
 * Le numéro de téléphone, facile à deviner, n'est plus qu'un contact (et reçoit le code du mot
 * de passe oublié). Minuscules, chiffres, point, tiret et tiret bas ; au moins une lettre, pour
 * qu'un numéro ne puisse pas servir de nom d'utilisateur.
 */
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 32;

export function normalizeUsername(input: string): string {
  return input.trim().toLowerCase();
}

export const usernameSchema = z
  .string()
  .transform(normalizeUsername)
  .pipe(
    z
      .string()
      .min(USERNAME_MIN, 'invalid_username')
      .max(USERNAME_MAX, 'invalid_username')
      .regex(/^[a-z0-9][a-z0-9._-]*[a-z0-9]$/, 'invalid_username')
      .regex(/[a-z]/, 'invalid_username'),
  );

/**
 * Propose un nom d'utilisateur à partir du nom de la personne : « Moussa Diop » → « moussa.diop ».
 * Accents retirés, mots joints par un point. Le bureau peut toujours le changer.
 */
export function suggestUsername(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, USERNAME_MAX - 3)
    .replace(/\.+$/g, '');
  return usernameSchema.safeParse(base).success ? base : 'utilisateur';
}

/**
 * Règle du mot de passe (étape 9, décision de Metsan le 17 déc.) : assez solide sans être lourde
 * à taper sur un téléphone de chantier.
 * - au moins PASSWORD_MIN_LENGTH caractères ;
 * - au moins une lettre et au moins un chiffre ;
 * - au moins une majuscule (pas de symbole obligatoire) ;
 * - pas un mot de passe courant (liste ci-dessous), ni le nom d'utilisateur ou le numéro.
 * Les comptes dont le mot de passe ne suit pas la règle en choisissent un nouveau à leur
 * prochaine connexion.
 */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 200;

export type PasswordProblem =
  | 'password_too_short'
  | 'password_needs_letter_and_digit'
  | 'password_needs_uppercase'
  | 'password_too_common'
  | 'password_contains_identity';

/**
 * Mots de passe parmi les plus essayés, et leurs variantes locales. Comparés sans casse : une
 * majuscule ajoutée (« Azerty1234 ») ne les rend pas acceptables.
 */
const COMMON_PASSWORDS = new Set([
  '1234567890',
  '0123456789',
  '1234567890a',
  'a123456789',
  '123456789a',
  'abc1234567',
  'abcd123456',
  'azerty1234',
  'azerty12345',
  'azertyuiop1',
  'qwerty1234',
  'qwerty12345',
  'password12',
  'password123',
  'password1234',
  'motdepasse1',
  'motdepasse12',
  'motdepasse123',
  'motdepasse2026',
  'bonjour1234',
  'senegal123',
  'senegal1234',
  'senegal2026',
  'dakar12345',
  'chantier123',
  'chantier1234',
  'touba12345',
  'iloveyou123',
  'admin12345',
  'welcome123',
]);

/** Contrôle complet. `identity` : nom d'utilisateur et numéro du compte, s'ils sont connus. */
export function passwordProblem(
  password: string,
  identity: { username?: string | null; phone?: string | null } = {},
): PasswordProblem | null {
  if (password.length < PASSWORD_MIN_LENGTH) return 'password_too_short';
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) return 'password_needs_letter_and_digit';
  if (!/\p{Lu}/u.test(password)) return 'password_needs_uppercase';
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) return 'password_too_common';
  // Le même caractère répété se devine vite.
  if (/^(.)\1+$/.test(lower)) return 'password_too_common';
  const username = identity.username?.toLowerCase();
  if (username && username.length >= 3 && lower.includes(username)) {
    return 'password_contains_identity';
  }
  const digits = identity.phone?.replace(/\D/g, '').slice(-9);
  if (digits && digits.length >= 7 && password.replace(/\D/g, '').includes(digits)) {
    return 'password_contains_identity';
  }
  return null;
}

/** Règle sans le contrôle d'identité (vérifié par le serveur, qui connaît le compte). */
export const passwordSchema = z
  .string()
  .max(PASSWORD_MAX_LENGTH, 'password_too_long')
  .superRefine((value, ctx) => {
    const problem = passwordProblem(value);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

export const deviceIdSchema = z.string().min(8).max(64);

/** Saisie libre à la connexion (le format exact n'est vérifié qu'à la création du compte). */
const loginUsernameSchema = z.string().transform(normalizeUsername).pipe(z.string().min(1).max(64));

export const loginRequestSchema = z.object({
  username: loginUsernameSchema,
  password: z.string().min(1).max(200),
  deviceId: deviceIdSchema,
});
export type LoginRequest = z.input<typeof loginRequestSchema>;

export const registerRequestSchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  ownerName: z.string().trim().min(2).max(120),
  username: usernameSchema,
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
  username: z.string(),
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
  /**
   * Le mot de passe saisi ne suit pas la règle : la session ne sert qu'à en choisir un nouveau
   * (POST /auth/password/change). Tout autre appel est refusé (403 password_change_required).
   */
  passwordChangeRequired: z.boolean().optional(),
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const createUserRequestSchema = z.object({
  name: z.string().trim().min(2).max(120),
  username: usernameSchema,
  phone: phoneSchema,
  email: z.email().nullable().optional(),
  password: passwordSchema,
  role: roleSchema,
});
export type CreateUserRequest = z.input<typeof createUserRequestSchema>;

export const updateUserRequestSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    username: usernameSchema,
    role: roleSchema,
    active: z.boolean(),
    password: passwordSchema,
  })
  .partial();

export const userSummarySchema = sessionUserSchema.extend({
  email: z.string().nullable(),
  active: z.boolean(),
  /** Compte bloqué après trop de mots de passe faux, jusqu'à cette date (`null` : libre). */
  lockedUntil: z.string().nullable().optional(),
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

/**
 * Blocage d'un compte après des mots de passe faux : c'est lui qui protège vraiment contre les
 * essais en série, car la limite par minute dépend de l'adresse IP, que l'on peut changer.
 */
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_LOCK_MINUTES = 15;

export const passwordForgotRequestSchema = z.object({
  username: loginUsernameSchema,
  channel: z.enum(OTP_CHANNELS),
});
export type PasswordForgotRequest = z.input<typeof passwordForgotRequestSchema>;

export const passwordResetRequestSchema = z.object({
  username: loginUsernameSchema,
  code: z.string().regex(/^\d{6}$/, 'invalid_code'),
  password: passwordSchema,
});
/** Changement de son propre mot de passe, connecté. */
export const passwordChangeRequestSchema = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  password: passwordSchema,
});
export type PasswordChangeRequest = z.input<typeof passwordChangeRequestSchema>;

export type PasswordResetRequest = z.input<typeof passwordResetRequestSchema>;
