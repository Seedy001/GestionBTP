import { describe, expect, it } from 'vitest';
import fr from '../../i18n/locales/fr.json';
import { isPasswordCode, passwordRuleError } from './passwordRule';

const errors: Record<string, string> = fr.password.errors;
const t = (key: string) => errors[key.replace('password.errors.', '')] ?? key;

describe('règle du mot de passe sur le téléphone', () => {
  it('affiche un message clair en français pour chaque refus', () => {
    expect(passwordRuleError(t, 'Court1')).toBe(errors.password_too_short);
    expect(passwordRuleError(t, 'Seulementdeslettres')).toBe(
      errors.password_needs_letter_and_digit,
    );
    expect(passwordRuleError(t, 'beton-armé-42')).toBe(errors.password_needs_uppercase);
    expect(passwordRuleError(t, 'Azerty1234')).toBe(errors.password_too_common);
    expect(passwordRuleError(t, 'Amadou.sy2026', { username: 'amadou.sy' })).toBe(
      errors.password_contains_identity,
    );
    expect(passwordRuleError(t, 'Beton-armé-42')).toBeNull();
  });

  it('chaque code renvoyé par le serveur a sa traduction', () => {
    for (const code of [
      'password_too_short',
      'password_needs_letter_and_digit',
      'password_needs_uppercase',
      'password_too_common',
      'password_contains_identity',
      'password_unchanged',
      'invalid_current_password',
    ]) {
      expect(isPasswordCode(code)).toBe(true);
      expect(errors[code], code).toBeTruthy();
    }
    expect(isPasswordCode('invalid_credentials')).toBe(false);
  });
});
