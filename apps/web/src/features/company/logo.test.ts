import { describe, expect, it } from 'vitest';
import { dataUrlBytes, fitInside } from './logo';

describe('logo', () => {
  it('mesure une image encodée', () => {
    expect(dataUrlBytes('data:image/png;base64,AAAA')).toBe(3);
    expect(dataUrlBytes('data:image/png;base64,AAA=')).toBe(2);
    expect(dataUrlBytes('data:image/png;base64,AA==')).toBe(1);
  });

  it("réduit sans déformer et n'agrandit jamais", () => {
    expect(fitInside(1200, 600, 300)).toEqual({ width: 300, height: 150 });
    expect(fitInside(400, 800, 300)).toEqual({ width: 150, height: 300 });
    expect(fitInside(120, 80, 300)).toEqual({ width: 120, height: 80 });
  });
});
