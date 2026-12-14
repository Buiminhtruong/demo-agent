import { isValidSlot, parseIsoDateTime } from './vn-time';

// "Bây giờ" cố định: 2026-11-22 10:00 giờ VN (03:00 UTC).
const NOW = new Date('2026-11-22T03:00:00Z');
// Giờ VN của ngày mai (23/11/2026) → Date UTC.
const vn = (hhmm: string, seconds = '00') =>
  new Date(`2026-11-23T${hhmm}:${seconds}+07:00`);

describe('isValidSlot', () => {
  it('09:30 giờ VN ngày mai hợp lệ', () => {
    expect(isValidSlot(vn('09:30'), NOW)).toBe(true);
  });

  it('mốc biên 07:00 và 21:00 hợp lệ', () => {
    expect(isValidSlot(vn('07:00'), NOW)).toBe(true);
    expect(isValidSlot(vn('21:00'), NOW)).toBe(true);
  });

  it('06:30 (trước 7:00) và 21:30 (sau 21:00) sai', () => {
    expect(isValidSlot(vn('06:30'), NOW)).toBe(false);
    expect(isValidSlot(vn('21:30'), NOW)).toBe(false);
  });

  it('giờ lẻ 09:15 sai; có giây hoặc mili-giây sai', () => {
    expect(isValidSlot(vn('09:15'), NOW)).toBe(false);
    expect(isValidSlot(vn('09:30', '30'), NOW)).toBe(false);
    expect(isValidSlot(new Date(vn('09:30').getTime() + 1), NOW)).toBe(false);
  });

  it('quá khứ sai; đúng lúc hiện tại sai; ngay sau mốc hiện tại (slot kế) hợp lệ', () => {
    expect(isValidSlot(new Date('2026-11-21T02:30:00Z'), NOW)).toBe(false);
    expect(isValidSlot(NOW, NOW)).toBe(false); // 10:00 VN hôm nay = bây giờ
    expect(isValidSlot(new Date('2026-11-22T03:30:00Z'), NOW)).toBe(true); // 10:30 VN
  });

  it('chuỗi UTC: T02:30Z = 09:30 VN hợp lệ; T00:00Z = 07:00 VN hợp lệ; T14:30Z = 21:30 VN sai', () => {
    expect(isValidSlot(new Date('2026-11-23T02:30:00Z'), NOW)).toBe(true);
    expect(isValidSlot(new Date('2026-11-23T00:00:00Z'), NOW)).toBe(true);
    expect(isValidSlot(new Date('2026-11-23T14:30:00Z'), NOW)).toBe(false);
  });

  it('không phụ thuộc múi giờ máy chủ: 23:30 UTC hôm trước = 06:30 VN sai, 00:30 UTC = 07:30 VN đúng', () => {
    expect(isValidSlot(new Date('2026-11-22T23:30:00Z'), NOW)).toBe(false);
    expect(isValidSlot(new Date('2026-11-23T00:30:00Z'), NOW)).toBe(true);
  });

  it('Date không hợp lệ → sai', () => {
    expect(isValidSlot(new Date('abc'), NOW)).toBe(false);
  });
});

describe('parseIsoDateTime', () => {
  it('nhận chuỗi ISO có múi giờ bất kỳ', () => {
    expect(parseIsoDateTime('2026-11-23T02:30:00Z')?.toISOString()).toBe(
      '2026-11-23T02:30:00.000Z',
    );
    expect(parseIsoDateTime('2026-11-23T09:30:00+07:00')?.toISOString()).toBe(
      '2026-11-23T02:30:00.000Z',
    );
    expect(parseIsoDateTime('2026-11-23T09:30+07:00')?.toISOString()).toBe(
      '2026-11-23T02:30:00.000Z',
    );
    expect(parseIsoDateTime('2026-11-23T02:30:00.000Z')?.toISOString()).toBe(
      '2026-11-23T02:30:00.000Z',
    );
  });

  it.each([
    ['thiếu múi giờ (sẽ bị hiểu theo giờ máy chủ)', '2026-11-23T09:30:00'],
    ['chỉ có ngày', '2026-11-23'],
    ['chữ lạ', 'ngày mai'],
    ['ngày không tồn tại', '2026-02-30T09:30:00Z'],
    ['tháng 13', '2026-13-01T09:30:00Z'],
    ['rỗng', ''],
  ])('%s → null', (_name, value) => {
    expect(parseIsoDateTime(value)).toBeNull();
  });

  it('không phải chuỗi → null', () => {
    expect(parseIsoDateTime(123)).toBeNull();
    expect(parseIsoDateTime(undefined)).toBeNull();
    expect(parseIsoDateTime(['2026-11-23T02:30:00Z'])).toBeNull();
  });
});
