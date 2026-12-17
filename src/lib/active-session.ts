import type { JWT } from 'next-auth/jwt';

export type SessionUserState = { isActive: boolean; role: string; tenantId: string | null };
export type FindUserActive = (id: string) => Promise<SessionUserState | null>;

/**
 * Sessions are stateless JWTs, so deactivating (or deleting) a user, changing their role or moving them
 * to another tenant would otherwise only take effect when the token expires. src/auth.ts calls this from
 * the `jwt` callback on every session read in the Node runtime (API routes, server components, server
 * actions, /api/auth/session):
 *  - an inactive or missing user: returns null, so Auth.js treats the request as signed out;
 *  - otherwise: returns the token with the user's current `role` and `tenantId`, which the `session`
 *    callback in src/auth.config.ts copies onto session.user (a demoted partner loses manage access on
 *    their next request, without signing in again).
 *
 * If the lookup itself fails the token is kept unchanged: a database blip must not sign every user out
 * (the request will most likely fail on its own queries anyway).
 */
export async function keepSessionIfActive(token: JWT, findUser: FindUserActive): Promise<JWT | null> {
  const id = typeof token?.id === 'string' ? token.id : null;
  if (!id) return null;
  let user: SessionUserState | null;
  try {
    user = await findUser(id);
  } catch (error) {
    console.error('Session check: could not load the user, keeping the session for this request', error);
    return token;
  }
  if (!user?.isActive) return null;
  token.role = user.role;
  token.tenantId = user.tenantId ?? null;
  return token;
}
