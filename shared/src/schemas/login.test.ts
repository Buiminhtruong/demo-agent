import { loginRequestSchema } from './login';

describe('loginRequestSchema', () => {
  it('accepts a valid body', () => {
    expect(loginRequestSchema.parse({ employeeCode: 'T-HQ-01', password: 'secret' })).toEqual({
      employeeCode: 'T-HQ-01',
      password: 'secret',
    });
  });

  it('trims employeeCode and device but keeps password untouched', () => {
    expect(
      loginRequestSchema.parse({ employeeCode: '  abc ', password: ' pw ', device: ' Pixel 8 ' }),
    ).toEqual({ employeeCode: 'abc', password: ' pw ', device: 'Pixel 8' });
  });

  it('accepts codes that are not valid employee codes (unknown codes must reach the server)', () => {
    expect(loginRequestSchema.safeParse({ employeeCode: 'a', password: 'x' }).success).toBe(true);
    expect(loginRequestSchema.safeParse({ employeeCode: 'ab cd!', password: 'x' }).success).toBe(
      true,
    );
  });

  it.each([
    ['empty code', { employeeCode: '', password: 'x' }],
    ['blank code', { employeeCode: '   ', password: 'x' }],
    ['code over 64 chars', { employeeCode: 'a'.repeat(65), password: 'x' }],
    ['empty password', { employeeCode: 'a', password: '' }],
    ['password over 256 chars', { employeeCode: 'a', password: 'p'.repeat(257) }],
    ['device over 100 chars', { employeeCode: 'a', password: 'x', device: 'd'.repeat(101) }],
    ['missing password', { employeeCode: 'a' }],
    ['missing code', { password: 'x' }],
    ['non-string code', { employeeCode: 1, password: 'x' }],
    ['extra field', { employeeCode: 'a', password: 'x', admin: true }],
    ['not an object', 'login'],
  ])('rejects %s', (_label, body) => {
    expect(loginRequestSchema.safeParse(body).success).toBe(false);
  });

  it.each([
    ['code of 64 chars', { employeeCode: 'a'.repeat(64), password: 'x' }],
    ['password of 256 chars', { employeeCode: 'a', password: 'p'.repeat(256) }],
    ['device of 100 chars', { employeeCode: 'a', password: 'x', device: 'd'.repeat(100) }],
    [
      'trusted device token of 128 chars',
      { employeeCode: 'a', password: 'x', trustedDeviceToken: 't'.repeat(128) },
    ],
  ])('accepts boundary: %s', (_label, body) => {
    expect(loginRequestSchema.safeParse(body).success).toBe(true);
  });

  it('keeps an optional trusted device token', () => {
    expect(
      loginRequestSchema.parse({ employeeCode: 'a', password: 'x', trustedDeviceToken: 'tok' }),
    ).toEqual({ employeeCode: 'a', password: 'x', trustedDeviceToken: 'tok' });
  });

  it.each([
    [
      'trusted device token over 128 chars',
      { employeeCode: 'a', password: 'x', trustedDeviceToken: 't'.repeat(129) },
    ],
    [
      'non-string trusted device token',
      { employeeCode: 'a', password: 'x', trustedDeviceToken: 1 },
    ],
  ])('rejects %s', (_label, body) => {
    expect(loginRequestSchema.safeParse(body).success).toBe(false);
  });
});
