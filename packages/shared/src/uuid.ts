/**
 * UUID v7 (RFC 9562) : 48 bits d'horodatage (ms) puis de l'aléa.
 *
 * Pourquoi v7 et pas v4 : les identifiants sont créés hors ligne sur le téléphone ;
 * comme ils sont ordonnés dans le temps, les index PostgreSQL restent compacts et
 * l'ordre de création est lisible sans colonne supplémentaire.
 */
export function uuidv7(now: number = Date.now()): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);

  // Horodatage sur 48 bits, octet de poids fort en premier.
  // On passe par des divisions : les opérateurs binaires JS sont limités à 32 bits.
  let ts = Math.floor(now);
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ts % 256;
    ts = Math.floor(ts / 256);
  }

  bytes[6] = 0x70 | (bytes[6]! & 0x0f); // version 7
  bytes[8] = 0x80 | (bytes[8]! & 0x3f); // variante RFC

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Extrait l'horodatage (ms) d'un UUID v7. Utile au diagnostic. */
export function uuidv7Timestamp(id: string): number {
  return parseInt(id.replace(/-/g, '').slice(0, 12), 16);
}
