import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '../../csp';

describe('politique de sécurité du contenu', () => {
  it('interdit les scripts en ligne et ceux des autres sites', () => {
    const csp = contentSecurityPolicy('/api');
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("connect-src 'self';");
    expect(csp).toContain("object-src 'none'");
  });

  it('autorise l’API quand elle est sur une autre origine', () => {
    expect(contentSecurityPolicy('https://api.exemple.sn/v1')).toContain(
      "connect-src 'self' https://api.exemple.sn;",
    );
  });
});
