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

interface StoredSession extends SessionState {
  accessToken: string | null;
  refreshToken: string | null;
}

/** Erreur renvoyée par l'API, avec son code stable (traduit par l'interface). */
export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(code);
    this.name = 'ApiRequestError';
  }
}

const EMPTY: StoredSession = {
  status: 'anonymous',
  user: null,
  company: null,
  accessToken: null,
  refreshToken: null,
};

function load(): StoredSession {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<StoredSession>) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

/**
 * Session de l'utilisateur et appels authentifiés à l'API.
 *
 * Hors ligne, la session locale suffit pour travailler : le jeton d'accès n'est vérifié que
 * par le serveur, au moment où le réseau revient.
 */
export class SessionStore {
  private stored: StoredSession = load();
  private state: SessionState = this.publicState();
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
    this.save({
      status: 'authenticated',
      user: auth.user,
      company: auth.company,
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
    });
  }

  /** Appel HTTP brut. Une panne réseau devient une TransportError('network'). */
  private async raw(path: string, init: RequestInit, token?: string | null): Promise<Response> {
    try {
      return await fetch(`${API_URL}${path}`, {
        ...init,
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

  private static async errorCode(response: Response): Promise<string> {
    try {
      const parsed = apiErrorSchema.safeParse(await response.json());
      if (parsed.success) return parsed.data.error.code;
    } catch {
      // Réponse non JSON (proxy, page d'erreur) : code générique.
    }
    return 'unknown';
  }

  /** Vérifie le mot de passe auprès du serveur. La session n'est adoptée qu'avec `commit`. */
  async login(phone: string, password: string, deviceId: string): Promise<AuthResponse> {
    const response = await this.raw('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone, password, deviceId }),
    });
    if (!response.ok) {
      throw new ApiRequestError(response.status, await SessionStore.errorCode(response));
    }
    return authResponseSchema.parse(await response.json());
  }

  commit(auth: AuthResponse): void {
    this.adopt(auth);
  }

  /** Ferme une session côté serveur sans toucher à l'état local (connexion abandonnée). */
  async discard(auth: AuthResponse): Promise<void> {
    await this.raw('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: auth.refreshToken }),
    }).catch(() => undefined);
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
  async requestPasswordCode(phone: string, channel: 'sms' | 'whatsapp'): Promise<void> {
    const response = await this.raw('/auth/password/forgot', {
      method: 'POST',
      body: JSON.stringify({ phone, channel }),
    });
    if (!response.ok) {
      throw new ApiRequestError(response.status, await SessionStore.errorCode(response));
    }
  }

  /** Mot de passe oublié : choisit un nouveau mot de passe avec le code reçu. */
  async resetPassword(phone: string, code: string, password: string): Promise<void> {
    const response = await this.raw('/auth/password/reset', {
      method: 'POST',
      body: JSON.stringify({ phone, code, password }),
    });
    if (!response.ok) {
      throw new ApiRequestError(response.status, await SessionStore.errorCode(response));
    }
  }

  /** Déconnexion volontaire. Les données locales et la file d'attente sont conservées. */
  async logout(): Promise<void> {
    const { refreshToken } = this.stored;
    this.save({ ...EMPTY });
    if (refreshToken) {
      // Au mieux : hors ligne, la session serveur expirera d'elle-même.
      await this.raw('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      }).catch(() => undefined);
    }
  }

  private expire(): void {
    this.save({ ...this.stored, status: 'expired', accessToken: null, refreshToken: null });
  }

  /**
   * Renouvelle le jeton d'accès. Un seul appel à la fois.
   * Renvoie `false` si la session est définitivement terminée ; lève TransportError('network')
   * si le réseau manque (la session reste alors valide : on réessaiera).
   */
  private refresh(deviceId: string): Promise<boolean> {
    this.refreshing ??= (async () => {
      const { refreshToken } = this.stored;
      if (!refreshToken) return false;
      const response = await this.raw('/auth/refresh', {
        method: 'POST',
        body: JSON.stringify({ refreshToken, deviceId }),
      });
      if (response.status === 401) {
        this.expire();
        return false;
      }
      if (!response.ok) throw new TransportError('server', `refresh ${response.status}`);
      this.adopt(authResponseSchema.parse(await response.json()));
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

    let response = await this.raw(path, init, this.stored.accessToken);
    if (response.status === 401) {
      if (!(await this.refresh(deviceId))) throw new TransportError('auth');
      response = await this.raw(path, init, this.stored.accessToken);
      if (response.status === 401) {
        this.expire();
        throw new TransportError('auth');
      }
    }
    return response;
  }
}
