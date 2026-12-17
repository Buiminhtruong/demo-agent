import { isLockDateReached, tokyoToday, toYmd } from './tokyo-date';

const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

describe('tokyo-date', () => {
  it('toYmd formats a DATE value', () => {
    expect(toYmd(day('2026-12-17'))).toBe('2026-12-17');
  });

  it('tokyoToday rolls over at midnight Japan time (15:00 UTC)', () => {
    expect(tokyoToday(new Date('2026-12-17T14:59:59Z'))).toBe('2026-12-17');
    expect(tokyoToday(new Date('2026-12-17T15:00:00Z'))).toBe('2026-12-18');
  });

  describe('isLockDateReached', () => {
    const now = new Date('2026-12-17T03:00:00Z'); // 12:00 in Tokyo

    it('no lock date → false', () => {
      expect(isLockDateReached(null, now)).toBe(false);
    });

    it('yesterday and today → true, tomorrow → false', () => {
      expect(isLockDateReached(day('2026-12-16'), now)).toBe(true);
      expect(isLockDateReached(day('2026-12-17'), now)).toBe(true);
      expect(isLockDateReached(day('2026-12-18'), now)).toBe(false);
    });

    it('tomorrow becomes reached once Tokyo passes midnight', () => {
      expect(isLockDateReached(day('2026-12-18'), new Date('2026-12-17T15:00:00Z'))).toBe(true);
    });
  });
});
