import type { ClientErrorReport } from '@chantier/shared';
import * as Sentry from '@sentry/node';

/**
 * Suivi des erreurs : les erreurs inattendues du serveur et celles remontées par les
 * téléphones partent vers un service compatible Sentry (Sentry, ou GlitchTip hébergé chez soi)
 * quand SENTRY_DSN est réglé. Sans lui, elles restent seulement dans les journaux.
 *
 * Données personnelles : rien de ce qui est saisi ne part. Pas d'en-têtes, pas de corps de
 * requête, pas d'adresse IP, pas de nom ; seulement le message, la pile d'appels, la route,
 * le rôle et l'identifiant technique de l'entreprise.
 */
export interface ErrorContext {
  route?: string;
  method?: string;
  role?: string;
  companyId?: string;
}

export interface ErrorReporter {
  serverError(error: unknown, context: ErrorContext): void;
  clientError(report: ClientErrorReport): void;
  flush(): Promise<void>;
}

export const noopErrorReporter: ErrorReporter = {
  serverError: () => {},
  clientError: () => {},
  flush: async () => {},
};

export function createSentryReporter(options: {
  dsn: string;
  environment: string;
  release: string;
}): ErrorReporter {
  Sentry.initWithoutDefaultIntegrations({
    dsn: options.dsn,
    environment: options.environment,
    release: options.release,
    // Seulement les erreurs, pas de mesure de performance.
    tracesSampleRate: 0,
    beforeSend(event) {
      delete event.request;
      delete event.user;
      delete event.server_name;
      return event;
    },
  });

  return {
    serverError(error, context) {
      Sentry.withScope((scope) => {
        scope.setTag('source', 'serveur');
        if (context.route) scope.setTag('route', `${context.method ?? ''} ${context.route}`.trim());
        if (context.role) scope.setTag('role', context.role);
        if (context.companyId) scope.setTag('entreprise', context.companyId);
        Sentry.captureException(error);
      });
    },
    clientError(report) {
      Sentry.withScope((scope) => {
        scope.setTag('source', 'telephone');
        scope.setTag('ecran', report.path);
        scope.setTag('version_appli', report.appVersion);
        scope.setExtra('pile', report.stack);
        scope.setFingerprint(['telephone', report.message]);
        Sentry.captureMessage(report.message, 'error');
      });
    },
    async flush() {
      await Sentry.flush(2000);
    },
  };
}
