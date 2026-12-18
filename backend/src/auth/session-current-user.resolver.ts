import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type {
  AuthenticatedRequest,
  AuthUser,
  CurrentUserResolver,
} from '../permissions/current-user';
import { PermissionsService } from '../permissions/permissions.service';
import { SessionsService } from './sessions.service';

/** `Bearer <token>`: scheme case-insensitive, exactly one space, token in the base64url alphabet. */
const BEARER = /^bearer ([A-Za-z0-9_-]{1,256})$/i;

export function bearerTokenOf(header: string | string[] | undefined): string | null {
  if (typeof header !== 'string') return null;
  const match = BEARER.exec(header);
  return match ? match[1] : null;
}

/**
 * The app's only identity source: a live backend session (`Authorization: Bearer <token>`),
 * then `PermissionsService.loadAuthUser` so that a locked / retired / past-lock-date user is
 * rejected on the very next request even with a valid session.
 */
@Injectable()
export class SessionCurrentUserResolver implements CurrentUserResolver {
  constructor(
    private readonly sessions: SessionsService,
    private readonly permissions: PermissionsService,
  ) {}

  async resolve(req: Request): Promise<AuthUser | null> {
    const token = bearerTokenOf(req.headers.authorization);
    if (!token) return null;
    const resolved = await this.resolveToken(token);
    if (!resolved) return null;
    // Logout needs to know which session to revoke.
    (req as AuthenticatedRequest).sessionToken = token;
    return resolved.user;
  }

  /**
   * The same check for a bare token (also used by the realtime handshake and its re-checks):
   * live session, then an account that may still use the app.
   */
  async resolveToken(token: string): Promise<{ user: AuthUser; sessionId: string } | null> {
    const session = await this.sessions.findLiveSession(token);
    if (!session) return null;
    const user = await this.permissions.loadAuthUser(session.userId);
    if (!user) return null;
    return { user, sessionId: session.id };
  }
}
