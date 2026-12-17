import type { Role } from '@chantier/shared';
import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { AppError, forbidden, unauthorized } from '../lib/errors';
import { verifyAccessToken } from '../lib/tokens';

export interface AuthContext {
  userId: string;
  companyId: string;
  role: Role;
  /** Session (appareil) de la requête. */
  sessionId: string;
}

declare module 'fastify' {
  interface FastifyContextConfig {
    /**
     * Route ouverte à une session limitée au changement de mot de passe (mot de passe saisi
     * hors de la règle) : changement lui-même, profil et déconnexion.
     */
    allowPasswordChange?: boolean;
  }
  interface FastifyRequest {
    auth: AuthContext | null;
  }
  interface FastifyInstance {
    /** Exige un jeton d'accès valide et un compte actif. */
    authenticate: preHandlerAsyncHookHandler;
  }
}

/** Contexte d'authentification d'une requête passée par `authenticate`. */
export function getAuth(request: FastifyRequest): AuthContext {
  if (!request.auth) throw unauthorized();
  return request.auth;
}

/**
 * Contrôle d'accès par rôle, appliqué CÔTÉ SERVEUR.
 * L'interface masque les actions interdites, mais c'est ici que la règle fait foi.
 */
export function requireRole(...roles: Role[]): preHandlerAsyncHookHandler {
  return async (request) => {
    const auth = getAuth(request);
    if (!roles.includes(auth.role)) throw forbidden();
  };
}

export async function authPlugin(app: FastifyInstance): Promise<void> {
  app.decorateRequest('auth', null);

  const authenticate: preHandlerAsyncHookHandler = async (request) => {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw unauthorized();

    const claims = await verifyAccessToken(header.slice(7), app.env.JWT_SECRET);
    if (!claims) throw unauthorized('token_expired');

    // On relit la session et le compte à chaque requête (une seule requête SQL) : une déconnexion
    // à distance, une désactivation ou un changement de rôle prennent effet tout de suite,
    // sans attendre l'expiration du jeton.
    const session = await app.prisma.refreshToken.findFirst({
      where: { id: claims.sessionId, userId: claims.userId, revokedAt: null },
      select: {
        passwordChangeRequired: true,
        user: {
          select: {
            id: true,
            companyId: true,
            role: true,
            active: true,
            deletedAt: true,
            company: { select: { deletedAt: true } },
          },
        },
      },
    });
    const user = session?.user;
    if (!user || !user.active || user.deletedAt || user.company.deletedAt) {
      throw unauthorized('session_expired');
    }

    // Session ouverte avec un mot de passe hors de la règle : rien d'autre que le changement.
    // 403 et non 401 : le téléphone garde sa session et sa file d'attente, sans rien perdre.
    if (session?.passwordChangeRequired && !request.routeOptions.config.allowPasswordChange) {
      throw new AppError(403, 'password_change_required');
    }

    // `companyId` vient toujours du compte, jamais du corps de la requête :
    // c'est la base de l'isolation entre entreprises.
    request.auth = {
      userId: user.id,
      companyId: user.companyId,
      role: user.role,
      sessionId: claims.sessionId,
    };
  };

  app.decorate('authenticate', authenticate);
}

// Fastify n'encapsule pas ce plugin : les décorateurs doivent être visibles de toutes les routes.
Object.defineProperty(authPlugin, Symbol.for('skip-override'), { value: true });
