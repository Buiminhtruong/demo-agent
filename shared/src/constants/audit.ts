/**
 * Actions written to audit_logs.action. Auth and password flows first; the admin and content
 * actions below are used by the tickets that build those features (role change, post/group
 * deletion, CSV import, retention change...).
 */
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
  'role_changed',
  'account_unlocked',
  'post_deleted',
  'post_archived',
  /** A bulletin post published to a whole region or to everyone. */
  'post_published_wide',
  'group_deleted',
  'group_archived',
  'message_deleted',
  'csv_imported',
  'staff_transferred',
  'setting_changed',
  'retention_changed',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** Audit rows are kept this long; the database rejects deleting younger rows. */
export const AUDIT_RETENTION_YEARS = 5;

/** Values of users.lock_reason. */
export const LOCK_REASONS = ['too_many_failures', 'admin'] as const;

export type LockReason = (typeof LOCK_REASONS)[number];
