import { t, setLocale, getLocale, availableLocales } from './index';
import { DEFAULT_LOCALE } from './locales';

afterEach(() => setLocale(DEFAULT_LOCALE));

describe('t', () => {
  it('returns Japanese text by key (default locale)', () => {
    expect(getLocale()).toBe('ja');
    expect(t('app.name')).toBe('施設トーク');
    expect(t('health.checking')).toBe('サーバーに接続中…');
    expect(t('health.ok')).toBe('サーバーに接続しました');
    expect(t('health.error')).toBe(
      'サーバーに接続できません。しばらくしてから再度お試しください。',
    );
  });

  it('returns the key itself when it exists nowhere', () => {
    expect(t('khong.co')).toBe('khong.co');
    expect(t('app')).toBe('app');
    expect(t('')).toBe('');
  });
});

describe('setLocale / getLocale / availableLocales', () => {
  it('switches the output language', () => {
    setLocale('vi');
    expect(getLocale()).toBe('vi');
    expect(t('health.ok')).toBe('Đã kết nối máy chủ');
    setLocale('ja');
    expect(t('health.ok')).toBe('サーバーに接続しました');
  });

  it('lists every registered locale', () => {
    expect(availableLocales().sort()).toEqual(['ja', 'vi']);
  });

  it('throws on an unknown locale', () => {
    expect(() => setLocale('xx' as never)).toThrow();
    expect(getLocale()).toBe('ja');
  });
});
