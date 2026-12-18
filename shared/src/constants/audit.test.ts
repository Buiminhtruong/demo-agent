import { AUDIT_ACTIONS, LOCK_REASONS } from './audit';

describe('AUDIT_ACTIONS', () => {
  it('lists the auth audit actions in order', () => {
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
    ]);
  });

  it('has no duplicates', () => {
    expect(new Set(AUDIT_ACTIONS).size).toBe(AUDIT_ACTIONS.length);
  });
});

describe('LOCK_REASONS', () => {
  it('has too_many_failures and admin', () => {
    expect([...LOCK_REASONS]).toEqual(['too_many_failures', 'admin']);
  });
});
