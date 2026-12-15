import { uuidv7 } from '@chantier/shared';
import type { Db, Prisma } from '../db';

export interface AuditEntry {
  companyId: string;
  userId: string | null;
  /** Exemple : « attendance.update_locked ». */
  action: string;
  entity?: string;
  entityId?: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  deviceId?: string;
}

/**
 * Ajoute une ligne au journal d'audit.
 * À appeler dans la MÊME transaction que l'action tracée : pas d'action sensible sans trace.
 * Ne jamais y mettre de mot de passe ni de jeton (voir aussi l'effacement : modules/privacy).
 */
export async function audit(db: Db, entry: AuditEntry): Promise<void> {
  await db.auditLog.create({
    data: {
      id: uuidv7(),
      companyId: entry.companyId,
      userId: entry.userId,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId,
      before: entry.before,
      after: entry.after,
      deviceId: entry.deviceId,
    },
  });
}
