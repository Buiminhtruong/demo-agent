import { Injectable } from '@nestjs/common';
import { ERROR_CODES, realtimeHandshakeSchema, type ErrorCode } from '@shisetsu/shared';
import { SessionCurrentUserResolver } from '../auth/session-current-user.resolver';
import type { AuthUser } from '../permissions/current-user';

/** Handshake refused: Socket.IO sends `message` and `data` to the app as `connect_error`. */
export class RealtimeAuthError extends Error {
  readonly data: { code: ErrorCode };

  constructor(code: ErrorCode) {
    super(code);
    this.name = 'RealtimeAuthError';
    this.data = { code };
  }
}

export interface RealtimeIdentity {
  user: AuthUser;
  sessionId: string;
  /** Kept in memory by the gateway for re-checks; never logged or put in `socket.data`. */
  token: string;
  lastEventId?: number;
}

/**
 * Who may open a realtime connection: the same rule as the HTTP guard (live session + account
 * that may use the app, via `SessionCurrentUserResolver.resolveToken`), and like the
 * PasswordChangeGuard a temporary password must be changed first.
 */
@Injectable()
export class RealtimeAuthenticator {
  constructor(private readonly resolver: SessionCurrentUserResolver) {}

  async authenticate(auth: unknown): Promise<RealtimeIdentity> {
    const raw = auth !== null && typeof auth === 'object' ? (auth as Record<string, unknown>) : {};
    const parsed = realtimeHandshakeSchema.safeParse(raw);
    if (!parsed.success) {
      const tokenBad = parsed.error.issues.some((i) => i.path[0] === 'token');
      throw new RealtimeAuthError(tokenBad ? ERROR_CODES.UNAUTHORIZED : ERROR_CODES.VALIDATION);
    }
    const { token, lastEventId } = parsed.data;

    let resolved: Awaited<ReturnType<SessionCurrentUserResolver['resolveToken']>>;
    try {
      resolved = await this.resolver.resolveToken(token);
    } catch {
      throw new RealtimeAuthError(ERROR_CODES.SERVICE_UNAVAILABLE);
    }
    if (!resolved) throw new RealtimeAuthError(ERROR_CODES.UNAUTHORIZED);
    if (resolved.user.passwordChangeRequired === true) {
      throw new RealtimeAuthError(ERROR_CODES.PASSWORD_CHANGE_REQUIRED);
    }
    return { user: resolved.user, sessionId: resolved.sessionId, token, lastEventId };
  }

  /**
   * Re-checks a connected socket: the fresh user while the same session is still usable, null
   * when it must be cut off. Database errors propagate (not a reason to drop the user).
   */
  async recheck(token: string, sessionId: string): Promise<AuthUser | null> {
    const resolved = await this.resolver.resolveToken(token);
    if (!resolved || resolved.sessionId !== sessionId) return null;
    if (resolved.user.passwordChangeRequired === true) return null;
    return resolved.user;
  }
}
