import { BadRequestException, Body, Controller, Get, Put, Req } from '@nestjs/common';
import {
  EffectivePermissions,
  PERMISSION_MATRIX,
  ROLES,
  Role,
  staffGroupSettingSchema,
} from '@shisetsu/shared';
import type { Request } from 'express';
import { requestContextOf } from '../auth/auth.controller';
import { deviceOf } from '../auth/auth.service';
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

  /** Effective permissions of the caller (the app uses them to show or hide features). */
  @Get('me/permissions')
  async mine(
    @CurrentUser() user: AuthUser,
  ): Promise<{ role: Role; permissions: EffectivePermissions }> {
    return { role: user.role, permissions: await this.permissions.effectiveFor(user) };
  }

  /** Screen A-06: permission matrix + switch state (3 admin roles). Labels come from ja.json in the frontend. */
  @Get('admin/permissions')
  @RequirePermission('account.manage')
  async matrix() {
    return {
      matrix: PERMISSION_MATRIX,
      roles: ROLES,
      settings: { staffCanCreateGroup: await this.settings.getStaffCanCreateGroup() },
    };
  }

  /** Changes the "staff may create groups" switch (hq_admin only); the change is audit-logged. */
  @Put('admin/settings/staff-group-creation')
  @RequirePermission('system.manage')
  async setStaffGroupCreation(
    @Body() body: unknown,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ): Promise<{ staffCanCreateGroup: boolean }> {
    const parsed = staffGroupSettingSchema.safeParse(body);
    if (!parsed.success) {
      const fields = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'} (${i.code})`);
      throw new BadRequestException(`Invalid fields: ${fields.join(', ')}`);
    }
    const ctx = requestContextOf(req);
    const enabled = await this.settings.setStaffCanCreateGroup(parsed.data.enabled, user, {
      ip: ctx.ip,
      device: deviceOf(undefined, ctx.userAgent),
    });
    return { staffCanCreateGroup: enabled };
  }
}
