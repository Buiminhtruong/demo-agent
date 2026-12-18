import { AUDIT_ACTIONS, AUDIT_RETENTION_YEARS, LOCK_REASONS } from './audit';

describe('AUDIT_ACTIONS', () => {
  it('lists the audit actions in order (auth first, then admin and content actions)', () => {
    expect([...AUDIT_ACTIONS]).toEqual([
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
      'post_published_wide',
      'group_deleted',
      'group_archived',
      'message_deleted',
      'csv_imported',
      'staff_transferred',
      'setting_changed',
      'retention_changed',
    ]);
  });

  it('has no duplicates', () => {
    expect(new Set(AUDIT_ACTIONS).size).toBe(AUDIT_ACTIONS.length);
  });

  it('uses snake_case action codes', () => {
    for (const action of AUDIT_ACTIONS) expect(action).toMatch(/^[a-z]+(_[a-z]+)*$/);
  });
});

describe('AUDIT_RETENTION_YEARS', () => {
  it('keeps audit rows for 5 years', () => {
    expect(AUDIT_RETENTION_YEARS).toBe(5);
  });
});

describe('LOCK_REASONS', () => {
  it('has too_many_failures and admin', () => {
    expect([...LOCK_REASONS]).toEqual(['too_many_failures', 'admin']);
  });
});
