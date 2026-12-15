import type { Plugin } from 'vite';

/**
 * Politique de sécurité du contenu (CSP) de l'application, posée dans index.html au build.
 *
 * Tout vient de l'application elle-même : pas de script en ligne, pas de script ni de police
 * d'un autre site, pas d'`eval`. Une injection de code (XSS) ne peut donc ni charger de script
 * ni envoyer de données ailleurs que vers l'API. `data:` et `blob:` servent aux images (logo,
 * aperçus) et aux fichiers partagés.
 *
 * Le développement (`vite dev`) n'en a pas : Vite y injecte des scripts en ligne.
 * `frame-ancestors` ne peut pas être posé par une balise <meta> : le proxy de l'hébergeur doit
 * envoyer l'en-tête complet (voir docs/DONNEES-PERSONNELLES.md, « Ce qui dépend de l'hébergeur »).
 */
export function contentSecurityPolicy(apiUrl: string | undefined): string {
  const connect = ["'self'"];
  // API sur une autre origine (VITE_API_URL absolue) : autorisée explicitement.
  if (apiUrl && /^https?:\/\//.test(apiUrl)) connect.push(new URL(apiUrl).origin);
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    `connect-src ${connect.join(' ')}`,
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

export function cspPlugin(apiUrl: string | undefined): Plugin {
  return {
    name: 'chantier-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: () => [
        {
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: contentSecurityPolicy(apiUrl),
          },
          injectTo: 'head-prepend',
        },
      ],
    },
  };
}
