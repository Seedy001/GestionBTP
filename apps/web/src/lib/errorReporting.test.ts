import { describe, expect, it } from 'vitest';
import { buildReport, screenPath } from './errorReporting';

describe('suivi des erreurs du téléphone', () => {
  it("retire les identifiants du chemin de l'écran", () => {
    expect(screenPath('/ouvriers/01937a2b-1c2d-7e8f-9a0b-1c2d3e4f5a6b')).toBe('/ouvriers/…');
    expect(screenPath('/chantiers/nouveau')).toBe('/chantiers/nouveau');
    expect(screenPath('/jours-feries')).toBe('/jours-feries');
  });

  it('construit un rapport court, sans donnée saisie', () => {
    const report = buildReport('error', new TypeError('x is undefined'), '/pointage', '0.4.0');
    expect(report).toMatchObject({
      kind: 'error',
      message: 'TypeError: x is undefined',
      path: '/pointage',
      appVersion: '0.4.0',
    });
    expect(buildReport('unhandledrejection', 'x'.repeat(900), '/', '1')?.message).toHaveLength(500);
    expect(buildReport('error', '   ', '/', '1')).toBeNull();
  });
});
