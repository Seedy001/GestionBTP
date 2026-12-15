import type { Role } from './roles';

/**
 * Données personnelles (loi sénégalaise n° 2008-12, Commission de protection des données
 * personnelles — CDP). Voir docs/DONNEES-PERSONNELLES.md.
 */

/**
 * Version de la note d'information affichée aux comptes. À changer chaque fois que son texte
 * change sur le fond : chaque compte la relit et la confirme à sa prochaine ouverture.
 */
export const PRIVACY_NOTICE_VERSION = '2026-12-15';

/** Rôles qui peuvent consulter et exporter les données d'un ouvrier. */
export function canExportWorkerData(role: Role): boolean {
  return role === 'owner' || role === 'manager' || role === 'accountant';
}

/**
 * Seul le patron efface les données d'une personne : c'est irréversible, et l'entreprise est
 * responsable du traitement.
 */
export function canErasePersonalData(role: Role): boolean {
  return role === 'owner';
}

/** Libellé qui remplace le nom d'un ouvrier effacé (sans rien qui permette de le retrouver). */
export function anonymizedWorkerName(id: string): string {
  return `Ouvrier effacé ${id.replace(/-/g, '').slice(-4).toUpperCase()}`;
}

export const ANONYMIZED_USER_NAME = 'Compte effacé';

export interface PrivacyAcceptResponse {
  privacyNoticeVersion: string;
  acceptedAt: string;
}

export interface EraseResponse {
  erased: true;
}
