import { jwtVerify, SignJWT } from 'jose';

export interface AccessTokenClaims {
  userId: string;
  companyId: string;
  /** Session (ligne refresh_tokens) qui a émis ce jeton : la révoquer coupe l'accès tout de suite. */
  sessionId: string;
}

const ISSUER = 'chantierfacile';

export async function signAccessToken(
  claims: AccessTokenClaims,
  secret: string,
  ttlSeconds: number,
): Promise<string> {
  return new SignJWT({ cid: claims.companyId, sid: claims.sessionId })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.userId)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(new TextEncoder().encode(secret));
}

/** Renvoie les informations du jeton, ou `null` s'il est invalide ou expiré. */
export async function verifyAccessToken(
  token: string,
  secret: string,
): Promise<AccessTokenClaims | null> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      issuer: ISSUER,
      algorithms: ['HS256'],
    });
    const { sub, cid, sid } = payload;
    if (typeof sub !== 'string' || typeof cid !== 'string' || typeof sid !== 'string') return null;
    return { userId: sub, companyId: cid, sessionId: sid };
  } catch {
    return null;
  }
}
