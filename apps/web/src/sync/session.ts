import {
  type AuthResponse,
  type SessionCompany,
  type SessionUser,
  apiErrorSchema,
  authResponseSchema,
} from '@chantier/shared';
import { TransportError } from '@chantier/sync-client';

const API_URL: string = import.meta.env.VITE_API_URL ?? '/api';
const STORAGE_KEY = 'cf.session';

export interface SessionState {
  /**
   * anonymous     : jamais connecté sur ce téléphone (ou déconnexion volontaire).
   * authenticated : session ouverte.
   * expired       : session expirée ou fermée à distance → retour à l'écran de connexion.
   *                 Les données locales ne sont PAS effacées.
   */
  status: 'anonymous' | 'authenticated' | 'expired';
  user: SessionUser | null;
  company: SessionCompany | null;
}

/**
 * Seul l'état de la session est gardé dans le téléphone. Le jeton de rafraîchissement vit dans
 * un cookie httpOnly que le JavaScript ne peut pas lire ; le jeton d'accès (15 minutes) reste en
 * mémoire et se renouvelle au besoin. Une faille XSS ne peut donc pas emporter la session.
 */
type StoredSession = SessionState;

/** Erreur renvoyée par l'API, avec son code stable (traduit par l'interface). */
export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    /** Détail technique éventuel (par exemple `retry_in_minutes:12`). */
    public readonly detail?: string,
  ) {
    super(code);
    this.name = 'ApiRequestError';
  }
}

const EMPTY: StoredSession = {
  status: 'anonymous',
  user: null,
  company: null,
};

interface Loaded {
  stored: StoredSession;
  /** Jeton gardé en clair par une version précédente : envoyé une fois, puis oublié. */
  legacyRefreshToken: string | null;
}

function load(): Loaded {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { stored: EMPTY, legacyRefreshToken: null };
    const parsed = JSON.parse(raw) as Partial<StoredSession> & {
      accessToken?: unknown;
      refreshToken?: unknown;
    };
    const { status, user, company, refreshToken } = { ...EMPTY, ...parsed };
    return {
      stored: { status, user, company },
      legacyRefreshToken: typeof refreshToken === 'string' ? refreshToken : null,
    };
  } catch {
    return { stored: EMPTY, legacyRefreshToken: null };
  }
}

/**
 * Session de l'utilisateur et appels authentifiés à l'API.
 *
 * Hors ligne, la session locale suffit pour travailler : le jeton d'accès n'est vérifié que
 * par le serveur, au moment où le réseau revient.
 */
export class SessionStore {
  private readonly loaded = load();
  private stored: StoredSession = this.loaded.stored;
  private state: SessionState = this.publicState();
  /** Jeton d'accès : en mémoire seulement. */
  private accessToken: string | null = null;
  private legacyRefreshToken: string | null = this.loaded.legacyRefreshToken;
  private readonly listeners = new Set<() => void>();
  private refreshing: Promise<boolean> | null = null;

  getState = (): SessionState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publicState(): SessionState {
    const { status, user, company } = this.stored;
    return { status, user, company };
  }

  private save(next: StoredSession): void {
    this.stored = next;
    this.state = this.publicState();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Stockage indisponible (navigation privée stricte) : la session vit le temps de l'onglet.
    }
    for (const listener of this.listeners) listener();
  }

  private adopt(auth: AuthResponse): void {
    this.accessToken = auth.accessToken;
    this.save({ status: 'authenticated', user: auth.user, company: auth.company });
  }

  /** Appel HTTP brut. Une panne réseau devient une TransportError('network'). */
  private async raw(path: string, init: RequestInit, token?: string | null): Promise<Response> {
    try {
      return await fetch(`${API_URL}${path}`, {
        ...init,
        // Le cookie de session accompagne la requête (même origine, ou API sur le même site en dév.).
        credentials: 'include',
        headers: {
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...init.headers,
        },
      });
    } catch (error) {
      throw new TransportError('network', error instanceof Error ? error.message : undefined);
    }
  }

  private static async apiError(response: Response): Promise<ApiRequestError> {
    try {
      const parsed = apiErrorSchema.safeParse(await response.json());
      if (parsed.success) {
        const { code, message } = parsed.data.error;
        return new ApiRequestError(response.status, code, message);
      }
    } catch {
      // Réponse non JSON (proxy, page d'erreur) : code générique.
    }
    return new ApiRequestError(response.status, 'unknown');
  }

  /**
   * Vérifie le nom d'utilisateur et le mot de passe auprès du serveur. La session n'est adoptée
   * qu'avec `commit`. Si `passwordChangeRequired` est vrai, le jeton reçu ne sert qu'à choisir un
   * nouveau mot de passe (`changePassword`) avant `commit`.
   */
  async login(username: string, password: string, deviceId: string): Promise<AuthResponse> {
    const response = await this.raw('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password, deviceId }),
    });
    if (!response.ok) {
      throw await SessionStore.apiError(response);
    }
    return authResponseSchema.parse(await response.json());
  }

  /**
   * Change le mot de passe avec le jeton d'une connexion pas encore adoptée (mot de passe
   * qui ne suit plus la règle). Le serveur lève alors la restriction de cette session.
   */
  async changePassword(
    auth: AuthResponse,
    currentPassword: string,
    password: string,
  ): Promise<void> {
    const response = await this.raw(
      '/auth/password/change',
      { method: 'POST', body: JSON.stringify({ currentPassword, password }) },
      auth.accessToken,
    );
    if (!response.ok) {
      throw await SessionStore.apiError(response);
    }
  }

  commit(auth: AuthResponse): void {
    this.adopt({ ...auth, passwordChangeRequired: false });
  }

  /** Ferme une session côté serveur sans toucher à l'état local (connexion abandonnée). */
  async discard(_auth: AuthResponse): Promise<void> {
    await this.raw('/auth/logout', { method: 'POST' }).catch(() => undefined);
  }

  /** Met à jour l'entreprise de la session (après un changement de ses paramètres). */
  updateCompany(company: SessionCompany): void {
    if (this.stored.status !== 'authenticated') return;
    this.save({ ...this.stored, company });
  }

  /** Met à jour l'utilisateur de la session (par exemple après la lecture de la note sur les données). */
  updateUser(user: SessionUser): void {
    if (this.stored.status !== 'authenticated') return;
    this.save({ ...this.stored, user });
  }

  /** Mot de passe oublié : demande un code à usage unique par SMS ou WhatsApp. */
  async requestPasswordCode(username: string, channel: 'sms' | 'whatsapp'): Promise<void> {
    const response = await this.raw('/auth/password/forgot', {
      method: 'POST',
      body: JSON.stringify({ username, channel }),
    });
    if (!response.ok) {
      throw await SessionStore.apiError(response);
    }
  }

  /** Mot de passe oublié : choisit un nouveau mot de passe avec le code reçu. */
  async resetPassword(username: string, code: string, password: string): Promise<void> {
    const response = await this.raw('/auth/password/reset', {
      method: 'POST',
      body: JSON.stringify({ username, code, password }),
    });
    if (!response.ok) {
      throw await SessionStore.apiError(response);
    }
  }

  /** Déconnexion volontaire. Les données locales et la file d'attente sont conservées. */
  async logout(): Promise<void> {
    const legacy = this.legacyRefreshToken;
    this.accessToken = null;
    this.legacyRefreshToken = null;
    this.save({ ...EMPTY });
    // Au mieux : hors ligne, la session serveur expirera d'elle-même.
    await this.raw('/auth/logout', {
      method: 'POST',
      ...(legacy ? { body: JSON.stringify({ refreshToken: legacy }) } : {}),
    }).catch(() => undefined);
  }

  private expire(): void {
    this.accessToken = null;
    this.legacyRefreshToken = null;
    this.save({ ...this.stored, status: 'expired' });
  }

  /**
   * Renouvelle le jeton d'accès. Un seul appel à la fois.
   * Renvoie `false` si la session est définitivement terminée ; lève TransportError('network')
   * si le réseau manque (la session reste alors valide : on réessaiera).
   */
  private refresh(deviceId: string): Promise<boolean> {
    this.refreshing ??= (async () => {
      const legacy = this.legacyRefreshToken;
      const response = await this.raw('/auth/refresh', {
        method: 'POST',
        body: JSON.stringify({ deviceId, ...(legacy ? { refreshToken: legacy } : {}) }),
      });
      if (response.status === 401) {
        this.expire();
        return false;
      }
      if (!response.ok) throw new TransportError('server', `refresh ${response.status}`);
      // Le serveur a reposé le cookie : l'ancien jeton gardé en clair n'est plus utile.
      this.legacyRefreshToken = null;
      const auth = authResponseSchema.parse(await response.json());
      if (auth.passwordChangeRequired) {
        // Session réservée au changement de mot de passe : on repasse par l'écran de connexion,
        // qui le demande. Les saisies locales restent en attente.
        this.expire();
        return false;
      }
      this.adopt(auth);
      return true;
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  /**
   * Appel authentifié. Sur un 401, tente un renouvellement du jeton puis rejoue la requête.
   * Lève TransportError : 'network' (pas de réseau), 'auth' (reconnexion nécessaire).
   */
  async fetch(path: string, init: RequestInit, deviceId: string): Promise<Response> {
    if (this.stored.status !== 'authenticated') throw new TransportError('auth');

    // Après un redémarrage, le jeton d'accès n'est plus en mémoire : on le redemande d'abord.
    if (!this.accessToken && !(await this.refresh(deviceId))) throw new TransportError('auth');

    let response = await this.raw(path, init, this.accessToken);
    if (response.status === 401) {
      if (!(await this.refresh(deviceId))) throw new TransportError('auth');
      response = await this.raw(path, init, this.accessToken);
      if (response.status === 401) {
        this.expire();
        throw new TransportError('auth');
      }
    }
    return response;
  }
}
