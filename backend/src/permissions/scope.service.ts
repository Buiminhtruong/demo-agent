import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PERMISSION_MATRIX, PermissionAction, PermissionScope } from '@shisetsu/shared';
import type { AuthUser, PermissionTarget } from './current-user';
import { PermissionsService } from './permissions.service';
import { SettingsService } from './settings.service';

/**
 * Phạm vi khu vực / cơ sở dùng chung cho mọi đối tượng gắn với một cơ sở (nhân viên, nhóm, bài...).
 * - `facilityWhere`: bộ lọc Prisma cho DANH SÁCH (lọc ở câu truy vấn).
 * - `assertCan`: kiểm MỘT đối tượng theo `facilityId` của nó; không có quyền → 403, ngoài phạm vi → 404.
 */
@Injectable()
export class ScopeService {
  constructor(
    private readonly permissions: PermissionsService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Bộ lọc cơ sở mà `user` được làm `action`. `null` = không có quyền này ở đâu cả (gọi bên ngoài
   * trả 403). Từ chối mặc định: vai trò/quyền/phạm vi lạ, `region` mà user không có khu vực,
   * `facility` mà thiếu cơ sở → null (không bao giờ thành "mọi cơ sở").
   */
  async facilityWhere(
    user: AuthUser,
    action: PermissionAction,
  ): Promise<Prisma.FacilityWhereInput | null> {
    switch (this.scopeOf(user, action)) {
      case 'all':
        return {};
      case 'region':
        return user.regionId ? { regionId: user.regionId } : null;
      case 'facility':
        return user.facilityId ? { id: user.facilityId } : null;
      case 'toggle':
        if (!user.facilityId) return null;
        return (await this.settings.getStaffCanCreateGroup()) ? { id: user.facilityId } : null;
      default:
        return null;
    }
  }

  /**
   * Kiểm một đối tượng:
   * - không có quyền `action` ở bất kỳ phạm vi nào (vd staff xóa bài người khác, công tắc tắt) →
   *   403 FORBIDDEN;
   * - có quyền nhưng đối tượng ngoài phạm vi → 404 NOT_FOUND (không lộ là đối tượng có tồn tại).
   */
  async assertCan(
    user: AuthUser,
    action: PermissionAction,
    target: PermissionTarget,
  ): Promise<void> {
    if (!(await this.permissions.hasAction(user, action))) {
      throw new ForbiddenException('Permission denied');
    }
    if (!(await this.permissions.can(user, action, target))) {
      throw new NotFoundException('Not found');
    }
  }

  /** Ô bảng quyền (chỉ thuộc tính riêng, tránh khóa kiểu `constructor`); không có → undefined. */
  private scopeOf(user: AuthUser, action: PermissionAction): PermissionScope | undefined {
    const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
    if (!own(PERMISSION_MATRIX, action)) return undefined;
    const row = PERMISSION_MATRIX[action];
    return own(row, user.role) ? row[user.role] : undefined;
  }
}
