import { mfaResendRequestSchema, mfaVerifyRequestSchema } from './mfa';

const ID = 'A'.repeat(43);

describe('mfaVerifyRequestSchema', () => {
  it('accepts a minimal body and keeps leading zeros', () => {
    expect(mfaVerifyRequestSchema.parse({ challengeId: ID, code: '000123' })).toEqual({
      challengeId: ID,
      code: '000123',
    });
  });

  it('accepts rememberDevice and trims device', () => {
    expect(
      mfaVerifyRequestSchema.parse({
        challengeId: ID,
        code: '987654',
        rememberDevice: true,
        device: ' Pixel 9 ',
      }),
    ).toEqual({ challengeId: ID, code: '987654', rememberDevice: true, device: 'Pixel 9' });
  });

  it.each([
    ['5 digits', { challengeId: ID, code: '12345' }],
    ['7 digits', { challengeId: ID, code: '1234567' }],
    ['letters', { challengeId: ID, code: '12345a' }],
    ['spaces', { challengeId: ID, code: '123 45' }],
    ['full-width digits', { challengeId: ID, code: '１２３４５６' }],
    ['number type', { challengeId: ID, code: 123456 }],
    ['empty challenge', { challengeId: '', code: '123456' }],
    ['challenge over 128 chars', { challengeId: 'x'.repeat(129), code: '123456' }],
    ['missing challenge', { code: '123456' }],
    ['rememberDevice as string', { challengeId: ID, code: '123456', rememberDevice: 'true' }],
    ['device over 100 chars', { challengeId: ID, code: '123456', device: 'd'.repeat(101) }],
    ['extra field', { challengeId: ID, code: '123456', userId: 'x' }],
  ])('rejects %s', (_label, body) => {
    expect(mfaVerifyRequestSchema.safeParse(body).success).toBe(false);
  });

  it('accepts a challenge of exactly 128 chars', () => {
    expect(
      mfaVerifyRequestSchema.safeParse({ challengeId: 'x'.repeat(128), code: '123456' }).success,
    ).toBe(true);
  });
});

describe('mfaResendRequestSchema', () => {
  it('accepts { challengeId }', () => {
    expect(mfaResendRequestSchema.parse({ challengeId: ID })).toEqual({ challengeId: ID });
  });

  it.each([
    ['missing', {}],
    ['too long', { challengeId: 'x'.repeat(129) }],
    ['extra field', { challengeId: ID, code: '123456' }],
  ])('rejects %s', (_label, body) => {
    expect(mfaResendRequestSchema.safeParse(body).success).toBe(false);
  });
});
