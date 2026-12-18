import { EMAIL_TEXTS, mfaCodeEmail } from './email-texts';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('EMAIL_TEXTS', () => {
  it('has the same keys and placeholders in ja and vi, none empty', () => {
    const ja = EMAIL_TEXTS.ja.mfaCode;
    const vi = EMAIL_TEXTS.vi.mfaCode;
    expect(Object.keys(ja)).toEqual(Object.keys(vi));
    for (const key of Object.keys(ja) as (keyof typeof ja)[]) {
      expect(ja[key].trim()).not.toBe('');
      expect(vi[key].trim()).not.toBe('');
      expect(placeholders(ja[key])).toEqual(placeholders(vi[key]));
    }
    expect(placeholders(ja.body)).toEqual(['code', 'minutes']);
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
