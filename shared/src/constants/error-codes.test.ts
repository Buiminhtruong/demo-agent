import { ERROR_CODES } from './error-codes';

describe('ERROR_CODES', () => {
  it('có đủ 6 mã, giá trị trùng tên', () => {
    expect(ERROR_CODES).toEqual({
      INTERNAL: 'INTERNAL',
      VALIDATION: 'VALIDATION',
      NOT_FOUND: 'NOT_FOUND',
      UNAUTHORIZED: 'UNAUTHORIZED',
      FORBIDDEN: 'FORBIDDEN',
      SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
    });
  });
});
