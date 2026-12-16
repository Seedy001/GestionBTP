import { z } from 'zod';
import type { RejectionCode } from './sync';

/**
 * Erreur survenue sur un téléphone, envoyée au serveur pour le suivi des erreurs.
 * Jamais de donnée saisie : seulement le message technique, la pile d'appels et l'écran.
 */
export const clientErrorReportSchema = z.object({
  kind: z.enum(['error', 'unhandledrejection']),
  message: z.string().trim().min(1).max(500),
  stack: z.string().max(4000).optional(),
  /** Chemin de l'écran, sans paramètres (ex. /ouvriers/…). */
  path: z.string().max(200),
  appVersion: z.string().max(32),
});
export type ClientErrorReport = z.infer<typeof clientErrorReportSchema>;

/** Tableau des saisies refusées par le serveur, pour le patron et le conducteur de travaux. */
export const REJECTION_REPORT_MAX_DAYS = 90;

export const rejectionReportQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(REJECTION_REPORT_MAX_DAYS).default(7),
});

export interface RejectionCount {
  code: RejectionCode;
  count: number;
}

export interface RejectionItem {
  mutationId: string;
  receivedAt: string;
  entity: string;
  op: 'create' | 'update' | 'delete';
  code: RejectionCode;
  message: string | null;
  userName: string;
  deviceId: string;
}

export interface RejectionReport {
  days: number;
  /** Nombre de saisies reçues sur la période, refusées ou non. */
  received: number;
  rejected: number;
  byCode: RejectionCount[];
  /** Les 50 refus les plus récents. */
  latest: RejectionItem[];
}
