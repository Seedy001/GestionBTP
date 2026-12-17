import { describe, expect, it } from 'vitest';
import {
  loginRequestSchema,
  passwordProblem,
  passwordSchema,
  suggestUsername,
  usernameSchema,
} from './index';

describe("nom d'utilisateur", () => {
  it('accepte lettres, chiffres, point, tiret et souligné, et le met en minuscules', () => {
    expect(usernameSchema.parse('  Moussa.Diop ')).toBe('moussa.diop');
    expect(usernameSchema.parse('a_ba-2')).toBe('a_ba-2');
  });

  it('refuse un numéro, un nom trop court ou des caractères spéciaux', () => {
    for (const value of [
      '771234567',
      'ab',
      'moussa diop',
      'moussa.',
      '.moussa',
      'ndèye',
      'a'.repeat(33),
    ]) {
      expect(usernameSchema.safeParse(value).success, value).toBe(false);
    }
  });

  it('propose prénom.nom sans accents ni espaces', () => {
    expect(suggestUsername('Moussa Diop')).toBe('moussa.diop');
    expect(suggestUsername('  Ndèye Fatou  Ndiaye-Sène ')).toBe('ndeye.fatou.ndiaye.sene');
    expect(suggestUsername('Al')).toBe('utilisateur');
    expect(usernameSchema.safeParse(suggestUsername('X'.repeat(80))).success).toBe(true);
  });

  it('la connexion demande un nom d’utilisateur, plus un numéro', () => {
    expect(
      loginRequestSchema.safeParse({
        username: 'Amadou.Sy',
        password: 'x',
        deviceId: 'telephone-1',
      }).data?.username,
    ).toBe('amadou.sy');
    expect(
      loginRequestSchema.safeParse({ phone: '771234567', password: 'x', deviceId: 'telephone-1' })
        .success,
    ).toBe(false);
  });
});

describe('règle du mot de passe', () => {
  it('accepte 10 caractères avec lettres, chiffres et une majuscule', () => {
    expect(passwordProblem('Beton-armé-42')).toBeNull();
    expect(passwordProblem('Chantier2026')).toBeNull();
    expect(passwordProblem('ÉtageTrois3')).toBeNull();
    expect(passwordSchema.safeParse('Mortier7plus').success).toBe(true);
  });

  it('donne la raison précise du refus', () => {
    expect(passwordProblem('Court1')).toBe('password_too_short');
    expect(passwordProblem('Seulementdeslettres')).toBe('password_needs_letter_and_digit');
    expect(passwordProblem('1234567890')).toBe('password_needs_letter_and_digit');
    expect(passwordProblem('chantier2026')).toBe('password_needs_uppercase');
    expect(passwordSchema.safeParse('mortier7plus').success).toBe(false);
    expect(passwordProblem('Azerty1234')).toBe('password_too_common');
    expect(passwordProblem('Senegal123')).toBe('password_too_common');
  });

  it("refuse le nom d'utilisateur ou le numéro dans le mot de passe", () => {
    const identity = { username: 'amadou.sy', phone: '+221771234567' };
    expect(passwordProblem('Amadou.Sy2026', identity)).toBe('password_contains_identity');
    expect(passwordProblem('A771234567', identity)).toBe('password_contains_identity');
    expect(passwordProblem('Beton-armé-42', identity)).toBeNull();
  });
});
