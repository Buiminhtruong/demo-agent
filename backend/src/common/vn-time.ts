// Giờ Việt Nam (Asia/Ho_Chi_Minh) = UTC+7, không có giờ mùa hè, nên tính bằng
// cộng 7 giờ là đủ — không phụ thuộc múi giờ của máy chủ.
export const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

export const SLOT_FIRST_MINUTE = 7 * 60; // 07:00
export const SLOT_LAST_MINUTE = 21 * 60; // 21:00
export const SLOT_STEP_MINUTES = 30;

export const SLOT_MESSAGE =
  'Giờ hẹn phải từ 7:00 đến 21:00, cách 30 phút, ở tương lai';

// Phút trong ngày theo giờ VN (0..1439).
export function vnMinuteOfDay(at: Date): number {
  const vn = new Date(at.getTime() + VN_OFFSET_MS);
  return vn.getUTCHours() * 60 + vn.getUTCMinutes();
}

// Slot hẹn hợp lệ: ở tương lai (sau `now`), đúng phút 0 hoặc 30, giây/mili-giây
// bằng 0, giờ VN trong [07:00, 21:00].
export function isValidSlot(at: Date, now: Date): boolean {
  const t = at.getTime();
  if (Number.isNaN(t)) return false;
  if (t <= now.getTime()) return false;
  if (t % (SLOT_STEP_MINUTES * 60 * 1000) !== 0) return false;
  const minute = vnMinuteOfDay(at);
  return minute >= SLOT_FIRST_MINUTE && minute <= SLOT_LAST_MINUTE;
}

// Chỉ nhận ISO 8601 đủ ngày + giờ + múi giờ (Z hoặc ±hh:mm). Thiếu múi giờ thì
// từ chối, vì JS sẽ hiểu theo giờ máy chủ.
const ISO_WITH_OFFSET =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export function parseIsoDateTime(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const m = ISO_WITH_OFFSET.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  // Kiểm ngày/giờ có thật (Date tự "tràn" 30/02 thành 02/03).
  const local = new Date(
    Date.UTC(+y, +mo - 1, +d, +h, +mi, s === undefined ? 0 : +s),
  );
  if (
    local.getUTCFullYear() !== +y ||
    local.getUTCMonth() !== +mo - 1 ||
    local.getUTCDate() !== +d ||
    local.getUTCHours() !== +h ||
    local.getUTCMinutes() !== +mi
  ) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
