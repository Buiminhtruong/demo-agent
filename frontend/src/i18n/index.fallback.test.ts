import { t, setLocale } from './index';

// Fake registry so fallback and placeholder logic is tested independently of real copy.
jest.mock('./locales', () => ({
  LOCALES: {
    ja: {
      greet: 'こんにちは {name}',
      count: '既読 {read}/{total}',
      onlyJa: '日本語のみ',
      nested: { deep: '深い' },
      twice: '{a} と {a}',
      shape: '文字列',
    },
    vi: {
      greet: 'Xin chào {name}',
      count: 'Đã đọc {read}/{total}',
      shape: { oops: 'object instead of string' },
    },
  },
  DEFAULT_LOCALE: 'ja',
}));

afterEach(() => setLocale('ja'));

describe('t placeholders', () => {
  it('replaces {name} placeholders', () => {
    expect(t('greet', { name: 'Taro' })).toBe('こんにちは Taro');
  });

  it('replaces several placeholders, numbers included', () => {
    expect(t('count', { read: 3, total: 10 })).toBe('既読 3/10');
  });

  it('replaces a placeholder given as 0', () => {
    expect(t('count', { read: 0, total: 0 })).toBe('既読 0/0');
  });

  it('leaves a placeholder as is when its param is missing', () => {
    expect(t('count', { read: 3 })).toBe('既読 3/{total}');
    expect(t('greet')).toBe('こんにちは {name}');
  });

  it('replaces every occurrence of a repeated placeholder', () => {
    expect(t('twice', { a: 'X' })).toBe('X と X');
  });

  it('ignores unused params', () => {
    expect(t('onlyJa', { x: 1 })).toBe('日本語のみ');
  });
});

describe('t fallback', () => {
  it('uses the current locale when the key exists there', () => {
    setLocale('vi');
    expect(t('greet', { name: 'An' })).toBe('Xin chào An');
  });

  it('falls back to ja when the key is missing in the current locale', () => {
    setLocale('vi');
    expect(t('onlyJa')).toBe('日本語のみ');
    expect(t('nested.deep')).toBe('深い');
  });

  it('falls back to ja when the key is an object in the current locale but a string in ja', () => {
    setLocale('vi');
    expect(t('shape')).toBe('文字列');
  });

  it('returns the key when it is missing everywhere', () => {
    setLocale('vi');
    expect(t('nope.nope')).toBe('nope.nope');
  });
});
