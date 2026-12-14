import type {
  FetchRowsRequest,
  FetchRowsResponse,
  PullResponse,
  PushRequest,
  PushResponse,
} from '@chantier/shared';

/**
 * Accès réseau du moteur de synchronisation.
 * L'application web en fournit une implémentation `fetch` (avec renouvellement du jeton) ;
 * les tests en fournissent d'autres (API en mémoire, pannes simulées).
 */
export interface SyncTransport {
  push(request: PushRequest): Promise<PushResponse>;
  pull(cursor: number, limit: number): Promise<PullResponse>;
  /** Version serveur actuelle de lignes précises (annulation d'une modification refusée). */
  fetchRows(request: FetchRowsRequest): Promise<FetchRowsResponse>;
}

/**
 * - network : pas de réseau, coupure, délai dépassé → on réessaiera tout seul.
 * - auth    : session expirée ou révoquée → l'utilisateur doit se reconnecter.
 * - server  : le serveur a répondu par une erreur → on réessaiera plus tard.
 */
export type TransportErrorKind = 'network' | 'auth' | 'server';

export class TransportError extends Error {
  constructor(
    public readonly kind: TransportErrorKind,
    message?: string,
  ) {
    super(message ?? kind);
    this.name = 'TransportError';
  }
}

export function toTransportError(error: unknown): TransportError {
  if (error instanceof TransportError) return error;
  // `fetch` lève une TypeError quand le réseau est injoignable.
  return new TransportError('network', error instanceof Error ? error.message : String(error));
}
