import { describe, expect, it } from 'vitest';
import { checkHours } from './AttendanceEditor';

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
