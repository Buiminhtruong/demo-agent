import { Injectable } from '@nestjs/common';
import {
  EffectivePermissions,
  EffectiveScope,
  PERMISSION_ACTIONS,
  PERMISSION_MATRIX,
  PermissionAction,
  PermissionScope,
} from '@shisetsu/shared';
import { PrismaService } from '../common/prisma/prisma.service';
import { isLockDateReached } from '../common/time/tokyo-date';
import type { AuthUser, PermissionTarget } from './current-user';
import { SettingsService } from './settings.service';

@Injectable()
export class PermissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Whether `user` may do `action` on `target`.
   * Region/facility scope with no scope info on the target → denied (never allowed by default).
   * `target` (facilityId / regionId of the object) is REQUIRED; to check "has this permission
   * somewhere" use `hasAction()`. Missing target (from JS) / unknown role / unknown scope → false.
   */
  async can(user: AuthUser, action: PermissionAction, target: PermissionTarget): Promise<boolean> {
    if (!target) return false;
    const scope = this.scopeOf(user, action);
    switch (scope) {
      case 'all':
        return true;
      case 'none':
        return false;
      case 'region':
        return this.inUserRegion(user, target);
      case 'facility':
        return target.facilityId !== undefined && target.facilityId === user.facilityId;
      case 'toggle':
        if (target.facilityId !== user.facilityId) return false;
        return this.settings.getStaffCanCreateGroup();
      default:
        return false;
    }
  }

  /**
   * Has `action` in at least one scope (used by the guard). Explicit allow list:
   * all/region/facility → true; toggle → the switch; anything else (none, unknown, undefined) → false.
   */
  async hasAction(user: AuthUser, action: PermissionAction): Promise<boolean> {
    const scope = this.scopeOf(user, action);
    switch (scope) {
      case 'all':
      case 'region':
      case 'facility':
        return true;
      case 'toggle':
        return this.settings.getStaffCanCreateGroup();
      default:
        return false;
    }
  }

  /** Matrix cell; action/role not in the matrix → undefined (treated as no permission). */
  private scopeOf(user: AuthUser, action: PermissionAction): PermissionScope | undefined {
    const row = PERMISSION_MATRIX[action] as
      (typeof PERMISSION_MATRIX)[PermissionAction] | undefined;
    return row?.[user.role];
  }

  /** Effective scope per action (toggle → facility / none from the current switch). */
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
   * Loads a user as AuthUser; missing, `status` ≠ active (locked/retired), or `lockDate` today or
   * earlier in Japan time (Asia/Tokyo) → null.
   * The session resolver uses this so that a locked user gets 401 on the next request.
   * `passwordChangeRequired` comes along for PasswordChangeGuard.
   */
  async loadAuthUser(userId: string): Promise<AuthUser | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        facilityId: true,
        status: true,
        lockDate: true,
        passwordChangeRequired: true,
        facility: { select: { regionId: true } },
      },
    });
    if (!user || user.status !== 'active') return null;
    if (isLockDateReached(user.lockDate)) return null;
    return {
      id: user.id,
      role: user.role,
      facilityId: user.facilityId,
      regionId: user.facility.regionId,
      passwordChangeRequired: user.passwordChangeRequired,
    };
  }

  /** Every scope field present on the target must match the user's region; none present → false. */
  private async inUserRegion(user: AuthUser, target: PermissionTarget): Promise<boolean> {
    if (!user.regionId) return false;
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
