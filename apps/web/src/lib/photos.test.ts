import { describe, expect, it } from 'vitest';
import { PHOTO_MAX_SIDE, fitWithin } from './photos';

describe('fitWithin', () => {
  it('réduit le plus grand côté à 1600 px en gardant les proportions', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: PHOTO_MAX_SIDE, height: 1200 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: PHOTO_MAX_SIDE });
  });

  it("n'agrandit jamais une petite image", () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });
});
