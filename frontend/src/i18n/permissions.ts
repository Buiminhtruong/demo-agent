import type { PermissionAction } from '@shisetsu/shared';
import { t } from './index';

/** Khóa ja.json của nhãn quyền: `t()` tách khóa theo dấu chấm nên '.' trong tên quyền đổi thành '_'. */
export function permissionLabelKey(action: PermissionAction): string {
  return `permissions.actions.${action.replace(/\./g, '_')}`;
}

/** Nhãn tiếng Nhật của một quyền (màn A-06). */
export function permissionLabel(action: PermissionAction): string {
  return t(permissionLabelKey(action));
}
