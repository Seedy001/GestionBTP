import { z } from 'zod';
import { LOT_UNITS } from './entities';

/**
 * Étape 7 : validation des relevés d'avancement et page de lecture du client.
 *
 * Le client (maître d'ouvrage) ne se connecte pas : le bureau lui envoie un lien de lecture
 * (hypothèse n° 14). La page montre l'avancement validé par lot, le planning et les photos
 * choisies par le bureau. Jamais de montant, jamais de nom d'ouvrier.
 */

// ---------------------------------------------------------------------------
// Validation des relevés (route en ligne, bureau)
// ---------------------------------------------------------------------------

export const progressIdsRequestSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(200),
});
export type ProgressIdsRequest = z.infer<typeof progressIdsRequestSchema>;

export const progressValidateResponseSchema = z.object({
  /** Relevés validés par cet appel (ceux déjà validés ne sont pas comptés). */
  validated: z.number().int().nonnegative(),
});
export type ProgressValidateResponse = z.infer<typeof progressValidateResponseSchema>;

export const progressConfirmResponseSchema = z.object({
  confirmed: z.number().int().nonnegative(),
});
export type ProgressConfirmResponse = z.infer<typeof progressConfirmResponseSchema>;

// ---------------------------------------------------------------------------
// Liens de lecture du client (bureau)
// ---------------------------------------------------------------------------

export const clientLinkCreateSchema = z.object({
  projectId: z.uuid(),
  /** Pour qui est le lien : « M. Diop, maître d'ouvrage ». */
  label: z.string().trim().min(1).max(120),
});
export type ClientLinkCreate = z.infer<typeof clientLinkCreateSchema>;

export const clientLinkSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  label: z.string(),
  createdAt: z.string(),
  /** Dernière ouverture de la page par le client (à l'heure près), ou `null`. */
  lastViewedAt: z.string().nullable(),
});
export type ClientLink = z.infer<typeof clientLinkSchema>;

/**
 * Réponse à la création : le jeton n'est donné qu'une fois (le serveur n'en garde que
 * l'empreinte). Pour le renvoyer plus tard, on crée un nouveau lien.
 */
export const clientLinkCreatedSchema = clientLinkSchema.extend({ token: z.string() });
export type ClientLinkCreated = z.infer<typeof clientLinkCreatedSchema>;

/** Jeton d'un lien : 256 bits en base64url (43 caractères). */
export const clientTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

// ---------------------------------------------------------------------------
// Page de lecture (publique, par lien)
// ---------------------------------------------------------------------------

/** État d'un lot vu par le client : pas de « en retard », les dates prévues sont affichées. */
export const CLIENT_LOT_STATES = ['upcoming', 'in_progress', 'done'] as const;
export type ClientLotState = (typeof CLIENT_LOT_STATES)[number];

export const clientViewSchema = z.object({
  company: z.object({ name: z.string(), phone: z.string().nullable() }),
  project: z.object({
    name: z.string(),
    clientName: z.string().nullable(),
    address: z.string().nullable(),
    plannedStart: z.string().nullable(),
    plannedEnd: z.string().nullable(),
  }),
  /** Avancement global (lots pondérés), d'après les relevés validés. */
  percent: z.number(),
  /** Date du dernier relevé validé, tous lots confondus. */
  lastValidatedDate: z.string().nullable(),
  lots: z.array(
    z.object({
      name: z.string(),
      unit: z.enum(LOT_UNITS).nullable(),
      plannedQuantity: z.number().nullable(),
      doneQuantity: z.number().nullable(),
      percent: z.number(),
      plannedStart: z.string().nullable(),
      plannedEnd: z.string().nullable(),
      state: z.enum(CLIENT_LOT_STATES),
      lastDate: z.string().nullable(),
    }),
  ),
  photos: z.array(
    z.object({
      id: z.uuid(),
      caption: z.string().nullable(),
      takenAt: z.string(),
      lotName: z.string().nullable(),
    }),
  ),
  generatedAt: z.string(),
});
export type ClientView = z.infer<typeof clientViewSchema>;

/** Photos montrées sur la page du client, au plus (les plus récentes). */
export const CLIENT_VIEW_MAX_PHOTOS = 24;

/** État d'un lot pour le client, d'après son avancement validé. */
export function clientLotState(percent: number): ClientLotState {
  if (percent >= 100) return 'done';
  return percent > 0 ? 'in_progress' : 'upcoming';
}
