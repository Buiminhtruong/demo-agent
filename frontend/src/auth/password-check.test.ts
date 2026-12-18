import { checkNewPassword, newPasswordFormState } from './password-check';

const GOOD = 'NewPass#2026';

describe('checkNewPassword', () => {
  it('a valid password typed twice → no errors', () => {
    expect(checkNewPassword({ newPassword: GOOD, confirmPassword: GOOD })).toEqual({});
  });

  it('empty fields → a required error on each', () => {
    expect(checkNewPassword({ newPassword: '', confirmPassword: '' })).toEqual({
      newPassword: '新しいパスワードを入力してください',
      confirmPassword: '新しいパスワード（確認）を入力してください',
    });
  });

  it('empty current password (change form) → required error on it', () => {
    expect(
      checkNewPassword({ currentPassword: '', newPassword: GOOD, confirmPassword: GOOD }),
    ).toEqual({ currentPassword: '現在のパスワードを入力してください' });
  });

  it('different confirmation → mismatch on the confirmation field', () => {
    expect(checkNewPassword({ newPassword: GOOD, confirmPassword: `${GOOD}x` })).toEqual({
      confirmPassword: '新しいパスワードが一致しません。',
    });
  });

  it('7 characters (just under the minimum) → too weak', () => {
    expect(checkNewPassword({ newPassword: 'Pass#12', confirmPassword: 'Pass#12' })).toEqual({
      newPassword: expect.stringContaining('このパスワードは使用できません。'),
    });
  });

  it('8 characters of 3 kinds (the minimum) → accepted', () => {
    expect(checkNewPassword({ newPassword: 'Passwor1', confirmPassword: 'Passwor1' })).toEqual({});
  });

  it('only 2 kinds → too weak', () => {
    expect(
      checkNewPassword({ newPassword: 'password1', confirmPassword: 'password1' }).newPassword,
    ).toContain('このパスワードは使用できません。');
  });

  it('129 characters (just over the maximum) → too weak', () => {
    const long = `Aa1${'x'.repeat(126)}`;
    expect(checkNewPassword({ newPassword: long, confirmPassword: long }).newPassword).toContain(
      'このパスワードは使用できません。',
    );
  });

  it('same as the current password → same-as-current error', () => {
    expect(
      checkNewPassword({ currentPassword: GOOD, newPassword: GOOD, confirmPassword: GOOD }),
    ).toEqual({
      newPassword:
        '新しいパスワードが現在のパスワードと同じです。別のパスワードを入力してください。',
    });
  });

  it('never trims: spaces around count as characters', () => {
    expect(
      checkNewPassword({ newPassword: ' NewPass1 ', confirmPassword: 'NewPass1' }).confirmPassword,
    ).toBe('新しいパスワードが一致しません。');
  });
});

describe('newPasswordFormState', () => {
  it('valid password typed twice → can submit, matches', () => {
    expect(newPasswordFormState(GOOD, GOOD)).toEqual({
      rulesOk: true,
      matches: true,
      mismatch: false,
      valid: true,
    });
  });

  it('empty confirmation → neither match nor mismatch, cannot submit', () => {
    expect(newPasswordFormState(GOOD, '')).toEqual({
      rulesOk: true,
      matches: false,
      mismatch: false,
      valid: false,
    });
  });

  it('different confirmation → mismatch, cannot submit', () => {
    expect(newPasswordFormState(GOOD, `${GOOD}x`)).toMatchObject({ mismatch: true, valid: false });
  });

  it('weak password typed twice → matches but cannot submit', () => {
    expect(newPasswordFormState('Pass#12', 'Pass#12')).toEqual({
      rulesOk: false,
      matches: true,
      mismatch: false,
      valid: false,
    });
  });

  it('both empty → cannot submit', () => {
    expect(newPasswordFormState('', '')).toMatchObject({ matches: false, valid: false });
  });
});
