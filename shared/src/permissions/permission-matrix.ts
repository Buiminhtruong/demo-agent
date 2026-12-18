import { z } from 'zod';
import type { Role } from '../constants/roles';

/**
 * 9 quyền theo bảng quyền kế hoạch C4 / màn A-06 (thứ tự hiển thị).
 * Nhãn hiển thị nằm ở `frontend/src/i18n/locales/ja.json` (`permissions.actions.<tên quyền, '.' → '_'>`).
 */
export const PERMISSION_ACTIONS = [
  'chat.use',
  'group.create_facility',
  'group.create_cross_facility',
  'board.post_own_facility',
  'board.post_wide',
  'account.manage',
  'content.delete_others',
  'system.manage',
  'audit.view',
] as const;

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

/**
 * - `all`: toàn bộ
 * - `region`: trong khu vực phụ trách
 * - `facility`: trong cơ sở mình
 * - `none`: không có quyền
 * - `toggle`: chỉ khi công tắc "cho phép nhân viên tạo nhóm" bật, phạm vi cơ sở mình
 */
export const PERMISSION_SCOPES = ['all', 'region', 'facility', 'none', 'toggle'] as const;
export type PermissionScope = (typeof PERMISSION_SCOPES)[number];

/** Phạm vi thực tế của một người (toggle đã đổi thành `facility` hoặc `none` theo công tắc). */
export type EffectiveScope = Exclude<PermissionScope, 'toggle'>;
export type EffectivePermissions = Record<PermissionAction, EffectiveScope>;

type Row = Readonly<Record<Role, PermissionScope>>;

const row = (
  hq_admin: PermissionScope,
  area_admin: PermissionScope,
  facility_manager: PermissionScope,
  staff: PermissionScope,
): Row => Object.freeze({ hq_admin, area_admin, facility_manager, staff });

/** Bảng quyền cố định (một nguồn cho máy chủ và màn A-06). Cột: hq, area, facility_manager, staff. */
export const PERMISSION_MATRIX: Readonly<Record<PermissionAction, Row>> = Object.freeze({
  'chat.use': row('all', 'all', 'all', 'all'),
  'group.create_facility': row('all', 'region', 'facility', 'toggle'),
  'group.create_cross_facility': row('all', 'region', 'none', 'none'),
  'board.post_own_facility': row('all', 'region', 'facility', 'none'),
  'board.post_wide': row('all', 'region', 'none', 'none'),
  'account.manage': row('all', 'region', 'facility', 'none'),
  'content.delete_others': row('all', 'region', 'facility', 'none'),
  'system.manage': row('all', 'none', 'none', 'none'),
  'audit.view': row('all', 'region', 'none', 'none'),
});

/** Khóa trong bảng app_settings. */
export const SETTING_KEYS = {
  staffCanCreateGroup: 'staff_can_create_group',
  loginMaxAttempts: 'login_max_attempts',
  /** `{ enabled }`: roles other than staff must enter an emailed code (A-09). */
  twoFactorAdminRequired: 'two_factor_admin_required',
  /** `{ enabled }`: every staff member must enter an emailed code (A-09). */
  twoFactorStaffRequired: 'two_factor_staff_required',
} as const;

/** Two-step verification for admins when no setting row exists: ON. */
export const DEFAULT_TWO_FACTOR_ADMIN_REQUIRED = true;
/** Two-step verification for all staff when no setting row exists: OFF. */
export const DEFAULT_TWO_FACTOR_STAFF_REQUIRED = false;

/** Failed logins in a row before the account is locked, when no setting row exists. */
export const DEFAULT_LOGIN_MAX_ATTEMPTS = 5;

/** Value stored in app_settings for `login_max_attempts`: `{ value: int 3..10 }`. */
export const loginMaxAttemptsSettingSchema = z
  .object({ value: z.number().int().min(3).max(10) })
  .strict();
export type LoginMaxAttemptsSetting = z.output<typeof loginMaxAttemptsSettingSchema>;

/** Body đổi công tắc / giá trị lưu trong app_settings: đúng `{ enabled: boolean }`. */
export const staffGroupSettingSchema = z.object({ enabled: z.boolean() }).strict();
export type StaffGroupSetting = z.output<typeof staffGroupSettingSchema>;
