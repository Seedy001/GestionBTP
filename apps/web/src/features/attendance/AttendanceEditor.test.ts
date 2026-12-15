import { describe, expect, it } from 'vitest';
import { checkHours, parseLateMinutes } from './AttendanceEditor';

describe('checkHours', () => {
  it('accepte des heures cohérentes', () => {
    expect(checkHours(0, 0)).toBeNull();
    expect(checkHours(3, 2)).toBeNull();
  });

  it('refuse plus de nuit que d’heures supplémentaires', () => {
    expect(checkHours(2, 3)).toBe('night_over_overtime');
  });

  it('refuse les valeurs impossibles', () => {
    expect(checkHours(Number.NaN, 0)).toBe('overtime_invalid');
    expect(checkHours(25, 0)).toBe('overtime_invalid');
    expect(checkHours(2, -1)).toBe('night_invalid');
  });
});

describe('parseLateMinutes', () => {
  it('vide ou 0 : durée pas notée', () => {
    expect(parseLateMinutes('')).toBeNull();
    expect(parseLateMinutes(' 0 ')).toBeNull();
  });

  it('lit des minutes entières', () => {
    expect(parseLateMinutes('15')).toBe(15);
    expect(parseLateMinutes('720')).toBe(720);
  });

  it('refuse le reste', () => {
    expect(parseLateMinutes('1,5')).toBe('invalid');
    expect(parseLateMinutes('-3')).toBe('invalid');
    expect(parseLateMinutes('721')).toBe('invalid');
    expect(parseLateMinutes('dix')).toBe('invalid');
  });
});
