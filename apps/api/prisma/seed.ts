/**
 * Données de démonstration : une entreprise fictive, deux chantiers, leurs lots, des ouvriers
 * et quelques jours de pointage.
 *
 * Usage : pnpm db:seed            (ne fait rien si la démo existe déjà)
 *         pnpm db:seed -- --reset (supprime puis recrée l'entreprise de démo)
 *
 * ⚠️ Comptes à mot de passe connu : pour le développement uniquement.
 */
import { todayInDakar, uuidv7 } from '@chantier/shared';
import { createPrisma } from '../src/db';
import { loadEnv } from '../src/env';
import { hashPassword } from '../src/lib/passwords';

const DEMO_COMPANY_ID = '01900000-0000-7000-8000-000000000001';
const DEMO_PASSWORD = 'Chantier2026';

const env = loadEnv();
if (env.NODE_ENV === 'production') {
  console.error('Refus : les données de démonstration ne se chargent pas en production.');
  process.exit(1);
}

const prisma = createPrisma(env.DATABASE_URL);
const reset = process.argv.includes('--reset');

const existing = await prisma.company.findUnique({ where: { id: DEMO_COMPANY_ID } });
if (existing && !reset) {
  console.log('La démo existe déjà (ajouter « -- --reset » pour la recréer).');
  await prisma.$disconnect();
  process.exit(0);
}

/** Jour (AAAA-MM-JJ) situé `daysAgo` jours avant aujourd'hui, heure de Dakar. */
function dayOffset(daysAgo: number): Date {
  const today = new Date(`${todayInDakar()}T00:00:00.000Z`);
  today.setUTCDate(today.getUTCDate() - daysAgo);
  return today;
}

await prisma.$transaction(
  async (tx) => {
    if (existing) {
      // Suppression en cascade de l'entreprise de démo uniquement.
      const tables = await tx.$queryRaw<{ table_name: string }[]>`
        SELECT table_name FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'company_id'`;
      for (const { table_name } of tables) {
        await tx.$executeRawUnsafe(
          `DELETE FROM "${table_name}" WHERE company_id = $1::uuid`,
          DEMO_COMPANY_ID,
        );
      }
      await tx.company.delete({ where: { id: DEMO_COMPANY_ID } });
    }

    // Compteur de synchronisation : chaque ligne créée reçoit un numéro croissant.
    let seq = 0n;
    const meta = () => ({ id: uuidv7(), companyId: DEMO_COMPANY_ID, serverSeq: ++seq });

    await tx.company.create({
      data: {
        id: DEMO_COMPANY_ID,
        name: 'Baobab Construction SARL',
        address: 'Sacré-Cœur 3, Dakar',
      },
    });

    // --- Utilisateurs : un par rôle ---
    const passwordHash = await hashPassword(DEMO_PASSWORD);
    const accounts = [
      { name: 'Awa Diagne', username: 'awa.diagne', phone: '+221770000001', role: 'owner' },
      { name: 'Babacar Gueye', username: 'babacar.gueye', phone: '+221770000002', role: 'manager' },
      { name: 'Amadou Sy', username: 'amadou.sy', phone: '+221770000003', role: 'foreman' },
      { name: 'Fatou Mbaye', username: 'fatou.mbaye', phone: '+221770000004', role: 'accountant' },
      { name: 'Client Démo', username: 'client.demo', phone: '+221770000005', role: 'viewer' },
    ] as const;
    const users = [];
    for (const account of accounts) {
      users.push(
        await tx.user.create({
          data: { id: uuidv7(), companyId: DEMO_COMPANY_ID, passwordHash, ...account },
        }),
      );
    }
    const [owner, manager, foreman] = users;

    // --- Chantiers et lots ---
    const sites = [
      {
        name: 'Immeuble R+2 – Mermoz',
        clientName: 'SCI Les Filaos',
        address: 'Mermoz Pyrotechnie, Dakar',
        latitude: 14.7069,
        longitude: -17.4744,
        contractAmount: 185_000_000n,
        internalBudget: 152_000_000n,
        plannedStart: dayOffset(60),
        plannedEnd: dayOffset(-240),
        lots: [
          ['Terrassement', 9_500_000n, 5],
          ['Gros œuvre', 92_000_000n, 50],
          ['Électricité', 21_000_000n, 11],
          ['Plomberie', 17_500_000n, 9],
          ['Menuiserie', 24_000_000n, 13],
          ['Peinture', 21_000_000n, 12],
        ],
      },
      {
        name: 'Villa – Almadies',
        clientName: 'M. et Mme Kane',
        address: 'Route des Almadies, Dakar',
        latitude: 14.7453,
        longitude: -17.5142,
        contractAmount: 78_000_000n,
        internalBudget: 64_000_000n,
        plannedStart: dayOffset(25),
        plannedEnd: dayOffset(-180),
        lots: [
          ['Terrassement', 4_000_000n, 5],
          ['Gros œuvre', 38_000_000n, 49],
          ['Électricité', 9_000_000n, 12],
          ['Plomberie', 8_500_000n, 11],
          ['Carrelage', 10_500_000n, 13],
          ['Peinture', 8_000_000n, 10],
        ],
      },
    ] as const;

    const projectIds: string[] = [];
    for (const site of sites) {
      const { lots, ...project } = site;
      const created = await tx.project.create({
        data: { ...meta(), ...project, status: 'en_cours', createdBy: owner!.id },
      });
      projectIds.push(created.id);
      for (const [index, [name, amount, weight]] of lots.entries()) {
        await tx.lot.create({
          data: {
            ...meta(),
            projectId: created.id,
            name,
            amount,
            weight,
            position: index,
            createdBy: owner!.id,
          },
        });
      }
      // Le conducteur de travaux et le chef de chantier sont affectés aux deux chantiers.
      for (const member of [manager!, foreman!]) {
        await tx.projectMember.create({
          data: { ...meta(), projectId: created.id, userId: member.id, createdBy: owner!.id },
        });
      }
    }

    // --- Ouvriers ---
    const crew = [
      ['Modou Fall', 'Maçon', 6000n, 0],
      ['Ibrahima Sarr', 'Maçon', 6000n, 0],
      ['Cheikh Diop', 'Ferrailleur', 6500n, 0],
      ['Mamadou Ba', 'Coffreur', 6500n, 0],
      ['Ousmane Sow', 'Manœuvre', 3500n, 0],
      ['Abdou Ndiaye', 'Manœuvre', 3500n, 0],
      ['Pape Cissé', 'Manœuvre', 3500n, 0],
      ['Lamine Faye', 'Électricien', 7000n, 0],
      ['Moussa Thiam', 'Maçon', 6000n, 1],
      ['Aliou Kébé', 'Ferrailleur', 6500n, 1],
      ['Samba Diallo', 'Manœuvre', 3500n, 1],
      ['Youssou Seck', 'Manœuvre', 3500n, 1],
      ['El Hadji Wade', 'Plombier', 7000n, 1],
    ] as const;

    const workersBySite: string[][] = [[], []];
    for (const [name, trade, dailyRate, siteIndex] of crew) {
      const worker = await tx.worker.create({
        data: { ...meta(), name, trade, dailyRate, payType: 'journalier', createdBy: owner!.id },
      });
      workersBySite[siteIndex]!.push(worker.id);
      await tx.projectWorker.create({
        data: {
          ...meta(),
          projectId: projectIds[siteIndex]!,
          workerId: worker.id,
          createdBy: manager!.id,
        },
      });
    }

    // --- Pointages des 6 derniers jours ouvrés (aujourd'hui reste à pointer dans l'application) ---
    for (let daysAgo = 1, done = 0; done < 6; daysAgo++) {
      const date = dayOffset(daysAgo);
      if (date.getUTCDay() === 0) continue; // pas de pointage le dimanche
      done += 1;
      for (const [siteIndex, workerIds] of workersBySite.entries()) {
        for (const [index, workerId] of workerIds.entries()) {
          // Répartition fixe (reproductible) : quelques absences, demi-journées et heures sup.
          const roll = (index * 7 + daysAgo * 3 + siteIndex) % 11;
          await tx.attendance.create({
            data: {
              ...meta(),
              projectId: projectIds[siteIndex]!,
              workerId,
              date,
              status: roll === 0 ? 'absent' : roll === 1 ? 'demi_journee' : 'present',
              overtimeHours: roll === 5 ? 2 : 0,
              createdBy: foreman!.id,
            },
          });
        }
      }
    }

    // --- Matériaux et livraisons (étape 6) : quantités seulement, aucun prix ---
    const materialSpecs = [
      ['Ciment CPJ 45', 'sac', 50],
      ['Fer de 10', 'barre', 40],
      ['Fer de 12', 'barre', 30],
      ['Sable de dune', 'voyage', 1],
      ['Gravier 8/16', 'm3', 3],
    ] as const;
    const mat: Record<string, string> = {};
    for (const [name, unit, alertThreshold] of materialSpecs) {
      const material = await tx.material.create({
        data: { ...meta(), name, unit, alertThreshold, createdBy: manager!.id },
      });
      mat[name] = material.id;
    }
    const quincaillerie = await tx.supplier.create({
      data: {
        ...meta(),
        name: 'Quincaillerie Teranga',
        phone: '33 800 00 01',
        createdBy: manager!.id,
      },
    });
    const carriere = await tx.supplier.create({
      data: {
        ...meta(),
        name: 'Carrière du Cap-Vert',
        phone: '33 800 00 02',
        createdBy: manager!.id,
      },
    });

    const mainSite = projectIds[0]!;
    const mainLots = await tx.lot.findMany({
      where: { projectId: mainSite },
      orderBy: { position: 'asc' },
    });
    const structureLot = mainLots[1]?.id ?? mainLots[0]?.id ?? null;
    const dateAt = (daysAgo: number) => new Date(dayOffset(daysAgo).getTime() + 9 * 3_600_000);

    // Demande livrée (ciment), demande validée en attente de livraison (fer de 12),
    // demande du chef de chantier qui attend la décision du bureau (gravier et ciment).
    const delivered = await tx.materialRequest.create({
      data: {
        ...meta(),
        projectId: mainSite,
        items: [{ materialId: mat['Ciment CPJ 45']!, quantity: 200 }],
        status: 'livree',
        decidedAt: dateAt(10),
        createdBy: foreman!.id,
        createdAt: dateAt(11),
      },
    });
    await tx.materialRequest.create({
      data: {
        ...meta(),
        projectId: mainSite,
        items: [{ materialId: mat['Fer de 12']!, quantity: 40 }],
        neededBy: dayOffset(-2),
        status: 'validee',
        officeNote: 'Commande passée, livraison prévue cette semaine.',
        decidedAt: dateAt(2),
        createdBy: foreman!.id,
        createdAt: dateAt(3),
      },
    });
    await tx.materialRequest.create({
      data: {
        ...meta(),
        projectId: mainSite,
        items: [
          { materialId: mat['Gravier 8/16']!, quantity: 6 },
          { materialId: mat['Ciment CPJ 45']!, quantity: 100 },
        ],
        neededBy: dayOffset(-3),
        note: 'Pour le coulage de la dalle du R+1.',
        status: 'demandee',
        createdBy: foreman!.id,
        createdAt: dateAt(1),
      },
    });

    const movements: {
      site: string;
      material: string;
      type: 'entree' | 'sortie' | 'ajustement';
      quantity: number;
      daysAgo: number;
      supplierId?: string;
      voucherNumber?: string;
      materialRequestId?: string;
      lotId?: string | null;
      note?: string;
    }[] = [
      {
        site: mainSite,
        material: 'Ciment CPJ 45',
        type: 'entree',
        quantity: 200,
        daysAgo: 9,
        supplierId: quincaillerie.id,
        voucherNumber: 'BL-1042',
        materialRequestId: delivered.id,
      },
      {
        site: mainSite,
        material: 'Fer de 10',
        type: 'entree',
        quantity: 120,
        daysAgo: 9,
        supplierId: quincaillerie.id,
        voucherNumber: 'BL-1043',
      },
      {
        site: mainSite,
        material: 'Fer de 12',
        type: 'entree',
        quantity: 20,
        daysAgo: 9,
        supplierId: quincaillerie.id,
        voucherNumber: 'BL-1043',
      },
      {
        site: mainSite,
        material: 'Sable de dune',
        type: 'entree',
        quantity: 3,
        daysAgo: 7,
        supplierId: carriere.id,
        voucherNumber: '221',
      },
      {
        site: mainSite,
        material: 'Ciment CPJ 45',
        type: 'sortie',
        quantity: 40,
        daysAgo: 6,
        lotId: structureLot,
      },
      {
        site: mainSite,
        material: 'Fer de 10',
        type: 'sortie',
        quantity: 30,
        daysAgo: 6,
        lotId: structureLot,
      },
      {
        site: mainSite,
        material: 'Ciment CPJ 45',
        type: 'sortie',
        quantity: 45,
        daysAgo: 5,
        lotId: structureLot,
      },
      {
        site: mainSite,
        material: 'Fer de 12',
        type: 'sortie',
        quantity: 15,
        daysAgo: 4,
        lotId: structureLot,
      },
      {
        site: mainSite,
        material: 'Sable de dune',
        type: 'sortie',
        quantity: 2,
        daysAgo: 4,
        lotId: structureLot,
      },
      {
        site: mainSite,
        material: 'Ciment CPJ 45',
        type: 'sortie',
        quantity: 50,
        daysAgo: 3,
        lotId: structureLot,
      },
      {
        site: mainSite,
        material: 'Ciment CPJ 45',
        type: 'ajustement',
        quantity: -5,
        daysAgo: 2,
        note: 'Sacs abîmés par la pluie.',
      },
      {
        site: projectIds[1]!,
        material: 'Ciment CPJ 45',
        type: 'entree',
        quantity: 80,
        daysAgo: 4,
        supplierId: quincaillerie.id,
        voucherNumber: 'BL-1051',
      },
    ];
    for (const movement of movements) {
      await tx.stockMovement.create({
        data: {
          ...meta(),
          projectId: movement.site,
          materialId: mat[movement.material]!,
          type: movement.type,
          quantity: movement.quantity,
          supplierId: movement.supplierId ?? null,
          voucherNumber: movement.voucherNumber ?? null,
          materialRequestId: movement.materialRequestId ?? null,
          lotId: movement.lotId ?? null,
          date: dayOffset(movement.daysAgo),
          note: movement.note ?? null,
          createdBy: foreman!.id,
        },
      });
    }

    await tx.syncState.create({ data: { companyId: DEMO_COMPANY_ID, lastSeq: seq } });
  },
  { timeout: 60_000, maxWait: 10_000 },
);

console.log(`
Données de démonstration chargées : Baobab Construction SARL

  Rôle                    Nom d'utilisateur   Mot de passe
  Patron                  awa.diagne          ${DEMO_PASSWORD}
  Conducteur de travaux   babacar.gueye       ${DEMO_PASSWORD}
  Chef de chantier        amadou.sy           ${DEMO_PASSWORD}
  Comptable               fatou.mbaye         ${DEMO_PASSWORD}
  Client (lecture seule)  client.demo         ${DEMO_PASSWORD}
`);
await prisma.$disconnect();
