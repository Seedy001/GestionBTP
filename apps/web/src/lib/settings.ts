import {
  type CompanySettings,
  DEFAULT_COMPANY_SETTINGS,
  DEFAULT_PAYROLL_RULES,
} from '@chantier/shared';
import { useSession } from '../sync/hooks';

/**
 * Paramètres de l'entreprise de la session, complétés par les valeurs par défaut
 * (une session ouverte avant une mise à jour peut ne pas contenir les nouveaux réglages).
 */
export function useCompanySettings(): CompanySettings {
  const { company } = useSession();
  const settings: Partial<CompanySettings> = company?.settings ?? {};
  return {
    ...DEFAULT_COMPANY_SETTINGS,
    ...settings,
    payroll: { ...DEFAULT_PAYROLL_RULES, ...(settings.payroll ?? {}) },
  };
}
