import type { ClientErrorReport } from '@chantier/shared';

const API_URL = import.meta.env.VITE_API_URL ?? '/api';
/** Au plus quelques rapports par ouverture de l'application : une boucle d'erreurs ne doit pas vider le forfait. */
const MAX_REPORTS = 10;

/**
 * Chemin de l'écran sans identifiants ni paramètres : /ouvriers/0193… devient /ouvriers/…
 * (rien qui désigne une personne ne part dans le rapport).
 */
export function screenPath(pathname: string): string {
  return pathname
    .split('/')
    .map((part) => (/\d/.test(part) && part.length > 8 ? '…' : part))
    .join('/')
    .slice(0, 200);
}

export function buildReport(
  kind: ClientErrorReport['kind'],
  reason: unknown,
  pathname: string,
  appVersion: string,
): ClientErrorReport | null {
  const error = reason instanceof Error ? reason : null;
  const message = (error ? `${error.name}: ${error.message}` : String(reason)).trim().slice(0, 500);
  if (!message) return null;
  return {
    kind,
    message,
    stack: error?.stack?.slice(0, 4000),
    path: screenPath(pathname),
    appVersion: appVersion.slice(0, 32),
  };
}

/**
 * Envoie au serveur les erreurs inattendues du téléphone (suivi des erreurs).
 * Hors ligne, rien n'est envoyé ni gardé : ce sont des erreurs techniques, pas des saisies.
 */
export function installErrorReporting(appVersion: string): void {
  const seen = new Set<string>();
  let sent = 0;

  const send = (kind: ClientErrorReport['kind'], reason: unknown) => {
    if (sent >= MAX_REPORTS || !navigator.onLine) return;
    const report = buildReport(kind, reason, window.location.pathname, appVersion);
    if (!report || seen.has(report.message)) return;
    seen.add(report.message);
    sent += 1;
    void fetch(`${API_URL}/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report),
      keepalive: true,
    }).catch(() => {
      // Le suivi des erreurs ne doit jamais gêner l'application.
    });
  };

  window.addEventListener('error', (event) => send('error', event.error ?? event.message));
  window.addEventListener('unhandledrejection', (event) =>
    send('unhandledrejection', event.reason),
  );
}
