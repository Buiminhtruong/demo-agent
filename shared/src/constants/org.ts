import type { Role } from './roles';

/** Loại cơ sở: trụ sở (本社), văn phòng khu vực, cơ sở chăm sóc. Trùng enum FacilityType của Prisma. */
export const FACILITY_TYPES = ['headquarters', 'area_office', 'care'] as const;
export type FacilityType = (typeof FACILITY_TYPES)[number];

export const FACILITY_STATUSES = ['active', 'closed'] as const;
export type FacilityStatus = (typeof FACILITY_STATUSES)[number];

export const USER_STATUSES = ['active', 'locked', 'retired'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract'] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

/** Vai trò quản trị: bắt buộc có email (DB cũng chặn bằng CHECK). */
export const ADMIN_ROLES: readonly Role[] = ['hq_admin', 'area_admin', 'facility_manager'];

export function isAdminRole(role: Role): boolean {
  return ADMIN_ROLES.includes(role);
}
