import { CODE_INPUT_MAX_LENGTH, localDeadline, normalizeCode } from './code';

describe('localDeadline', () => {
  const now = Date.parse('2026-12-18T03:00:00.000Z');

  it('keeps a normal wait as it is', () => {
    expect(localDeadline('2026-12-18T03:00:45.000Z', now)).toBe(now + 45_000);
  });

  it('device clock behind the server: the wait is capped at the 60 s cooldown', () => {
    expect(localDeadline('2026-12-18T03:05:00.000Z', now)).toBe(now + 60_000);
  });

  it('deadline already passed on this clock → now (unlocked)', () => {
    expect(localDeadline('2026-12-18T02:59:00.000Z', now)).toBe(now);
  });

  it('not a date → 0', () => {
    expect(localDeadline('', now)).toBe(0);
    expect(localDeadline('soon', now)).toBe(0);
  });
});

describe('CODE_INPUT_MAX_LENGTH', () => {
  it('leaves room for a pasted code with spaces, which normalizes to 6 digits', () => {
    const pasted = ' 482 913';
    expect(pasted.length).toBeLessThanOrEqual(CODE_INPUT_MAX_LENGTH);
    expect(normalizeCode(pasted.slice(0, CODE_INPUT_MAX_LENGTH))).toBe('482913');
  });
});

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
