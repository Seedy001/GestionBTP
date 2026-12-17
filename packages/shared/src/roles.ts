import { z } from 'zod';

/**
 * Rôles de l'application.
 * - owner      : patron / gérant
 * - manager    : conducteur de travaux
 * - foreman    : chef de chantier
 * - accountant : comptable / administratif
 * - viewer     : client / maître d'ouvrage (lecture seule)
 */
export const ROLES = ['owner', 'manager', 'foreman', 'accountant', 'viewer'] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

/**
 * Règle métier : le chef de chantier ne voit ni les salaires ni les montants.
 * Le client (viewer) non plus : il ne consulte que des rapports préparés pour lui.
 * Cette règle est appliquée côté serveur (masquage des champs) ; l'interface s'y conforme.
 */
export function canSeeAmounts(role: Role): boolean {
  return role === 'owner' || role === 'manager' || role === 'accountant';
}

/** Rôles autorisés à gérer les comptes utilisateurs de l'entreprise. */
export function canManageUsers(role: Role): boolean {
  return role === 'owner';
}

/** Rôles autorisés à corriger un élément verrouillé (avec trace dans le journal d'audit). */
export function canOverrideLock(role: Role): boolean {
  return role === 'owner' || role === 'manager';
}

/** Le rôle viewer ne synchronise aucune donnée : il passera par des liens de lecture (Phase 6). */
export function canSync(role: Role): boolean {
  return role !== 'viewer';
}

/**
 * Rôles limités aux chantiers où ils sont affectés (table project_members) :
 * ils ne reçoivent que ces chantiers et ne peuvent écrire que sur eux.
 * Les autres rôles voient toute l'entreprise.
 */
export function isProjectScoped(role: Role): boolean {
  return role === 'foreman';
}

/** Rôles autorisés à valider les pointages (conducteur de travaux et patron). */
export function canValidateAttendance(role: Role): boolean {
  return role === 'owner' || role === 'manager';
}

/**
 * Étape 7 : valider les relevés d'avancement, choisir les photos montrées au client et gérer
 * les liens de lecture du client. Le bureau : patron et conducteur de travaux.
 */
export function canManageClientView(role: Role): boolean {
  return role === 'owner' || role === 'manager';
}
