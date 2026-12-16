import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { registerSW } from 'virtual:pwa-register';
import pkg from '../package.json';
import { App } from './app/App';
import './i18n';
import './index.css';
import { installErrorReporting } from './lib/errorReporting';
import { listenForInstall } from './lib/install';
import { applyTextScale } from './lib/textScale';

// Erreurs inattendues envoyées au serveur pour le suivi (jamais de donnée saisie).
installErrorReporting(pkg.version);

applyTextScale();

// Service worker : met toute l'interface en cache pour l'ouverture hors ligne,
// et se met à jour tout seul quand une nouvelle version est déployée.
registerSW({ immediate: true });

// Demande au navigateur de ne pas effacer les données locales s'il manque de place
// (elles peuvent contenir des saisies pas encore envoyées).
void navigator.storage?.persist?.();

// Garde la proposition d'installation du navigateur pour l'écran « Plus ».
listenForInstall();

const queryClient = new QueryClient({
  defaultOptions: {
    // Les données métier viennent de la base locale (Dexie) ; TanStack Query ne sert qu'aux
    // appels « en ligne uniquement » (connexion, administration).
    queries: { retry: 1, refetchOnWindowFocus: false },
    mutations: { retry: false },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
