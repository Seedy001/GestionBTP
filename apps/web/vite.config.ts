import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { cspPlugin } from './csp';

// En développement comme en prévisualisation, « /api » est relayé vers l'API locale :
// le navigateur ne parle qu'à une seule origine (pas de CORS, même comportement qu'en production
// derrière un proxy inverse).
const apiProxy = (target: string) => ({
  '/api': {
    target,
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api/, ''),
  },
});

export default defineConfig(({ mode }) => {
  // Le fichier .env est à la racine du dépôt.
  const env = loadEnv(mode, '../..', '');
  const apiTarget = `http://localhost:${env.API_PORT || 3000}`;

  return {
    envDir: '../..',
    plugins: [
      react(),
      tailwindcss(),
      cspPlugin(env.VITE_API_URL),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
        manifest: {
          name: 'ChantierFacile',
          short_name: 'Chantier',
          description: 'Gestion de chantier qui fonctionne sans connexion',
          lang: 'fr',
          dir: 'ltr',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'portrait',
          background_color: '#ffffff',
          theme_color: '#1c1917',
          categories: ['business', 'productivity'],
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            {
              src: 'icons/icon-maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // Toute l'interface est mise en cache à l'installation : l'application s'ouvre sans réseau.
          globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
          navigateFallback: '/index.html',
          // Les appels à l'API ne passent jamais par le cache du service worker :
          // les données vivent dans IndexedDB, gérées par le moteur de synchronisation.
          navigateFallbackDenylist: [/^\/api\//],
          cleanupOutdatedCaches: true,
        },
      }),
    ],
    server: { port: 5173, proxy: apiProxy(apiTarget) },
    preview: { port: 4173, proxy: apiProxy(apiTarget) },
    build: {
      target: 'es2022',
      sourcemap: false,
    },
  };
});
