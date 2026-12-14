import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import fr from './locales/fr.json';

/**
 * Internationalisation.
 * Aucune chaîne d'interface n'est écrite en dur dans les composants : tout passe par `t()`.
 * Ajouter le wolof = ajouter `locales/wo.json` et l'inscrire dans `resources` ci-dessous.
 */
export const SUPPORTED_LANGUAGES = ['fr'] as const;

void i18n.use(initReactI18next).init({
  resources: { fr: { translation: fr } },
  lng: 'fr',
  fallbackLng: 'fr',
  interpolation: { escapeValue: false }, // React échappe déjà
  returnNull: false,
});

export default i18n;
