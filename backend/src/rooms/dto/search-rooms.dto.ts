import { BadRequestException } from '@nestjs/common';
import { RoomStatus } from '../room.entity';
import { RoomDto } from './room.dto';

export const SEARCH_PAGE_SIZE = 12;
export const SEARCH_SORTS = ['newest', 'price_asc', 'price_desc'] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];
export const KEYWORD_MAX = 100;

export const SEARCH_MESSAGES = {
  price: 'Giá không hợp lệ',
  area: 'Diện tích không hợp lệ',
  priceRange: 'Khoảng giá không hợp lệ',
  areaRange: 'Khoảng diện tích không hợp lệ',
  page: 'Trang không hợp lệ',
  sort: 'Cách sắp xếp không hợp lệ',
  province: 'Tỉnh/thành không hợp lệ',
  district: 'Quận/huyện không thuộc tỉnh/thành đã chọn',
  keyword: 'Từ khoá không hợp lệ',
  keywordTooLong: `Từ khoá tối đa ${KEYWORD_MAX} ký tự`,
} as const;

// Cột giá/diện tích là integer của PostgreSQL: số lớn hơn sẽ làm truy vấn lỗi.
const MAX_INT = 2_147_483_647;
// Trang tối đa 9 chữ số: offset vẫn nằm trong phạm vi an toàn.
const PAGE_DIGITS = 9;

export interface SearchRoomsQuery {
  provinceCode?: string;
  districtCode?: string;
  priceMin?: number;
  priceMax?: number;
  areaMin?: number;
  areaMax?: number;
  q?: string;
  sort: SearchSort;
  page: number;
}

export interface RoomCardDto {
  id: number;
  title: string;
  price: number;
  area: number;
  districtName: string;
  provinceName: string;
  coverUrl: string | null;
}

export interface SearchRoomsResult {
  items: RoomCardDto[];
  total: number;
  page: number;
  pageSize: number;
}

export type RoomDetailDto = Omit<RoomDto, 'hiddenByOwner' | 'hiddenByAdmin'> & {
  status: RoomStatus;
  ownerName: string;
  canBook: boolean;
};

// Chuỗi đã trim; không gửi hoặc rỗng → undefined; không phải chuỗi (vd tham số
// lặp lại thành mảng) → 400 với `message`.
function text(value: unknown, message: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new BadRequestException(message);
  // PostgreSQL không nhận ký tự rỗng (\u0000) trong chuỗi → báo 400 thay vì để truy vấn lỗi 500.
  if (value.includes('\u0000')) throw new BadRequestException(message);
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

// Số nguyên không âm (chỉ chữ số thập phân), không vượt MAX_INT.
function nonNegativeInt(value: unknown, message: string): number | undefined {
  const raw = text(value, message);
  if (raw === undefined) return undefined;
  if (!/^\d{1,10}$/.test(raw)) throw new BadRequestException(message);
  const n = Number(raw);
  if (n > MAX_INT) throw new BadRequestException(message);
  return n;
}

function range(
  min: number | undefined,
  max: number | undefined,
  message: string,
): void {
  if (min !== undefined && max !== undefined && min > max) {
    throw new BadRequestException(message);
  }
}

// Đọc tham số tìm kiếm từ query string (giá trị luôn là chuỗi). Lỗi → 400 với
// thông báo tiếng Việt. Kiểm quận có thuộc tỉnh không cần DB nên ở service.
export function parseSearchQuery(raw: Record<string, unknown>): SearchRoomsQuery {
  const provinceCode = text(raw.provinceCode, SEARCH_MESSAGES.province);
  const districtCode = text(raw.districtCode, SEARCH_MESSAGES.district);
  if (districtCode !== undefined && provinceCode === undefined) {
    throw new BadRequestException(SEARCH_MESSAGES.district);
  }

  const priceMin = nonNegativeInt(raw.priceMin, SEARCH_MESSAGES.price);
  const priceMax = nonNegativeInt(raw.priceMax, SEARCH_MESSAGES.price);
  range(priceMin, priceMax, SEARCH_MESSAGES.priceRange);

  const areaMin = nonNegativeInt(raw.areaMin, SEARCH_MESSAGES.area);
  const areaMax = nonNegativeInt(raw.areaMax, SEARCH_MESSAGES.area);
  range(areaMin, areaMax, SEARCH_MESSAGES.areaRange);

  const q = text(raw.q, SEARCH_MESSAGES.keyword);
  if (q !== undefined && q.length > KEYWORD_MAX) {
    throw new BadRequestException(SEARCH_MESSAGES.keywordTooLong);
  }

  const sortRaw = text(raw.sort, SEARCH_MESSAGES.sort) ?? 'newest';
  if (!(SEARCH_SORTS as readonly string[]).includes(sortRaw)) {
    throw new BadRequestException(SEARCH_MESSAGES.sort);
  }

  const pageRaw = text(raw.page, SEARCH_MESSAGES.page);
  let page = 1;
  if (pageRaw !== undefined) {
    if (!new RegExp(`^\\d{1,${PAGE_DIGITS}}$`).test(pageRaw)) {
      throw new BadRequestException(SEARCH_MESSAGES.page);
    }
    page = Number(pageRaw);
    if (page < 1) throw new BadRequestException(SEARCH_MESSAGES.page);
  }

  const result: SearchRoomsQuery = { sort: sortRaw as SearchSort, page };
  const optional = { provinceCode, districtCode, priceMin, priceMax, areaMin, areaMax, q };
  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) (result as unknown as Record<string, unknown>)[key] = value;
  }
  return result;
}

// Escape ký tự đặc biệt của LIKE/ILIKE (dùng kèm ESCAPE '\').
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}
