// Ngày giờ hẹn xem phòng: luôn theo giờ Việt Nam (UTC+7, không đổi giờ mùa), không theo múi giờ của máy.

export const VN_OFFSET = '+07:00';
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
export const MAX_DAYS_AHEAD = 60;

/** 07:00, 07:30 ... 21:00 (cả hai đầu). */
export const SLOTS: string[] = (() => {
  const list: string[] = [];
  for (let m = 7 * 60; m <= 21 * 60; m += 30) {
    list.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  }
  return list;
})();

const pad = (n: number) => String(n).padStart(2, '0');

// Date "dịch" +7 giờ: đọc bằng getUTC* ra ngày giờ VN.
function vnParts(d: Date) {
  const v = new Date(d.getTime() + VN_OFFSET_MS);
  return {
    year: v.getUTCFullYear(),
    month: v.getUTCMonth() + 1,
    day: v.getUTCDate(),
    hour: v.getUTCHours(),
    minute: v.getUTCMinutes(),
    weekday: v.getUTCDay(),
  };
}

/** Ngày hiện tại ở VN, dạng YYYY-MM-DD. */
export function todayVn(now: Date = new Date()): string {
  const p = vnParts(now);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Cộng `days` ngày vào chuỗi YYYY-MM-DD. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** Các giờ chọn được cho một ngày: hôm nay thì bỏ giờ đã qua (và đúng bây giờ). */
export function slotsFor(date: string, now: Date = new Date()): string[] {
  if (date !== todayVn(now)) return SLOTS;
  const p = vnParts(now);
  const nowMinutes = p.hour * 60 + p.minute;
  return SLOTS.filter((s) => {
    const [h, m] = s.split(':').map(Number);
    return h * 60 + m > nowMinutes;
  });
}

/** Ghép ngày (YYYY-MM-DD) và giờ (HH:mm) thành ISO có +07:00. */
export function toVnIso(date: string, time: string): string {
  return `${date}T${time}:00${VN_OFFSET}`;
}

const WEEKDAYS = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];

/** "Thứ 7 23/11/2026, 09:30" theo giờ VN. */
export function formatVnDateTime(iso: string): string {
  const p = vnParts(new Date(iso));
  return `${WEEKDAYS[p.weekday]} ${pad(p.day)}/${pad(p.month)}/${p.year}, ${pad(p.hour)}:${pad(p.minute)}`;
}
