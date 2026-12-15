import { DEFAULT_PAYROLL_RULES, payrollRulesSchema, type PayrollRules } from '@chantier/shared';

/**
 * Lit la grille de paie enregistrée pour une entreprise.
 * Colonne vide ou illisible : on retombe sur les valeurs par défaut (docs/ASSUMPTIONS.md).
 * Une grille partielle est complétée par les valeurs par défaut.
 */
export function readPayrollRules(value: unknown): PayrollRules {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const merged = { ...DEFAULT_PAYROLL_RULES, ...(value as Record<string, unknown>) };
    const parsed = payrollRulesSchema.safeParse(merged);
    if (parsed.success) return parsed.data;
  }
  return DEFAULT_PAYROLL_RULES;
}
