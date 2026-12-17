/** Actions written to audit_logs.action by the auth flow. */
export const AUDIT_ACTIONS = [
  'login_failed',
  'account_locked',
  'login_blocked',
  'login_succeeded',
  'logout',
  'force_logout',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** Values of users.lock_reason. */
export const LOCK_REASONS = ['too_many_failures', 'admin'] as const;

export type LockReason = (typeof LOCK_REASONS)[number];
