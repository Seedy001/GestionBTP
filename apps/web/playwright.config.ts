import { defineConfig, devices } from '@playwright/test';

/**
 * Scénarios de bout en bout : la PWA construite (service worker actif) + l'API + PostgreSQL.
 * Prérequis : base migrée (pnpm db:migrate). Les données de démo sont rechargées avant les tests.
 * PW_CHANNEL=chrome utilise le Chrome installé au lieu du Chromium téléchargé par Playwright.
 */
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    locale: 'fr-FR',
    timezoneId: 'Africa/Dakar',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      // Téléphone Android d'entrée de gamme.
      name: 'android',
      use: { ...devices['Pixel 5'], channel: process.env.PW_CHANNEL },
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @chantier/api exec tsx src/server.ts',
      url: 'http://localhost:3000/health',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: 'pnpm build && pnpm preview --strictPort',
      url: 'http://localhost:4173',
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
  ],
});
