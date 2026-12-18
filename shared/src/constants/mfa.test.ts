import {
  MFA_CODE_LENGTH,
  MFA_CODE_TTL_MINUTES,
  MFA_MAX_ATTEMPTS,
  MFA_MAX_RESENDS,
  MFA_RESEND_COOLDOWN_SECONDS,
  TRUSTED_DEVICE_DAYS,
} from './mfa';

describe('two-step verification constants', () => {
  it('match the agreed limits', () => {
    expect(MFA_CODE_LENGTH).toBe(6);
    expect(MFA_CODE_TTL_MINUTES).toBe(10);
    expect(MFA_MAX_ATTEMPTS).toBe(5);
    expect(MFA_RESEND_COOLDOWN_SECONDS).toBe(60);
    expect(MFA_MAX_RESENDS).toBe(5);
    expect(TRUSTED_DEVICE_DAYS).toBe(30);
  });
});
