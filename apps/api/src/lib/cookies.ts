import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Cookie de session (jeton de rafraîchissement).
 *
 * HttpOnly : le JavaScript de la page ne peut pas le lire, donc une faille XSS ne peut pas
 * voler la session. SameSite=Strict : le navigateur ne l'envoie jamais depuis un autre site
 * (pas de requête forgée). Secure en production : jamais en clair sur le réseau.
 * L'API doit être servie sur la même origine que l'application (`/api` derrière le proxy).
 */
export const SESSION_COOKIE = 'cf_refresh';

/** Lit un cookie de la requête, sans dépendance supplémentaire. */
export function readCookie(request: FastifyRequest, name: string): string | null {
  const header = request.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return null;
    }
  }
  return null;
}

interface CookieOptions {
  maxAgeSeconds: number;
  secure: boolean;
}

function serialize(name: string, value: string, { maxAgeSeconds, secure }: CookieOptions): string {
  return [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
    'SameSite=Strict',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function setSessionCookie(reply: FastifyReply, token: string, options: CookieOptions): void {
  reply.header('Set-Cookie', serialize(SESSION_COOKIE, token, options));
}

export function clearSessionCookie(reply: FastifyReply, secure: boolean): void {
  reply.header('Set-Cookie', serialize(SESSION_COOKIE, '', { maxAgeSeconds: 0, secure }));
}
