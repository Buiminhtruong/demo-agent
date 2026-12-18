import { ApiRequestError } from '../api/client';
import { deviceLabel } from './device';
import { errorMessageKey } from './error-message';

describe('deviceLabel', () => {
  it('names the platform only (no personal data)', () => {
    expect(deviceLabel('ios')).toBe('iOS app');
    expect(deviceLabel('android')).toBe('Android app');
    expect(deviceLabel('web')).toBe('Web');
    expect(deviceLabel('windows')).toBe('Web');
  });
});

describe('errorMessageKey', () => {
  it('uses errors.<code> for an API error', () => {
    expect(errorMessageKey(new ApiRequestError('TEMP_PASSWORD_EXPIRED', 'x', 403))).toBe(
      'errors.TEMP_PASSWORD_EXPIRED',
    );
    expect(errorMessageKey(new ApiRequestError('SERVICE_UNAVAILABLE', 'x', 503))).toBe(
      'errors.SERVICE_UNAVAILABLE',
    );
  });

  it('prefers a screen-specific key for a code', () => {
    const err = new ApiRequestError('ACCOUNT_LOCKED', 'x', 403);
    expect(errorMessageKey(err, { ACCOUNT_LOCKED: 'auth.login.locked' })).toBe('auth.login.locked');
  });

  it('server not reached (no HTTP status) → errors.network', () => {
    expect(errorMessageKey(new ApiRequestError('SERVICE_UNAVAILABLE', 'Network error'))).toBe(
      'errors.network',
    );
  });

  it('anything else → errors.INTERNAL', () => {
    expect(errorMessageKey(new Error('boom'))).toBe('errors.INTERNAL');
    expect(errorMessageKey('x')).toBe('errors.INTERNAL');
  });
});
