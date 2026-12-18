/** Actions written to audit_logs.action by the auth and password flows. */
export const AUDIT_ACTIONS = [
  'login_failed',
  'account_locked',
  'login_blocked',
  'login_succeeded',
  'logout',
  'force_logout',
  'mfa_code_sent',
  'mfa_failed',
  'device_remembered',
  'password_reset_requested',
  'password_reset_completed',
  'temporary_password_issued',
  'password_changed',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** Values of users.lock_reason. */
export const LOCK_REASONS = ['too_many_failures', 'admin'] as const;

export type LockReason = (typeof LOCK_REASONS)[number];
