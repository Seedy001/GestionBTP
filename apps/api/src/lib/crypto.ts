import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';

/** Empreinte SHA-256 en hexadécimal (stockage des jetons de rafraîchissement). */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Empreinte HMAC-SHA-256 (code court : une fuite de la base ne suffit pas à le retrouver). */
export function hmac(value: string, secret: string): string {
  return createHmac('sha256', secret).update(value).digest('hex');
}

/** Comparaison à temps constant de deux empreintes hexadécimales. */
export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Code numérique à usage unique (6 chiffres par défaut), tiré au hasard cryptographique. */
export function numericCode(digits = 6): string {
  return String(randomInt(0, 10 ** digits)).padStart(digits, '0');
}

/** Jeton opaque aléatoire (256 bits), sûr pour une URL. */
export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}
