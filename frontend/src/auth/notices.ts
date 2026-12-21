import type { SessionRevokedReason } from '@shisetsu/shared';

/** Login-screen notice after a password reset (S-03b → S-01). */
export const RESET_DONE_NOTICE = 'auth.setNewPassword.success';

/** Login-screen notice when the server ended the session (forced logout, password change...). */
export const SESSION_ENDED_NOTICE = 'auth.login.sessionEnded';

/** Notices the login screen shows as a green banner at the top; others are red messages. */
export const SUCCESS_NOTICES: ReadonlySet<string> = new Set([RESET_DONE_NOTICE]);

/**
 * Login-screen notice after the server revoked the session. `logout` is the user's own sign-out
 * (maybe in another tab): no message.
 */
export function revokedNotice(reason: SessionRevokedReason): string | undefined {
  if (reason === 'logout') return undefined;
  if (reason === 'locked') return 'errors.ACCOUNT_LOCKED';
  return SESSION_ENDED_NOTICE;
}
