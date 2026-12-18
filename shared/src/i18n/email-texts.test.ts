import { EMAIL_TEXTS, mfaCodeEmail, passwordResetEmail } from './email-texts';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

type EmailName = keyof typeof EMAIL_TEXTS.ja;

describe('EMAIL_TEXTS', () => {
  it('has the same emails in ja and vi', () => {
    expect(Object.keys(EMAIL_TEXTS.ja)).toEqual(Object.keys(EMAIL_TEXTS.vi));
  });

  it.each(Object.keys(EMAIL_TEXTS.ja) as EmailName[])(
    '%s: same keys and placeholders in ja and vi, none empty',
    (name) => {
      const ja: Record<string, string> = EMAIL_TEXTS.ja[name];
      const vi: Record<string, string> = EMAIL_TEXTS.vi[name];
      expect(Object.keys(ja)).toEqual(Object.keys(vi));
      for (const key of Object.keys(ja)) {
        expect(ja[key].trim()).not.toBe('');
        expect(vi[key].trim()).not.toBe('');
        expect(placeholders(ja[key])).toEqual(placeholders(vi[key]));
      }
    },
  );

  it('uses the expected placeholders', () => {
    expect(placeholders(EMAIL_TEXTS.ja.mfaCode.body)).toEqual(['code', 'minutes']);
    expect(placeholders(EMAIL_TEXTS.ja.passwordReset.body)).toEqual(['minutes', 'url']);
  });
});

describe('mfaCodeEmail', () => {
  it('fills the code and the validity in the Japanese text by default', () => {
    const mail = mfaCodeEmail('012345', 10);
    expect(mail.subject).toBe(EMAIL_TEXTS.ja.mfaCode.subject);
    expect(mail.text).toContain('確認コード: 012345');
    expect(mail.text).toContain('10分');
    expect(mail.text).toContain('管理者');
    expect(mail.text).not.toMatch(/\{\w+\}/);
  });

  it('can render the Vietnamese text', () => {
    const mail = mfaCodeEmail('999999', 10, 'vi');
    expect(mail.subject).toBe(EMAIL_TEXTS.vi.mfaCode.subject);
    expect(mail.text).toContain('999999');
    expect(mail.text).toContain('10 phút');
  });
});

describe('passwordResetEmail', () => {
  const url = 'https://app.example.com/reset-password?token=abc_DEF-123';

  it('fills the link and the validity in the Japanese text by default', () => {
    const mail = passwordResetEmail(url, 60);
    expect(mail.subject).toBe(EMAIL_TEXTS.ja.passwordReset.subject);
    expect(mail.text).toContain(url);
    expect(mail.text).toContain('60分');
    expect(mail.text).toContain('お心当たりがない場合');
    expect(mail.text).not.toMatch(/\{\w+\}/);
  });

  it('can render the Vietnamese text', () => {
    const mail = passwordResetEmail(url, 60, 'vi');
    expect(mail.subject).toBe(EMAIL_TEXTS.vi.passwordReset.subject);
    expect(mail.text).toContain(url);
    expect(mail.text).toContain('60 phút');
  });
});
