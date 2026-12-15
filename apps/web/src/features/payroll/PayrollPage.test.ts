import { describe, expect, it } from 'vitest';
import { defaultPeriod } from './PayrollPage';

describe('defaultPeriod', () => {
  it('propose la semaine en cours, du lundi au dimanche, pour une paie à 7 jours', () => {
    // 16 décembre 2026 : un mercredi.
    expect(defaultPeriod('2026-12-16', 7)).toEqual({ from: '2026-12-14', to: '2026-12-20' });
  });

  it('propose les derniers jours jusqu’à aujourd’hui pour une autre durée', () => {
    expect(defaultPeriod('2026-12-16', 15)).toEqual({ from: '2026-12-02', to: '2026-12-16' });
  });
});
