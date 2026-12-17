import { ERROR_CODES } from './error-codes';

describe('ERROR_CODES', () => {
  it('has all 9 codes, values equal to names', () => {
    expect(ERROR_CODES).toEqual({
      INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
      ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
      MFA_REQUIRED: 'MFA_REQUIRED',
      INTERNAL: 'INTERNAL',
      VALIDATION: 'VALIDATION',
      NOT_FOUND: 'NOT_FOUND',
      UNAUTHORIZED: 'UNAUTHORIZED',
      FORBIDDEN: 'FORBIDDEN',
      SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
    });
  });
});
