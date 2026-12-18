import {
  checkPasswordRules,
  newPasswordSchema,
  passwordChangeSchema,
  passwordKindCount,
  passwordKinds,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
} from './password';

const ok = (v: unknown) => newPasswordSchema.safeParse(v).success;

describe('passwordKinds', () => {
  it('reports each kind used', () => {
    expect(passwordKinds('abC1')).toEqual({ lower: true, upper: true, digit: true, symbol: false });
    expect(passwordKinds('!')).toEqual({ lower: false, upper: false, digit: false, symbol: true });
  });

  it('reports nothing for an empty value', () => {
    expect(passwordKinds('')).toEqual({ lower: false, upper: false, digit: false, symbol: false });
  });

  it('counts a space and non-Latin letters as symbols', () => {
    expect(passwordKinds(' ').symbol).toBe(true);
    expect(passwordKinds('\u3042').symbol).toBe(true);
  });

  it('agrees with passwordKindCount', () => {
    for (const v of ['', 'a', 'aA', 'aA1', 'aA1!']) {
      expect(Object.values(passwordKinds(v)).filter(Boolean)).toHaveLength(passwordKindCount(v));
    }
  });
});

describe('checkPasswordRules', () => {
  it('empty value: nothing met', () => {
    expect(checkPasswordRules('')).toEqual({
      lengthOk: false,
      kinds: { lower: false, upper: false, digit: false, symbol: false },
      kindCount: 0,
      kindsOk: false,
      ok: false,
    });
  });

  it('7 characters with 4 kinds: kinds met, length not', () => {
    expect(checkPasswordRules('Abc12!x')).toMatchObject({
      lengthOk: false,
      kindCount: 4,
      kindsOk: true,
      ok: false,
    });
  });

  it('8 characters with 2 kinds: length met, kinds not', () => {
    expect(checkPasswordRules('password1')).toMatchObject({
      lengthOk: true,
      kindCount: 2,
      kindsOk: false,
      ok: false,
    });
  });

  it('length boundaries: 8 and 128 met, 129 not', () => {
    expect(checkPasswordRules('Abcdef12').lengthOk).toBe(true);
    expect(checkPasswordRules(`Aa1${'x'.repeat(125)}`).lengthOk).toBe(true);
    expect(checkPasswordRules(`Aa1${'x'.repeat(126)}`).lengthOk).toBe(false);
  });

  it.each([
    '',
    'Abc12!x',
    'password1',
    'Abcdef12',
    'abcd 1234',
    'ABCD!@#$%^',
    `Aa1${'x'.repeat(125)}`,
    `Aa1${'x'.repeat(126)}`,
  ])('ok matches newPasswordSchema for %j', (value) => {
    expect(checkPasswordRules(value).ok).toBe(ok(value));
  });
});

describe('newPasswordSchema', () => {
  it('accepts 8 characters with 3 kinds', () => {
    expect(ok('Abcdef12')).toBe(true);
  });

  it('rejects 7 characters even with 4 kinds', () => {
    expect(ok('Abc12!x')).toBe(false);
  });

  it('accepts 128 characters and rejects 129', () => {
    const base = 'Aa1';
    expect(ok(base + 'x'.repeat(125))).toBe(true);
    expect(ok(base + 'x'.repeat(126))).toBe(false);
  });

  it.each([
    ['lower + upper', 'abcdEFGHij'],
    ['lower + digits', 'abcd123456'],
    ['upper + symbols', 'ABCD!@#$%^'],
    ['digits + symbols', '1234!@#$%^'],
    ['one kind only', 'abcdefghijk'],
  ])('rejects 2 kinds or fewer: %s', (_label, value) => {
    expect(ok(value)).toBe(false);
  });

  it.each([
    ['lower + upper + digit', 'abcdEF12'],
    ['lower + upper + symbol', 'abcdEF!?'],
    ['lower + digit + symbol', 'abcd12!?'],
    ['upper + digit + symbol', 'ABCD12!?'],
    ['all four', 'abCD12!?'],
    ['space counts as a symbol', 'abcd 1234'],
  ])('accepts 3 kinds or more: %s', (_label, value) => {
    expect(ok(value)).toBe(true);
  });

  it('keeps the value untouched (no trim)', () => {
    expect(newPasswordSchema.parse(' Abcdef12 ')).toBe(' Abcdef12 ');
  });

  it.each([
    ['empty', ''],
    ['not a string', 12345678],
    ['null', null],
  ])('rejects %s', (_label, value) => {
    expect(ok(value)).toBe(false);
  });
});

describe('passwordResetRequestSchema', () => {
  it('trims the code and the device', () => {
    expect(passwordResetRequestSchema.parse({ employeeCode: ' T-HQ-01 ', device: ' PC ' })).toEqual(
      { employeeCode: 'T-HQ-01', device: 'PC' },
    );
  });

  it.each([
    ['missing code', {}],
    ['blank code', { employeeCode: '  ' }],
    ['code over 64 chars', { employeeCode: 'a'.repeat(65) }],
    ['device over 100 chars', { employeeCode: 'a', device: 'd'.repeat(101) }],
    ['extra field', { employeeCode: 'a', email: 'x@example.com' }],
  ])('rejects %s', (_label, body) => {
    expect(passwordResetRequestSchema.safeParse(body).success).toBe(false);
  });

  it('accepts a code of 64 chars (unknown codes must reach the server)', () => {
    expect(passwordResetRequestSchema.safeParse({ employeeCode: 'a'.repeat(64) }).success).toBe(
      true,
    );
  });
});

describe('passwordResetConfirmSchema', () => {
  const token = 't'.repeat(43);

  it('accepts a token and a strong password', () => {
    expect(passwordResetConfirmSchema.parse({ token, newPassword: 'Abcdef12' })).toEqual({
      token,
      newPassword: 'Abcdef12',
    });
  });

  it.each([
    ['missing token', { newPassword: 'Abcdef12' }],
    ['empty token', { token: '', newPassword: 'Abcdef12' }],
    ['token over 128 chars', { token: 't'.repeat(129), newPassword: 'Abcdef12' }],
    ['weak password', { token, newPassword: 'abcdefgh' }],
    ['extra field', { token, newPassword: 'Abcdef12', userId: 'u' }],
  ])('rejects %s', (_label, body) => {
    expect(passwordResetConfirmSchema.safeParse(body).success).toBe(false);
  });
});

describe('passwordChangeSchema', () => {
  it('accepts the current and a new password', () => {
    expect(passwordChangeSchema.parse({ currentPassword: 'old', newPassword: 'Abcdef12' })).toEqual(
      { currentPassword: 'old', newPassword: 'Abcdef12' },
    );
  });

  it.each([
    ['empty current password', { currentPassword: '', newPassword: 'Abcdef12' }],
    [
      'current password over 256 chars',
      { currentPassword: 'p'.repeat(257), newPassword: 'Abcdef12' },
    ],
    ['weak new password', { currentPassword: 'old', newPassword: 'short1A' }],
    ['missing new password', { currentPassword: 'old' }],
    ['extra field', { currentPassword: 'old', newPassword: 'Abcdef12', userId: 'u' }],
  ])('rejects %s', (_label, body) => {
    expect(passwordChangeSchema.safeParse(body).success).toBe(false);
  });
});
