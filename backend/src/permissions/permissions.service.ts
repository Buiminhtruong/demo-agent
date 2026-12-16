import { Injectable } from '@nestjs/common';
import {
  EffectivePermissions,
  EffectiveScope,
  PERMISSION_ACTIONS,
  PERMISSION_MATRIX,
  PermissionAction,
} from '@shisetsu/shared';
import { PrismaService } from '../common/prisma/prisma.service';
import type { AuthUser, PermissionTarget } from './current-user';
import { SettingsService } from './settings.service';

@Injectable()
export class PermissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Người dùng có được làm `action` trên đối tượng `target` không.
   * Phạm vi region/facility mà thiếu thông tin phạm vi của đối tượng → từ chối (không mặc định cho qua).
   */
  async can(user: AuthUser, action: PermissionAction, target?: PermissionTarget): Promise<boolean> {
    const scope = PERMISSION_MATRIX[action][user.role];
    switch (scope) {
      case 'all':
        return true;
      case 'none':
        return false;
      case 'region':
        return this.inUserRegion(user, target);
      case 'facility':
        return target?.facilityId !== undefined && target.facilityId === user.facilityId;
      case 'toggle':
        if (target !== undefined && target.facilityId !== user.facilityId) return false;
        return this.settings.getStaffCanCreateGroup();
    }
  }

  /** Có quyền `action` ở ít nhất một phạm vi (guard dùng). Toggle → đọc công tắc. */
  async hasAction(user: AuthUser, action: PermissionAction): Promise<boolean> {
    const scope = PERMISSION_MATRIX[action][user.role];
    if (scope === 'none') return false;
    if (scope === 'toggle') return this.settings.getStaffCanCreateGroup();
    return true;
  }

  /** Phạm vi thực tế từng quyền (toggle → facility / none theo công tắc hiện tại). */
  async effectiveFor(user: AuthUser): Promise<EffectivePermissions> {
    const needsSwitch = PERMISSION_ACTIONS.some(
      (a) => PERMISSION_MATRIX[a][user.role] === 'toggle',
    );
    const switchOn = needsSwitch ? await this.settings.getStaffCanCreateGroup() : false;
    const result = {} as EffectivePermissions;
    for (const action of PERMISSION_ACTIONS) {
      const scope = PERMISSION_MATRIX[action][user.role];
      result[action] = (
        scope === 'toggle' ? (switchOn ? 'facility' : 'none') : scope
      ) as EffectiveScope;
    }
    return result;
  }

  /**
   * Tải người dùng thành AuthUser; không tồn tại hoặc `status` ≠ active (bị khóa/nghỉ) → null.
   * Resolver đăng nhập (#22228) dùng hàm này để người bị khóa nhận 401.
   */
  async loadAuthUser(userId: string): Promise<AuthUser | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        facilityId: true,
        status: true,
        facility: { select: { regionId: true } },
      },
    });
    if (!user || user.status !== 'active') return null;
    return {
      id: user.id,
      role: user.role,
      facilityId: user.facilityId,
      regionId: user.facility.regionId,
    };
  }

  /** Mọi thông tin phạm vi có trong target phải trùng khu vực của user; không có thông tin → false. */
  private async inUserRegion(user: AuthUser, target?: PermissionTarget): Promise<boolean> {
    if (!user.regionId || !target) return false;
    const hasFacility = target.facilityId !== undefined;
    const hasRegion = target.regionId !== undefined;
    if (!hasFacility && !hasRegion) return false;
    if (hasRegion && target.regionId !== user.regionId) return false;
    if (hasFacility) {
      const facility = await this.prisma.facility.findUnique({
        where: { id: target.facilityId },
        select: { regionId: true },
      });
      if (!facility || facility.regionId !== user.regionId) return false;
    }
    return true;
  }
}
