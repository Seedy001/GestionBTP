/**
 * Purge des données techniques arrivées au bout de leur durée de conservation
 * (codes de mot de passe oublié, sessions fermées). Voir docs/DONNEES-PERSONNELLES.md.
 *
 * Usage : pnpm --filter @chantier/api privacy:purge
 * À lancer chaque jour par la tâche planifiée de l'hébergement (cron ou équivalent).
 */
import { createPrisma } from '../src/db';
import { loadEnv } from '../src/env';
import { purgeExpired } from '../src/modules/privacy/retention';

const env = loadEnv();
const prisma = createPrisma(env.DATABASE_URL);
try {
  const result = await purgeExpired(prisma);
  console.log(
    `Purge : ${result.passwordResets} code(s) de mot de passe, ${result.sessions} session(s).`,
  );
} finally {
  await prisma.$disconnect();
}
