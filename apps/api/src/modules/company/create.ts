import {
  passwordProblem,
  passwordSchema,
  phoneSchema,
  usernameSchema,
  uuidv7,
} from '@chantier/shared';
import { z } from 'zod';
import type { Prisma, PrismaClient } from '../../db';
import { audit } from '../../lib/audit';
import { hashPassword } from '../../lib/passwords';

export interface NewCompany {
  companyName: string;
  ownerName: string;
  /** Nom d'utilisateur déjà normalisé (minuscules). */
  username: string;
  /** Téléphone déjà normalisé (+221…). */
  phone: string;
  passwordHash: string;
  deviceId?: string;
  /** Action notée au journal : inscription par l'application ou création par l'exploitant. */
  auditAction: 'company.registered' | 'company.created_by_operator';
}

/**
 * Crée une entreprise, son compteur de synchronisation et son compte patron, dans la
 * transaction de l'appelant. Le nom d'utilisateur et le numéro doivent avoir été vérifiés libres
 * avant l'appel.
 */
export async function createCompanyWithOwner(tx: Prisma.TransactionClient, input: NewCompany) {
  const company = await tx.company.create({
    data: { id: uuidv7(), name: input.companyName },
  });
  await tx.syncState.create({ data: { companyId: company.id } });
  const user = await tx.user.create({
    data: {
      id: uuidv7(),
      companyId: company.id,
      name: input.ownerName,
      username: input.username,
      phone: input.phone,
      passwordHash: input.passwordHash,
      role: 'owner',
    },
  });
  await audit(tx, {
    companyId: company.id,
    userId: user.id,
    action: input.auditAction,
    entity: 'company',
    entityId: company.id,
    deviceId: input.deviceId,
  });
  return { company, user };
}

/**
 * Création d'une entreprise par l'exploitant (commande `company:create`), quand l'inscription
 * publique est fermée (`ALLOW_REGISTRATION=false`, la règle en production).
 */
export const operatorCompanySchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  ownerName: z.string().trim().min(2).max(120),
  username: usernameSchema,
  phone: phoneSchema,
  password: passwordSchema,
});

/** Données refusées avant la création, avec un message lisible par l'exploitant. */
export class CompanyCreationError extends Error {}

export async function createCompanyAsOperator(
  prisma: PrismaClient,
  input: z.input<typeof operatorCompanySchema>,
) {
  const data = operatorCompanySchema.parse(input);
  if (passwordProblem(data.password, data)) {
    throw new CompanyCreationError(
      'Mot de passe refusé : il contient le nom d’utilisateur ou le numéro.',
    );
  }
  const others = await prisma.user.findMany({
    where: { OR: [{ username: data.username }, { phone: data.phone }] },
    select: { username: true },
  });
  if (others.some((o) => o.username === data.username)) {
    throw new CompanyCreationError('Ce nom d’utilisateur est déjà pris.');
  }
  if (others.length > 0) throw new CompanyCreationError('Ce numéro de téléphone a déjà un compte.');
  const passwordHash = await hashPassword(data.password);
  return prisma.$transaction((tx) =>
    createCompanyWithOwner(tx, {
      companyName: data.companyName,
      ownerName: data.ownerName,
      username: data.username,
      phone: data.phone,
      passwordHash,
      auditAction: 'company.created_by_operator',
    }),
  );
}
