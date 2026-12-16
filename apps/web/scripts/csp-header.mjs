/**
 * Écrit la politique CSP de l'application pour l'en-tête HTTP posé par le proxy (Caddy) :
 * celle de csp.ts, plus `frame-ancestors 'none'`, qu'une balise <meta> ne peut pas porter.
 * Usage (image web) : node --experimental-strip-types apps/web/scripts/csp-header.mjs
 */
import { contentSecurityPolicy } from '../csp.ts';

process.stdout.write(
  `${contentSecurityPolicy(process.env.VITE_API_URL)}; frame-ancestors 'none'\n`,
);
