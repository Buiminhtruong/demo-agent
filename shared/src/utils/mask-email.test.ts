import { maskEmail } from './mask-email';

describe('maskEmail', () => {
  it('keeps the first character of the name and the domain', () => {
    expect(maskEmail('taro.yamada@example.com')).toBe('t*****@example.com');
  });

  it('uses a fixed number of stars so the name length is not revealed', () => {
    expect(maskEmail('a@example.com')).toBe('a*****@example.com');
    expect(maskEmail('abcdefghijklmnop@example.jp')).toBe('a*****@example.jp');
  });

  it('splits at the last @', () => {
    expect(maskEmail('"a@b"@example.com')).toBe('"*****@example.com');
  });

  it.each([
    ['no @', 'not-an-email'],
    ['empty name', '@example.com'],
    ['empty domain', 'taro@'],
    ['empty string', ''],
  ])('returns only stars for %s', (_label, value) => {
    expect(maskEmail(value)).toBe('*****');
  });

  it('keeps a non-ASCII first character whole', () => {
    expect(maskEmail('😀abc@example.com')).toBe('😀*****@example.com');
  });
});
