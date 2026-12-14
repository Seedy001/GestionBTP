import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/prisma/client';

export { Prisma, PrismaClient };

/** Client Prisma utilisable aussi bien hors transaction que dans une transaction. */
export type Db = PrismaClient | Prisma.TransactionClient;

export function createPrisma(databaseUrl: string): PrismaClient {
  // Prisma 7 : accès PostgreSQL par l'adaptateur `pg` (aucun moteur natif à déployer).
  const adapter = new PrismaPg({ connectionString: databaseUrl });
  return new PrismaClient({ adapter });
}
