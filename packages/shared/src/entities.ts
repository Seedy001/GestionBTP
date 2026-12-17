import { z } from 'zod';
import type { Role } from './roles';

/**
 * Entités synchronisées entre le téléphone et le serveur.
 *
 * Phase 0 : chantiers, lots, affectations, ouvriers et pointages.
 * Étape 5 : journal du jour, photos, réserves et relevés d'avancement des lots.
 * Étape 6 : matériaux, fournisseurs, mouvements de stock (livraisons, sorties) et demandes.
 * Étape 7 : quantités prévues et faites par lot, validation des relevés, photos montrées au client.
 * Chaque étape suivante ajoute ses entités ici (une définition = un schéma de création,
 * un schéma de modification, une stratégie de conflit et des droits d'écriture).
 */
export const SYNC_ENTITIES = [
  'project',
  'lot',
  'projectMember',
  'worker',
  'projectWorker',
  'attendance',
  'dailyReport',
  'photo',
  'punchItem',
  'progressEntry',
  'material',
  'supplier',
  'materialRequest',
  'stockMovement',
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

/** Unités d'un lot de travaux (étape 7). Mêmes noms que celles des matériaux. */
export const LOT_UNITS = ['m2', 'm3', 'ml', 'unite', 'kg', 'tonne'] as const;
export type LotUnit = (typeof LOT_UNITS)[number];

/** Quantité d'ouvrage : trois décimales au plus (DECIMAL(14,3)), zéro compris. */
const lotQuantity = z
  .number()
  .min(0)
  .max(99_999_999)
  .refine((value) => Math.abs(Math.round(value * 1000) - value * 1000) < 1e-6, {
    message: 'trop_de_decimales',
  });

export const lotCreateSchema = z.strictObject({
  projectId: id,
  name: shortText,
  /** Montant du lot HT. */
  amount: money.optional(),
  /** Ordre d'affichage. */
  position: z.number().int().min(0).max(999).optional(),
  /** Poids du lot dans l'avancement global du chantier. */
  weight: z.number().min(0).max(1000).optional(),
  /** Planning simple : dates prévues du lot (l'avancement réel vient des relevés). */
  plannedStart: isoDate.nullable().optional(),
  plannedEnd: isoDate.nullable().optional(),
  /**
   * Étape 7 : unité et quantité prévue du lot (« 450 m² d'enduit »). Avec les deux, le chef de
   * chantier relève la quantité faite et l'avancement en découle ; sans elles, il relève un %.
   */
  unit: z.enum(LOT_UNITS).nullable().optional(),
  plannedQuantity: lotQuantity.positive().nullable().optional(),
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
// Journal du jour (étape 5)
// ---------------------------------------------------------------------------

export const WEATHERS = ['ensoleille', 'nuageux', 'pluie'] as const;
export type Weather = (typeof WEATHERS)[number];

const longText = optionalText(2000);

/** Journal du chantier, tenu par le chef de chantier : un par chantier et par jour. */
export const dailyReportCreateSchema = z.strictObject({
  projectId: id,
  date: isoDate,
  weather: z.enum(WEATHERS).nullable().optional(),
  /** Effectif présent : proposé à partir du pointage, modifiable. */
  headcount: z.number().int().min(0).max(9999).nullable().optional(),
  workDone: longText,
  incidents: longText,
  observations: longText,
});
/** Un journal se complète au fil de la journée, mais ne change ni de chantier ni de jour. */
export const dailyReportPatchSchema = atLeastOneField(
  dailyReportCreateSchema.omit({ projectId: true, date: true }).partial(),
);

// ---------------------------------------------------------------------------
// Photo (étape 5)
// ---------------------------------------------------------------------------

export const PHOTO_UPLOAD_STATUSES = ['en_attente', 'envoyee', 'erreur'] as const;
export type PhotoUploadStatus = (typeof PHOTO_UPLOAD_STATUSES)[number];

/**
 * Fiche d'une photo. Le fichier lui-même part à part (PUT /photos/:id/file), une fois la fiche
 * arrivée au serveur : la fiche voyage avec la synchronisation, l'image quand le réseau le permet.
 * Les rattachements (journal, réserve) sont des références souples (hypothèse n° 22).
 */
export const photoCreateSchema = z.strictObject({
  projectId: id,
  lotId: id.nullable().optional(),
  dailyReportId: id.nullable().optional(),
  punchItemId: id.nullable().optional(),
  caption: optionalText(200),
  /** Heure de prise de vue (horloge du téléphone). */
  takenAt: z.iso.datetime(),
  width: z.number().int().min(1).max(20000).nullable().optional(),
  height: z.number().int().min(1).max(20000).nullable().optional(),
  /**
   * Étape 7 : photo choisie par le bureau pour la page de lecture du client. Seuls le patron et
   * le conducteur de travaux la posent (contrôlé par le serveur).
   */
  clientVisible: z.boolean().optional(),
});
export const photoPatchSchema = atLeastOneField(
  photoCreateSchema.pick({ caption: true, lotId: true, clientVisible: true }).partial(),
);

// ---------------------------------------------------------------------------
// Réserve (étape 5)
// ---------------------------------------------------------------------------

export const PUNCH_ITEM_STATUSES = ['ouverte', 'en_cours', 'levee'] as const;
export type PunchItemStatus = (typeof PUNCH_ITEM_STATUSES)[number];

export const punchItemCreateSchema = z.strictObject({
  projectId: id,
  lotId: id.nullable().optional(),
  description: z.string().trim().min(1).max(500),
  /** Où : « R+1, chambre 2 », « façade nord »… */
  location: optionalText(120),
  beforePhotoId: id.nullable().optional(),
  afterPhotoId: id.nullable().optional(),
  /** Qui doit la lever (souvent un sous-traitant sans compte). */
  assignee: optionalText(120),
  dueDate: isoDate.nullable().optional(),
  status: z.enum(PUNCH_ITEM_STATUSES).optional(),
});
export const punchItemPatchSchema = atLeastOneField(
  punchItemCreateSchema.omit({ projectId: true }).partial(),
);

// ---------------------------------------------------------------------------
// Relevé d'avancement d'un lot (étape 5, planning)
// ---------------------------------------------------------------------------

/**
 * Avancement CUMULÉ d'un lot à une date : un relevé par lot et par jour.
 * Étape 7 : `quantity` est la quantité faite cumulée (dans l'unité du lot). Quand le lot a une
 * quantité prévue, c'est elle qui fait foi et le pourcentage en est tiré (`entryPercent`).
 * Le bureau valide ensuite le relevé (route en ligne) ; seul un relevé validé va au client.
 */
export const progressEntryCreateSchema = z.strictObject({
  projectId: id,
  lotId: id,
  date: isoDate,
  percent: z.number().min(0).max(100),
  quantity: lotQuantity.nullable().optional(),
  note: optionalText(500),
});
export const progressEntryPatchSchema = atLeastOneField(
  progressEntryCreateSchema.pick({ percent: true, quantity: true, note: true }).partial(),
);

// ---------------------------------------------------------------------------
// Matériaux du chantier (étape 6) : quantités seulement, jamais de prix
// ---------------------------------------------------------------------------

export const MATERIAL_UNITS = [
  'sac',
  'tonne',
  'm3',
  'm2',
  'ml',
  'kg',
  'barre',
  'unite',
  'litre',
  'voyage',
] as const;
export type MaterialUnit = (typeof MATERIAL_UNITS)[number];

/** Quantité de matériau : trois décimales au plus (DECIMAL(14,3)). */
const quantity = z
  .number()
  .positive()
  .max(99_999_999)
  .refine((value) => Math.abs(Math.round(value * 1000) - value * 1000) < 1e-6, {
    message: 'trop_de_decimales',
  });

/**
 * Matériau du catalogue de l'entreprise (ciment, fer de 10, sable…). Le prix indicatif de la
 * table n'est pas synchronisé : l'application ne gère que des quantités.
 */
export const materialCreateSchema = z.strictObject({
  name: shortText,
  unit: z.enum(MATERIAL_UNITS),
  /** Seuil d'alerte : le stock d'un chantier à ce niveau ou en dessous est signalé. */
  alertThreshold: z.number().min(0).max(99_999_999).nullable().optional(),
});
export const materialPatchSchema = atLeastOneField(materialCreateSchema.partial());

/** Fournisseur : un nom et un numéro, pour savoir qui livre. Aucun compte ni paiement. */
export const supplierCreateSchema = z.strictObject({
  name: shortText,
  phone: optionalText(20),
});
export const supplierPatchSchema = atLeastOneField(supplierCreateSchema.partial());

export const MATERIAL_REQUEST_STATUSES = [
  'demandee',
  'validee',
  'refusee',
  'livree',
  'annulee',
] as const;
export type MaterialRequestStatus = (typeof MATERIAL_REQUEST_STATUSES)[number];

export const materialRequestItemSchema = z.strictObject({
  materialId: id,
  quantity,
});
export type MaterialRequestItem = z.infer<typeof materialRequestItemSchema>;

/**
 * Demande de matériaux du chef de chantier au bureau. Suivi : demandée → validée (ou refusée)
 * → livrée. Le chef de chantier peut l'annuler tant qu'elle n'est pas validée.
 */
export const materialRequestCreateSchema = z.strictObject({
  projectId: id,
  items: z
    .array(materialRequestItemSchema)
    .min(1)
    .max(30)
    .refine((items) => new Set(items.map((i) => i.materialId)).size === items.length, {
      message: 'materiau_en_double',
    }),
  /** Jour souhaité pour la livraison. */
  neededBy: isoDate.nullable().optional(),
  note: optionalText(500),
  status: z.enum(MATERIAL_REQUEST_STATUSES).optional(),
  /** Réponse du bureau (motif d'un refus, quantité revue…). */
  officeNote: optionalText(500),
});
export const materialRequestPatchSchema = atLeastOneField(
  materialRequestCreateSchema.omit({ projectId: true }).partial(),
);

export const STOCK_MOVEMENT_TYPES = ['entree', 'sortie', 'ajustement'] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

/**
 * Mouvement de stock d'un chantier :
 * - entree : livraison reçue (fournisseur, numéro et photo du bon, demande liée) ;
 * - sortie : matériau utilisé (lot concerné) ;
 * - ajustement : correction après comptage (quantité signée : + trouvé, - manquant).
 */
export const stockMovementCreateSchema = z
  .strictObject({
    projectId: id,
    materialId: id,
    type: z.enum(STOCK_MOVEMENT_TYPES),
    /** Positive pour une entrée ou une sortie ; signée (jamais nulle) pour un ajustement. */
    quantity: z.number().min(-99_999_999).max(99_999_999),
    supplierId: id.nullable().optional(),
    lotId: id.nullable().optional(),
    voucherNumber: optionalText(60),
    /** Photo du bon de livraison (référence souple vers photo.id). */
    voucherPhotoId: id.nullable().optional(),
    /** Demande à laquelle répond cette livraison. */
    materialRequestId: id.nullable().optional(),
    date: isoDate,
    note: optionalText(500),
  })
  .superRefine((value, ctx) => {
    const check = value.type === 'ajustement' ? Math.abs(value.quantity) : value.quantity;
    if (!quantity.safeParse(check).success) {
      ctx.addIssue({ code: 'custom', path: ['quantity'], message: 'quantite_invalide' });
    }
  });
/** Un mouvement se corrige (quantité, bon, lot, note) ; il ne change ni de chantier, ni de matériau, ni de type. */
export const stockMovementPatchSchema = atLeastOneField(
  z
    .strictObject({
      quantity: z.number().min(-99_999_999).max(99_999_999),
      supplierId: id.nullable(),
      lotId: id.nullable(),
      voucherNumber: optionalText(60),
      voucherPhotoId: id.nullable(),
      materialRequestId: id.nullable(),
      date: isoDate,
      note: optionalText(500),
    })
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

export type DailyReportRow = RowMeta & z.infer<typeof dailyReportCreateSchema>;
export type PhotoRow = RowMeta &
  z.infer<typeof photoCreateSchema> & {
    /** Arrivée du fichier au serveur (renseigné par le serveur). */
    uploadStatus?: PhotoUploadStatus;
  };
export type PunchItemRow = RowMeta &
  z.infer<typeof punchItemCreateSchema> & {
    /** Heure de levée, posée par le serveur quand la réserve passe à « levée ». */
    resolvedAt?: string | null;
  };
export type ProgressEntryRow = RowMeta &
  z.infer<typeof progressEntryCreateSchema> & {
    /** Vrai si le serveur a fusionné deux relevés différents du même jour : à vérifier. */
    needsReview?: boolean;
    /** Renseigné quand le bureau a validé le relevé (seuls les relevés validés vont au client). */
    validatedAt?: string | null;
  };
export type MaterialRow = RowMeta & z.infer<typeof materialCreateSchema>;
export type SupplierRow = RowMeta & z.infer<typeof supplierCreateSchema>;
export type MaterialRequestRow = RowMeta &
  z.infer<typeof materialRequestCreateSchema> & {
    /** Heure de la décision du bureau (validée ou refusée), posée par le serveur. */
    decidedAt?: string | null;
  };
export type StockMovementRow = RowMeta & z.infer<typeof stockMovementCreateSchema>;

export interface EntityRowMap {
  project: ProjectRow;
  lot: LotRow;
  projectMember: ProjectMemberRow;
  worker: WorkerRow;
  projectWorker: ProjectWorkerRow;
  attendance: AttendanceRow;
  dailyReport: DailyReportRow;
  photo: PhotoRow;
  punchItem: PunchItemRow;
  progressEntry: ProgressEntryRow;
  material: MaterialRow;
  supplier: SupplierRow;
  materialRequest: MaterialRequestRow;
  stockMovement: StockMovementRow;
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

/** Rôles qui tiennent le chantier au quotidien (le comptable lit, n'écrit pas). */
const FIELD_WRITERS: readonly Role[] = ['owner', 'manager', 'foreman'];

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
  // Étape 5 : le quotidien du chantier. Le chef de chantier les tient, sur ses chantiers.
  // Aucun montant dans ces entités.
  dailyReport: define(dailyReportCreateSchema, dailyReportPatchSchema, FIELD_WRITERS),
  photo: define(photoCreateSchema, photoPatchSchema, FIELD_WRITERS),
  punchItem: define(punchItemCreateSchema, punchItemPatchSchema, FIELD_WRITERS),
  progressEntry: define(progressEntryCreateSchema, progressEntryPatchSchema, FIELD_WRITERS),
  // Étape 6 : matériaux du chantier, en quantités seulement (aucun champ de prix synchronisé).
  // Catalogue de l'entreprise : le chef de chantier peut ajouter un matériau ou un fournisseur
  // qui manque ; seuls le patron et le conducteur de travaux modifient ou suppriment ceux des
  // autres (contrôlé par le serveur).
  material: define(materialCreateSchema, materialPatchSchema, FIELD_WRITERS),
  supplier: define(supplierCreateSchema, supplierPatchSchema, FIELD_WRITERS),
  // Le chef de chantier demande ; le bureau (patron, conducteur de travaux) valide ou refuse.
  // Les transitions permises à chaque rôle sont dans `materialRequestTransitionError`.
  materialRequest: define(materialRequestCreateSchema, materialRequestPatchSchema, FIELD_WRITERS),
  stockMovement: define(stockMovementCreateSchema, stockMovementPatchSchema, FIELD_WRITERS),
};
