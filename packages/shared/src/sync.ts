import { z } from 'zod';
import { deviceIdSchema } from './auth';
import { syncEntitySchema } from './entities';

/**
 * Protocole de synchronisation (voir docs/ARCHITECTURE.md).
 *
 * 1. PUSH : le téléphone envoie ses mutations dans l'ordre où elles ont été faites.
 *    Chaque mutation porte un `mutationId` unique : la rejouer ne crée jamais de doublon.
 * 2. PULL : le téléphone récupère tout ce qui a changé depuis son dernier curseur `server_seq`.
 */

export const MUTATION_OPS = ['create', 'update', 'delete'] as const;
export type MutationOp = (typeof MUTATION_OPS)[number];

export const mutationSchema = z.object({
  /** Identifiant unique de la mutation (UUID v7 généré sur le téléphone) : clé d'idempotence. */
  mutationId: z.uuid(),
  entity: syncEntitySchema,
  op: z.enum(MUTATION_OPS),
  entityId: z.uuid(),
  /** Création : la ligne complète. Modification : uniquement les champs modifiés. Suppression : {}. */
  payload: z.record(z.string(), z.unknown()),
  /** `server_seq` de la version que l'utilisateur avait sous les yeux (null si jamais synchronisée). */
  baseSeq: z.number().int().nonnegative().nullable(),
  /** Heure du téléphone au moment de la saisie (information, jamais utilisée pour arbitrer). */
  clientTimestamp: z.iso.datetime(),
});
export type Mutation = z.infer<typeof mutationSchema>;

/** Taille maximale d'un lot de mutations : petit pour passer sur une 3G instable. */
export const MAX_PUSH_BATCH = 50;

export const pushRequestSchema = z.object({
  deviceId: deviceIdSchema,
  mutations: z.array(mutationSchema).min(1).max(MAX_PUSH_BATCH),
});
export type PushRequest = z.infer<typeof pushRequestSchema>;

/**
 * Codes de refus DÉFINITIF d'une mutation (la renvoyer ne changera rien).
 * Les erreurs passagères (réseau, serveur indisponible) ne produisent pas de résultat :
 * la mutation reste simplement dans la file et sera renvoyée.
 */
export const REJECTION_CODES = [
  'validation', // données invalides
  'forbidden', // rôle non autorisé
  'not_found', // la ligne visée n'existe pas (ou plus)
  'locked', // élément clôturé / validé
  'invalid_reference', // référence vers une ligne inconnue (chantier, ouvrier…)
  'conflict', // contrainte d'unicité non fusionnable
] as const;
export type RejectionCode = (typeof REJECTION_CODES)[number];

export const mutationResultSchema = z.object({
  mutationId: z.uuid(),
  /**
   * applied  : appliquée telle quelle.
   * merged   : fusionnée avec une saisie existante (doublon logique) — voir `canonicalId`.
   * rejected : refusée définitivement — voir `error`.
   */
  status: z.enum(['applied', 'merged', 'rejected']),
  /** Identifiant de la ligne conservée par le serveur quand il diffère de celui du téléphone. */
  canonicalId: z.uuid().optional(),
  serverSeq: z.number().int().optional(),
  /** Vrai si la fusion a écrasé une valeur différente : l'utilisateur doit être prévenu. */
  needsReview: z.boolean().optional(),
  error: z
    .object({
      code: z.enum(REJECTION_CODES),
      message: z.string().optional(),
    })
    .optional(),
});
export type MutationResult = z.infer<typeof mutationResultSchema>;

export const pushResponseSchema = z.object({
  /**
   * Résultats dans l'ordre des mutations reçues. Peut être plus court que la requête si le
   * serveur s'est arrêté sur une erreur passagère : les mutations sans résultat sont à renvoyer.
   */
  results: z.array(mutationResultSchema),
});
export type PushResponse = z.infer<typeof pushResponseSchema>;

export const MAX_PULL_LIMIT = 500;
export const DEFAULT_PULL_LIMIT = 200;

export const pullQuerySchema = z.object({
  cursor: z.coerce.number().int().nonnegative().default(0),
  limit: z.coerce.number().int().min(1).max(MAX_PULL_LIMIT).default(DEFAULT_PULL_LIMIT),
});

export const changeSchema = z.object({
  entity: syncEntitySchema,
  id: z.uuid(),
  serverSeq: z.number().int(),
  deleted: z.boolean(),
  /** Ligne complète dans son état actuel (y compris pour une suppression logique). */
  data: z.record(z.string(), z.unknown()),
});
export type Change = z.infer<typeof changeSchema>;

export const pullResponseSchema = z.object({
  changes: z.array(changeSchema),
  /** Curseur à renvoyer au prochain appel. */
  nextCursor: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  /**
   * Empreinte du périmètre visible par le compte (chantiers affectés, ouvriers de ces
   * chantiers). Quand elle change, le téléphone repart de zéro : des lignes anciennes peuvent
   * entrer dans son périmètre sans avoir changé, donc sans passer par le curseur.
   */
  scope: z.string().optional(),
});
export type PullResponse = z.infer<typeof pullResponseSchema>;

/** Relecture de lignes précises (annulation d'une modification refusée). */
export const MAX_FETCH_IDS = 100;

export const fetchRowsRequestSchema = z.object({
  entity: syncEntitySchema,
  ids: z.array(z.uuid()).min(1).max(MAX_FETCH_IDS),
});
export type FetchRowsRequest = z.infer<typeof fetchRowsRequestSchema>;

export const fetchRowsResponseSchema = z.object({
  /** Version serveur actuelle des lignes trouvées. Une ligne absente n'existe pas (ou plus). */
  changes: z.array(changeSchema),
});
export type FetchRowsResponse = z.infer<typeof fetchRowsResponseSchema>;
