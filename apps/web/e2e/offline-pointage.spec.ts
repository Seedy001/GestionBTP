import { type APIRequestContext, type Page, expect, test } from '@playwright/test';
import { todayInDakar } from '@chantier/shared';

/**
 * Scénario de référence du produit :
 * « le chef de chantier pointe sans réseau, ferme l'application, retrouve le réseau,
 *   tout est synchronisé sans doublon ».
 */

const FOREMAN = { username: 'amadou.sy', password: 'chantier2026' };
const MANAGER = { username: 'babacar.gueye', password: 'chantier2026' };
const SITE_WORKERS = 8; // ouvriers du chantier « Immeuble R+2 – Mermoz » dans les données de démo

async function login(page: Page) {
  await page.goto('/');
  await page.getByLabel("Nom d'utilisateur").fill(FOREMAN.username);
  await page.getByLabel('Mot de passe', { exact: true }).fill(FOREMAN.password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  // La note sur les données personnelles s'affiche tant que ce compte ne l'a pas lue (une seule
  // fois pour toute la série de scénarios : les suivants arrivent directement sur l'application).
  const notice = page.getByRole('button', { name: "J'ai lu" });
  await expect(notice.or(page.getByTestId('sync-indicator'))).toBeVisible();
  if (await notice.isVisible()) await notice.click();
  await expect(page.getByTestId('sync-indicator')).toHaveText('Tout est synchronisé');
  // Le service worker doit avoir mis l'interface en cache avant de couper le réseau.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
}

/** Pointages du jour vus par le serveur (lus avec le compte du conducteur de travaux). */
async function serverAttendances(request: APIRequestContext) {
  const session = await request.post('http://localhost:3000/auth/login', {
    data: { ...MANAGER, deviceId: 'e2e-verification' },
  });
  const { accessToken } = await session.json();
  const today = todayInDakar();
  const rows: { workerId: string; status: string }[] = [];
  let cursor = 0;
  for (;;) {
    const res = await request.get(`http://localhost:3000/sync/pull?cursor=${cursor}&limit=500`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const page = await res.json();
    for (const change of page.changes) {
      if (change.entity === 'attendance' && change.data.date === today && !change.deleted) {
        rows.push(change.data);
      }
    }
    cursor = page.nextCursor;
    if (!page.hasMore) return rows;
  }
}

test('pointage hors ligne, application fermée, retour du réseau : synchronisé sans doublon', async ({
  page,
  context,
  request,
}) => {
  await login(page);

  // Sur le chantier : plus de réseau.
  await context.setOffline(true);
  await page.getByRole('link', { name: /Pointer/ }).click();
  await expect(page.getByTestId('attendance-row')).toHaveCount(SITE_WORKERS);

  await page.getByRole('button', { name: 'Tous présents' }).click();
  await expect(page.locator('[data-testid="attendance-row"][data-status="present"]')).toHaveCount(
    SITE_WORKERS,
  );
  // Correction d'une exception : un ouvrier est absent.
  await page.getByTestId('attendance-row').first().click();
  await expect(page.getByTestId('attendance-summary')).toContainText('7 présents · 1 absents');
  await expect(page.getByTestId('sync-indicator')).toHaveText(
    `Hors ligne · ${SITE_WORKERS} éléments en attente`,
  );
  expect(await serverAttendances(request)).toHaveLength(0);

  // L'application est fermée, puis rouverte — toujours sans réseau.
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto('/pointage');
  await expect(reopened.getByTestId('attendance-row')).toHaveCount(SITE_WORKERS);
  await expect(reopened.getByTestId('attendance-summary')).toContainText('7 présents · 1 absents');
  await expect(reopened.getByTestId('sync-indicator')).toContainText('éléments en attente');

  // Le réseau revient : la synchronisation part toute seule.
  await context.setOffline(false);
  await expect(reopened.getByTestId('sync-indicator')).toHaveText('Tout est synchronisé', {
    timeout: 30_000,
  });

  const rows = await serverAttendances(request);
  expect(rows).toHaveLength(SITE_WORKERS);
  expect(new Set(rows.map((r) => r.workerId)).size).toBe(SITE_WORKERS);
  expect(rows.filter((r) => r.status === 'absent')).toHaveLength(1);
});

test('coupure en plein envoi : la réponse perdue ne crée aucun doublon', async ({
  page,
  context,
  request,
}) => {
  await login(page);
  const before = (await serverAttendances(request)).length;

  // Le premier envoi atteint le serveur, mais sa réponse n'arrive jamais au téléphone.
  let dropped = false;
  await context.route('**/api/sync/push', async (route) => {
    if (dropped) return route.continue();
    dropped = true;
    await route.fetch();
    await route.abort('connectionreset');
  });

  await page.getByRole('link', { name: /Pointer/ }).click();
  const row = page.getByTestId('attendance-row').nth(1);
  const wasPointed = (await row.getAttribute('data-status')) !== 'none';
  await row.click();

  // Juste après l'appui, l'indicateur peut encore afficher l'état d'avant (« Tout est
  // synchronisé ») : on attend d'abord que l'envoi coupé ait bien eu lieu.
  await expect.poll(() => dropped, { timeout: 15_000 }).toBe(true);
  await expect(page.getByTestId('sync-indicator')).toHaveText('Tout est synchronisé', {
    timeout: 45_000,
  });
  const after = await serverAttendances(request);
  expect(after).toHaveLength(wasPointed ? before : before + 1);
  expect(new Set(after.map((r) => r.workerId)).size).toBe(after.length);
});

test('le chef de chantier ne voit aucun montant', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'Chantiers' }).click();
  await expect(page.getByRole('heading', { name: 'Immeuble R+2 – Mermoz' })).toBeVisible();
  await expect(page.getByText('FCFA')).toHaveCount(0);
  await page.getByRole('link', { name: 'Finances' }).click();
  await expect(page.getByRole('heading', { name: 'Réservé au bureau' })).toBeVisible();
});
