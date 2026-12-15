import { z } from 'zod';
import { DEFAULT_PAYROLL_RULES, payrollRulesSchema } from './payroll';

/**
 * Paramètres d'une entreprise.
 *
 * ⚠️ Aucune règle légale ou fiscale n'est codée en dur : tout est paramétrable.
 * Les valeurs par défaut ci-dessous sont des hypothèses À VALIDER (voir docs/ASSUMPTIONS.md).
 */
export const companySettingsSchema = z.object({
  currency: z.literal('XOF'),
  /** Taux de TVA, en %. */
  vatRate: z.number().min(0).max(100),
  /** Retenue de garantie sur les situations de travaux, en %. */
  retentionRate: z.number().min(0).max(100),
  /** Avance de démarrage, en % du marché. */
  advanceRate: z.number().min(0).max(100),
  /** Nombre d'heures d'une journée de travail (sert à déduire le taux horaire du taux journalier). */
  hoursPerDay: z.number().min(1).max(24),
  /** Durée d'une période de paie, en jours (7 = hebdomadaire, 14 ou 15 = quinzaine). */
  payPeriodDays: z.number().int().min(1).max(31),
  /** Écart (en points de %) entre budget consommé et avancement qui déclenche une alerte. */
  budgetAlertThreshold: z.number().min(0).max(100),
  /** Grille de paie : seuil de la semaine, tranches d'heures sup, nuit, dimanche, férié, retard, SMIG. */
  payroll: payrollRulesSchema,
});

export type CompanySettings = z.infer<typeof companySettingsSchema>;

export const DEFAULT_COMPANY_SETTINGS: CompanySettings = {
  currency: 'XOF',
  vatRate: 18,
  retentionRate: 5,
  advanceRate: 0,
  hoursPerDay: 8,
  payPeriodDays: 7,
  budgetAlertThreshold: 10,
  payroll: DEFAULT_PAYROLL_RULES,
};
