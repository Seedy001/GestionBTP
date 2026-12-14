import argon2 from 'argon2';

/** Hachage argon2id avec les paramètres par défaut de la bibliothèque (recommandations OWASP). */
export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

// Empreinte factice : quand le numéro est inconnu, on vérifie quand même un mot de passe
// pour que le temps de réponse ne révèle pas si un compte existe.
let dummyHash: Promise<string> | undefined;
export function verifyDummyPassword(password: string): Promise<boolean> {
  dummyHash ??= hashPassword('mot-de-passe-factice');
  return dummyHash.then((hash) => verifyPassword(hash, password));
}
