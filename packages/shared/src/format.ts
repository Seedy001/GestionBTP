/** Fuseau de référence de l'application. */
export const APP_TIME_ZONE = 'Africa/Dakar';

/** Espace insécable : évite qu'un montant soit coupé en fin de ligne (écran et PDF). */
const NBSP = ' ';

/**
 * Formate un montant en francs CFA : « 1 250 000 FCFA ».
 * Le FCFA n'a pas de décimales : tout montant est un entier.
 */
export function formatFcfa(amount: number): string {
  if (!Number.isFinite(amount)) return '';
  const rounded = Math.round(amount);
  const digits = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return `${rounded < 0 ? '-' : ''}${digits}${NBSP}FCFA`;
}

/** Date du jour à Dakar au format ISO « AAAA-MM-JJ » (clé métier des pointages). */
export function todayInDakar(now: Date = new Date()): string {
  // Le format « en-CA » produit directement AAAA-MM-JJ.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Affiche une date au format local « JJ/MM/AAAA ».
 * Accepte une date seule (« 2026-11-11 ») ou un horodatage ISO complet.
 */
export function formatDate(value: string | Date): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    // Date seule : aucune conversion de fuseau, on réordonne simplement.
    const [y, m, d] = value.split('-');
    return `${d}/${m}/${y}`;
  }
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: APP_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

/** Heure locale « HH:MM » à Dakar. */
export function formatTime(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: APP_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
