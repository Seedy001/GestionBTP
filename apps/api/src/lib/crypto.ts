import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/** Empreinte SHA-256 en hexadécimal (stockage des jetons de rafraîchissement). */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Jeton opaque aléatoire (256 bits), sûr pour une URL. */
export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

const VERSION = 'v1';

/**
 * Chiffre un champ sensible (ex. numéro de pièce d'identité) en AES-256-GCM.
 * Format stocké : « v1.<iv>.<étiquette>.<données> » en base64url — le préfixe de version
 * permettra de changer de clé ou d'algorithme sans casser les données existantes.
 */
export function encryptField(plain: string, keyBase64: string): string {
  const key = Buffer.from(keyBase64, 'base64');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    VERSION,
    iv.toString('base64url'),
    tag.toString('base64url'),
    data.toString('base64url'),
  ].join('.');
}

export function decryptField(stored: string, keyBase64: string): string {
  const [version, iv, tag, data] = stored.split('.');
  if (version !== VERSION || !iv || !tag || !data) {
    throw new Error('Format de champ chiffré inconnu');
  }
  const key = Buffer.from(keyBase64, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
