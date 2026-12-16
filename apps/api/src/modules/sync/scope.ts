import { type Role, type SyncEntity, isProjectScoped } from '@chantier/shared';
import { createHash } from 'node:crypto';
import type { Db } from '../../db';

/**
 * Périmètre de données d'un compte.
 *
 * - Patron, conducteur de travaux, comptable : toute l'entreprise (`projectIds` = null).
 * - Chef de chantier : seulement les chantiers où il est affecté (project_members), les lots,
 *   affectations, pointages, journaux, photos, réserves, relevés d'avancement, mouvements de stock et demandes de matériaux de ces chantiers, et les ouvriers qui y sont (ou y ont été)
 *   affectés ; le catalogue des matériaux et des fournisseurs (sans prix) de l'entreprise.
 *
 * Le périmètre est relu à chaque requête : retirer une affectation coupe l'accès tout de suite.
 */
export interface SyncScope {
  /** Chantiers accessibles ; `null` = tous ceux de l'entreprise. */
  projectIds: ReadonlySet<string> | null;
  /** Ouvriers visibles ; `null` = tous ceux de l'entreprise. */
  workerIds: ReadonlySet<string> | null;
  /**
   * Empreinte du périmètre. Le téléphone la garde ; si elle change (nouvelle affectation),
   * il se resynchronise depuis zéro pour recevoir les lignes anciennes devenues visibles.
   */
  key: string;
}

export const FULL_SCOPE: SyncScope = { projectIds: null, workerIds: null, key: 'company' };

export async function loadScope(
  db: Db,
  auth: { companyId: string; userId: string; role: Role },
): Promise<SyncScope> {
  if (!isProjectScoped(auth.role)) return FULL_SCOPE;

  const memberships = await db.projectMember.findMany({
    where: {
      companyId: auth.companyId,
      userId: auth.userId,
      deletedAt: null,
      project: { deletedAt: null },
    },
    select: { projectId: true },
  });
  const projectIds = [...new Set(memberships.map((m) => m.projectId))].sort();

  // Affectations supprimées comprises : les anciens pointages gardent le nom de l'ouvrier.
  const links = await db.projectWorker.findMany({
    where: { companyId: auth.companyId, projectId: { in: projectIds } },
    select: { workerId: true },
  });
  const workerIds = [...new Set(links.map((l) => l.workerId))].sort();

  const key = createHash('sha256')
    .update(`${projectIds.join(',')}|${workerIds.join(',')}`)
    .digest('base64url')
    .slice(0, 22);

  return { projectIds: new Set(projectIds), workerIds: new Set(workerIds), key };
}

/** Filtre Prisma qui restreint une entité au périmètre (vide si le périmètre est complet). */
export function scopeFilter(scope: SyncScope, entity: SyncEntity): Record<string, unknown> {
  if (!scope.projectIds || !scope.workerIds) return {};
  const projects = [...scope.projectIds];
  switch (entity) {
    case 'project':
      return { id: { in: projects } };
    case 'worker':
      return { id: { in: [...scope.workerIds] } };
    case 'lot':
    case 'projectMember':
    case 'projectWorker':
    case 'attendance':
    case 'dailyReport':
    case 'photo':
    case 'punchItem':
    case 'progressEntry':
    case 'materialRequest':
    case 'stockMovement':
      return { projectId: { in: projects } };
    // Catalogue de l'entreprise (noms et unités, sans prix) : visible de tous les rôles.
    case 'material':
    case 'supplier':
      return {};
  }
}

/** Vrai si le compte peut écrire sur ce chantier. */
export function canWriteProject(scope: SyncScope, projectId: unknown): boolean {
  if (!scope.projectIds) return true;
  return typeof projectId === 'string' && scope.projectIds.has(projectId);
}
