import { z } from 'zod';
import { USER_STATUSES } from '../constants/org';

/** Số tối đa dòng mỗi trang của danh sách quản trị. */
export const ADMIN_PAGE_SIZE_MAX = 50;

/**
 * Nhận số nguyên dương viết bằng chữ số (giá trị từ query string) → number; giá trị khác giữ nguyên
 * để schema số báo lỗi ('abc', '1.5', '', '1e2', mảng...).
 */
function digitsToNumber(v: unknown): unknown {
  if (typeof v === 'string' && /^\d+$/.test(v)) return Number(v);
  return v;
}

/** Query danh sách nhân viên của màn quản trị (A-03). Thừa trường → lỗi. */
export const adminUserQuerySchema = z
  .object({
    facilityId: z.uuid().optional(),
    status: z.enum(USER_STATUSES).optional(),
    page: z.preprocess(digitsToNumber, z.number().int().min(1)).default(1),
    pageSize: z
      .preprocess(digitsToNumber, z.number().int().min(1).max(ADMIN_PAGE_SIZE_MAX))
      .default(ADMIN_PAGE_SIZE_MAX),
  })
  .strict();

export type AdminUserQuery = z.output<typeof adminUserQuerySchema>;
