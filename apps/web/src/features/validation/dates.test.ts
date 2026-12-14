import { describe, expect, it } from 'vitest';
import { addDays, mondayOf, periodRange } from './dates';

describe('dates de validation', () => {
  it('trouve le lundi de la semaine, dimanche compris', () => {
    expect(mondayOf('2026-11-11')).toBe('2026-11-09'); // mercredi
    expect(mondayOf('2026-11-09')).toBe('2026-11-09'); // lundi
    expect(mondayOf('2026-11-15')).toBe('2026-11-09'); // dimanche
  });

  it('passe les fins de mois et d’année', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('donne une semaine du lundi au dimanche ou un seul jour', () => {
    expect(periodRange('week', '2026-11-11')).toEqual({ from: '2026-11-09', to: '2026-11-15' });
    expect(periodRange('day', '2026-11-11')).toEqual({ from: '2026-11-11', to: '2026-11-11' });
  });
});
