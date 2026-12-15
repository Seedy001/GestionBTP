import { z } from 'zod';
import type { Role } from './roles';

/**
 * Entités synchronisées entre le téléphone et le serveur.
 *
 * Phase 0 : chantiers, lots, affectations, ouvriers et pointages.
 * Chaque phase suivante ajoute ses entités ici (une définition = un schéma de création,
 * un schéma de modification, une stratégie de conflit et des droits d'écriture).
 */
export const SYNC_ENTITIES = [
  'project',
  'lot',
  'projectMember',
  'worker',
  'projectWorker',
  'attendance',
] as const;
export const syncEntitySchema = z.enum(SYNC_ENTITIES);
export type SyncEntity = z.infer<typeof syncEntitySchema>;

// ---------------------------------------------------------------------------
// Briques communes
// ---------------------------------------------------------------------------

/** Montant en FCFA : entier positif, sans décimales. */
const money = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
/** Date sans heure, « AAAA-MM-JJ ». */
const isoDate = z.iso.date();
const id = z.uuid();
const shortText = z.string().trim().min(1).max(120);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

/** Une modification doit porter au moins un champ. */
function atLeastOneField<T extends z.ZodType<Record<string, unknown>>>(schema: T) {
  return schema.refine((value) => Object.keys(value).length > 0, { message: 'empty_patch' });
}

// ---------------------------------------------------------------------------
// Chantier
// ---------------------------------------------------------------------------

export const PROJECT_STATUSES = ['preparation', 'en_cours', 'suspendu', 'termine'] as const;

export const projectCreateSchema = z.strictObject({
  name: shortText,
  clientName: optionalText(120),
  address: optionalText(240),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  plannedStart: isoDate.nullable().optional(),
  plannedEnd: isoDate.nullable().optional(),
  /** Montant du marché HT. */
  contractAmount: money.optional(),
  /** Budget interne (coût prévu par l'entreprise). */
  internalBudget: money.nullable().optional(),
  status: z.enum(PROJECT_STATUSES).optional(),
});
export const projectPatchSchema = atLeastOneField(projectCreateSchema.partial());

// ---------------------------------------------------------------------------
// Lot
// ---------------------------------------------------------------------------

export const lotCreateSchema = z.strictObject({
  projectId: id,
  name: shortText,
  /** Montant du lot HT. */
  amount: money.optional(),
  /** Ordre d'affichage. */
  position: z.number().int().min(0).max(999).optional(),
  /** Poids du lot dans l'avancement global du chantier. */
  weight: z.number().min(0).max(1000).optional(),
});
export const lotPatchSchema = atLeastOneField(lotCreateSchema.omit({ projectId: true }).partial());

// ---------------------------------------------------------------------------
// Affectation d'un utilisateur à un chantier
// ---------------------------------------------------------------------------

export const projectMemberCreateSchema = z.strictObject({
  projectId: id,
  userId: id,
});

// ---------------------------------------------------------------------------
// Ouvrier
// ---------------------------------------------------------------------------

export const PAY_TYPES = ['journalier', 'mensuel', 'tacheron'] as const;

export const workerCreateSchema = z.strictObject({
  name: shortText,
  phone: optionalText(20),
  /** Poste : maçon, ferrailleur, manœuvre, coffreur… */
  trade: optionalText(60),
  payType: z.enum(PAY_TYPES).optional(),
  /** Taux journalier en FCFA. Masqué au chef de chantier. */
  dailyRate: money.optional(),
  /**
   * Jour où l'ouvrier a reçu la note d'information sur ses données personnelles (lue à voix
   * haute ou remise), loi 2008-12. `null` : pas encore informé.
   */
  informedAt: isoDate.nullable().optional(),
});
export const workerPatchSchema = atLeastOneField(workerCreateSchema.partial());

// ---------------------------------------------------------------------------
// Affectation d'un ouvrier à un chantier
// ---------------------------------------------------------------------------

export const projectWorkerCreateSchema = z.strictObject({
  projectId: id,
  workerId: id,
});

// ---------------------------------------------------------------------------
// Pointage
// ---------------------------------------------------------------------------

export const ATTENDANCE_STATUSES = ['present', 'demi_journee', 'absent', 'retard'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const attendanceCreateSchema = z.strictObject({
  projectId: id,
  workerId: id,
  date: isoDate,
  status: z.enum(ATTENDANCE_STATUSES),
  overtimeHours: z.number().min(0).max(24).optional(),
  /** Part des heures supplémentaires faite de nuit (pas plus que les heures supplémentaires). */
  nightHours: z.number().min(0).max(24).optional(),
  /**
   * Minutes de retard, notées par le chef de chantier quand le statut est « retard ».
   * L'application ne retire rien de la paie : le comptable ou les RH décident (hypothèse n° 9).
   */
  lateMinutes: z.number().int().min(1).max(720).nullable().optional(),
  lotId: id.nullable().optional(),
});
/** Un pointage se corrige (statut, heures sup, heures de nuit, retard, lot) mais ne change ni d'ouvrier, ni de chantier, ni de jour. */
export const attendancePatchSchema = atLeastOneField(
  attendanceCreateSchema
    .pick({ status: true, overtimeHours: true, nightHours: true, lateMinutes: true, lotId: true })
    .partial(),
);

// ---------------------------------------------------------------------------
// Types des lignes telles que stockées sur le téléphone
// ---------------------------------------------------------------------------

/** Colonnes techniques présentes sur toutes les lignes synchronisées. */
export interface RowMeta {
  id: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  createdBy: string | null;
  /** Curseur serveur de la dernière version connue ; `null` tant que la ligne n'a jamais été synchronisée. */
  serverSeq: number | null;
}

export type ProjectRow = RowMeta & z.infer<typeof projectCreateSchema>;
export type LotRow = RowMeta & z.infer<typeof lotCreateSchema>;
export type ProjectMemberRow = RowMeta & z.infer<typeof projectMemberCreateSchema>;
export type WorkerRow = RowMeta & z.infer<typeof workerCreateSchema>;
export type ProjectWorkerRow = RowMeta & z.infer<typeof projectWorkerCreateSchema>;
export type AttendanceRow = RowMeta &
  z.infer<typeof attendanceCreateSchema> & {
    /** Vrai si le serveur a fusionné deux saisies contradictoires : à vérifier par un responsable. */
    needsReview?: boolean;
    /** Renseigné quand le conducteur de travaux a validé le pointage (verrouillage). */
    validatedAt?: string | null;
  };

export interface EntityRowMap {
  project: ProjectRow;
  lot: LotRow;
  projectMember: ProjectMemberRow;
  worker: WorkerRow;
  projectWorker: ProjectWorkerRow;
  attendance: AttendanceRow;
}

// ---------------------------------------------------------------------------
// Définition partagée client / serveur
// ---------------------------------------------------------------------------

export interface EntityDefinition {
  /** Schéma de la charge utile d'une création. */
  create: z.ZodType<Record<string, unknown>>;
  /** Schéma d'une modification (champs modifiés uniquement). `null` : création / suppression seulement. */
  patch: z.ZodType<Record<string, unknown>> | null;
  /** Champs métier de l'entité (clés du schéma de création). */
  fields: readonly string[];
  /** Rôles autorisés à écrire. Vérifié côté serveur ; l'interface s'en sert pour masquer les actions. */
  writeRoles: readonly Role[];
  /** Champs monétaires masqués aux rôles qui ne voient pas les montants. */
  amountFields: readonly string[];
}

function define(
  create: z.ZodObject,
  patch: z.ZodType<Record<string, unknown>> | null,
  writeRoles: readonly Role[],
  amountFields: readonly string[] = [],
): EntityDefinition {
  return { create, patch, fields: Object.keys(create.shape), writeRoles, amountFields };
}

export const ENTITY_DEFINITIONS: Record<SyncEntity, EntityDefinition> = {
  project: define(
    projectCreateSchema,
    projectPatchSchema,
    ['owner', 'manager'],
    ['contractAmount', 'internalBudget'],
  ),
  lot: define(lotCreateSchema, lotPatchSchema, ['owner', 'manager'], ['amount']),
  projectMember: define(projectMemberCreateSchema, null, ['owner', 'manager']),
  worker: define(
    workerCreateSchema,
    workerPatchSchema,
    ['owner', 'manager', 'accountant'],
    ['dailyRate'],
  ),
  projectWorker: define(projectWorkerCreateSchema, null, ['owner', 'manager']),
  // Le chef de chantier pointe ; c'est sa seule écriture en Phase 0.
  attendance: define(attendanceCreateSchema, attendancePatchSchema, [
    'owner',
    'manager',
    'foreman',
  ]),
};
