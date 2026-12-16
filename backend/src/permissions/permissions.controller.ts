import { BadRequestException, Body, Controller, Get, Put } from '@nestjs/common';
import {
  EffectivePermissions,
  PERMISSION_LABELS_JA,
  PERMISSION_MATRIX,
  ROLES,
  Role,
  staffGroupSettingSchema,
} from '@shisetsu/shared';
import type { AuthUser } from './current-user';
import { CurrentUser, RequirePermission } from './decorators';
import { PermissionsService } from './permissions.service';
import { SettingsService } from './settings.service';

@Controller()
export class PermissionsController {
  constructor(
    private readonly permissions: PermissionsService,
    private readonly settings: SettingsService,
  ) {}

  /** Quyền thực tế của người đang gọi (app dùng để ẩn/hiện chức năng). */
  @Get('me/permissions')
  async mine(
    @CurrentUser() user: AuthUser,
  ): Promise<{ role: Role; permissions: EffectivePermissions }> {
    return { role: user.role, permissions: await this.permissions.effectiveFor(user) };
  }

  /** Màn A-06: bảng quyền + trạng thái công tắc (3 vai trò quản trị). */
  @Get('admin/permissions')
  @RequirePermission('account.manage')
  async matrix() {
    return {
      matrix: PERMISSION_MATRIX,
      labels: PERMISSION_LABELS_JA,
      roles: ROLES,
      settings: { staffCanCreateGroup: await this.settings.getStaffCanCreateGroup() },
    };
  }

  /** Đổi công tắc "cho phép nhân viên tạo nhóm" (chỉ hq_admin). */
  @Put('admin/settings/staff-group-creation')
  @RequirePermission('system.manage')
  async setStaffGroupCreation(
    @Body() body: unknown,
    @CurrentUser() user: AuthUser,
  ): Promise<{ staffCanCreateGroup: boolean }> {
    const parsed = staffGroupSettingSchema.safeParse(body);
    if (!parsed.success) {
      const fields = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'} (${i.code})`);
      throw new BadRequestException(`Invalid fields: ${fields.join(', ')}`);
    }
    const enabled = await this.settings.setStaffCanCreateGroup(parsed.data.enabled, user);
    return { staffCanCreateGroup: enabled };
  }
}
