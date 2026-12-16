import { z } from 'zod';
import type { Role } from '../constants/roles';

/** 9 quyền theo bảng quyền kế hoạch C4 / màn A-06 (thứ tự hiển thị). */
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

/** Nhãn tiếng Nhật cho màn A-06. */
export const PERMISSION_LABELS_JA: Readonly<Record<PermissionAction, string>> = Object.freeze({
  'chat.use': 'チャット',
  'group.create_facility': '施設内グループ作成',
  'group.create_cross_facility': '施設横断グループ作成',
  'board.post_own_facility': '自施設の掲示板投稿',
  'board.post_wide': '全体・エリア掲示板投稿',
  'account.manage': 'アカウント追加・ロック',
  'content.delete_others': '他人のグループ・投稿削除',
  'system.manage': 'CSV登録・保存/セキュリティ設定',
  'audit.view': 'ログ閲覧',
});

/** Khóa trong bảng app_settings. */
export const SETTING_KEYS = { staffCanCreateGroup: 'staff_can_create_group' } as const;

/** Body đổi công tắc / giá trị lưu trong app_settings: đúng `{ enabled: boolean }`. */
export const staffGroupSettingSchema = z.object({ enabled: z.boolean() }).strict();
export type StaffGroupSetting = z.output<typeof staffGroupSettingSchema>;
