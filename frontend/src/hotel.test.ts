import { describe, expect, it } from 'vitest';
import { HOTEL, formatNightPrice, telHref } from './hotel';

describe('formatNightPrice', () => {
  it('có dấu chấm ngăn cách và đơn vị đ/đêm', () => {
    expect(formatNightPrice(650000)).toBe('650.000 đ/đêm');
    expect(formatNightPrice(1400000)).toBe('1.400.000 đ/đêm');
  });

  it('giá nhỏ không cần dấu chấm', () => {
    expect(formatNightPrice(900)).toBe('900 đ/đêm');
  });
});

describe('telHref', () => {
  it('bỏ khoảng trắng và dấu chấm trong số điện thoại', () => {
    expect(telHref('0900 000 000')).toBe('tel:0900000000');
    expect(telHref('0900.123.456')).toBe('tel:0900123456');
  });

  it('giữ dấu + đầu số quốc tế', () => {
    expect(telHref('+84 900 000 000')).toBe('tel:+84900000000');
  });
});

describe('HOTEL (nội dung mẫu)', () => {
  it('giá phòng là số nguyên dương', () => {
    expect(HOTEL.rooms.length).toBeGreaterThan(0);
    for (const room of HOTEL.rooms) {
      expect(Number.isInteger(room.price)).toBe(true);
      expect(room.price).toBeGreaterThan(0);
    }
  });
});
