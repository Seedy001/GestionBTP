import type { Db } from '../../db';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Durées de conservation des données techniques (docs/DONNEES-PERSONNELLES.md).
 * Les données métier (ouvriers, pointages, paies) ne sont pas purgées ici : elles suivent les
 * durées légales et se suppriment par l'effacement à la demande.
 */
export const RETENTION = {
  /** Codes « mot de passe oublié » : gardés un jour après leur expiration (diagnostic). */
  passwordResetDays: 1,
  /** Sessions fermées ou expirées : gardées 90 jours (savoir quel appareil était connecté). */
  closedSessionDays: 90,
} as const;

export interface PurgeResult {
  passwordResets: number;
  sessions: number;
}

/** Supprime les données techniques dont la durée de conservation est dépassée. */
export async function purgeExpired(db: Db, now = new Date()): Promise<PurgeResult> {
  const resetLimit = new Date(now.getTime() - RETENTION.passwordResetDays * DAY_MS);
  const sessionLimit = new Date(now.getTime() - RETENTION.closedSessionDays * DAY_MS);

  const passwordResets = await db.passwordReset.deleteMany({
    where: { expiresAt: { lt: resetLimit } },
  });
  const sessions = await db.refreshToken.deleteMany({
    where: {
      OR: [{ revokedAt: { lt: sessionLimit } }, { expiresAt: { lt: sessionLimit } }],
    },
  });
  return { passwordResets: passwordResets.count, sessions: sessions.count };
}
