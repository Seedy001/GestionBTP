import { passwordProblem } from '@chantier/shared';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Codes renvoyés par l'API ou par la règle commune, traduits sous `password.errors`. */
const PASSWORD_CODES = [
  'password_too_short',
  'password_needs_letter_and_digit',
  'password_needs_uppercase',
  'password_too_common',
  'password_contains_identity',
  'password_unchanged',
  'invalid_current_password',
] as const;

export function isPasswordCode(code: string): boolean {
  return (PASSWORD_CODES as readonly string[]).includes(code);
}

/**
 * Vérifie un nouveau mot de passe avec la même règle que le serveur, pour afficher le problème
 * tout de suite (même hors ligne). Renvoie `null` si le mot de passe convient.
 */
export function passwordRuleError(
  t: Translate,
  password: string,
  identity: { username?: string | null; phone?: string | null } = {},
): string | null {
  const problem = passwordProblem(password, identity);
  return problem ? t(`password.errors.${problem}`) : null;
}
