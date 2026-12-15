import { describe, expect, it } from 'vitest';
import { MAX_DAYS_AHEAD, SLOTS, addDays, formatVnDateTime, slotsFor, toVnIso, todayVn } from './appointments';

describe('SLOTS', () => {
  it('từ 07:00 đến 21:00 cách 30 phút, 29 giờ, không có 06:30 / 21:30 / 09:15', () => {
    expect(SLOTS).toHaveLength(29);
    expect(SLOTS[0]).toBe('07:00');
    expect(SLOTS[1]).toBe('07:30');
    expect(SLOTS[SLOTS.length - 1]).toBe('21:00');
    expect(SLOTS).not.toContain('06:30');
    expect(SLOTS).not.toContain('21:30');
    expect(SLOTS).not.toContain('09:15');
  });
});

describe('todayVn / addDays', () => {
  it('ngày hôm nay tính theo giờ Việt Nam: 23:30 UTC ngày 22 đã là ngày 23 ở VN', () => {
    expect(todayVn(new Date('2026-11-22T23:30:00Z'))).toBe('2026-11-23');
    expect(todayVn(new Date('2026-11-22T16:59:00Z'))).toBe('2026-11-22');
  });

  it('cộng ngày qua tháng và năm', () => {
    expect(addDays('2026-11-23', 60)).toBe('2027-01-22');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('hạn xa nhất là 60 ngày', () => {
    expect(MAX_DAYS_AHEAD).toBe(60);
  });
});

describe('slotsFor', () => {
  // 10:10 giờ VN ngày 2026-11-23
  const now = new Date('2026-11-23T03:10:00Z');

  it('hôm nay bỏ các giờ đã qua: còn từ 10:30', () => {
    const slots = slotsFor('2026-11-23', now);
    expect(slots[0]).toBe('10:30');
    expect(slots).not.toContain('10:00');
    expect(slots).not.toContain('07:00');
    expect(slots[slots.length - 1]).toBe('21:00');
  });

  it('đúng 10:30 thì 10:30 cũng bị bỏ (phải ở tương lai)', () => {
    expect(slotsFor('2026-11-23', new Date('2026-11-23T03:30:00Z'))[0]).toBe('11:00');
  });

  it('sau 21:00 hôm nay không còn giờ nào', () => {
    expect(slotsFor('2026-11-23', new Date('2026-11-23T14:30:00Z'))).toEqual([]);
  });

  it('ngày mai có đủ 29 giờ', () => {
    expect(slotsFor('2026-11-24', now)).toEqual(SLOTS);
  });
});

describe('toVnIso', () => {
  it('ghép ngày và giờ thành ISO có +07:00', () => {
    expect(toVnIso('2026-11-24', '09:30')).toBe('2026-11-24T09:30:00+07:00');
    expect(new Date(toVnIso('2026-11-24', '09:30')).toISOString()).toBe('2026-11-24T02:30:00.000Z');
  });
});

describe('formatVnDateTime', () => {
  it('hiện giờ Việt Nam bất kể múi giờ máy', () => {
    expect(formatVnDateTime('2026-11-23T02:30:00.000Z')).toBe('Thứ 2 23/11/2026, 09:30');
    expect(formatVnDateTime('2026-11-23T17:30:00.000Z')).toBe('Thứ 3 24/11/2026, 00:30');
    expect(formatVnDateTime('2026-11-28T02:00:00.000Z')).toBe('Thứ 7 28/11/2026, 09:00');
    expect(formatVnDateTime('2026-11-29T02:00:00.000Z')).toBe('Chủ nhật 29/11/2026, 09:00');
  });
});
