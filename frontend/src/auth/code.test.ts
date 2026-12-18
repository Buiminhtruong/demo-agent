import { normalizeCode } from './code';

describe('normalizeCode', () => {
  it('keeps ASCII digits', () => {
    expect(normalizeCode('012345')).toBe('012345');
  });

  it('drops spaces, dashes and letters', () => {
    expect(normalizeCode(' 12-3a4 56 ')).toBe('123456');
  });

  it('converts full-width digits', () => {
    expect(normalizeCode('\uff10\uff11\uff12\uff19')).toBe('0129');
  });

  it('cuts at 6 digits', () => {
    expect(normalizeCode('1234567')).toBe('123456');
  });

  it('empty or no digits → empty', () => {
    expect(normalizeCode('')).toBe('');
    expect(normalizeCode('abc')).toBe('');
  });
});
