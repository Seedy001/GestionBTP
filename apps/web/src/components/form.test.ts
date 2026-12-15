import { describe, expect, it } from 'vitest';
import { parseAmount } from './form';

describe('parseAmount', () => {
  it('lit un montant avec espaces de milliers', () => {
    expect(parseAmount('3 500')).toBe(3500);
    expect(parseAmount('1 250 000')).toBe(1250000);
    expect(parseAmount('12.000')).toBe(12000);
  });
  it('rend null pour un champ vide et NaN pour du texte', () => {
    expect(parseAmount('  ')).toBeNull();
    expect(Number.isNaN(parseAmount('3k'))).toBe(true);
    expect(Number.isNaN(parseAmount('-5'))).toBe(true);
  });
});
