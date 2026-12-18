import { Injectable } from '@nestjs/common';
import {
  DEFAULT_LOGIN_MAX_ATTEMPTS,
  DEFAULT_TWO_FACTOR_ADMIN_REQUIRED,
  DEFAULT_TWO_FACTOR_STAFF_REQUIRED,
  loginMaxAttemptsSettingSchema,
  SETTING_KEYS,
  staffGroupSettingSchema,
} from '@shisetsu/shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../common/prisma/prisma.service';
import type { AuthUser } from './current-user';

/** Who must enter an emailed code (A-09 switches). */
export interface TwoFactorPolicy {
  /** Roles other than staff. */
  adminRequired: boolean;
  /** Every staff member. */
  staffRequired: boolean;
}

/** Request facts written to the audit row of a settings change. */
export interface AuditRequestInfo {
  ip: string | null;
  device: string | null;
}

/** No row or an invalid value → false (default OFF). */
function staffGroupEnabled(row: { value: unknown } | null): boolean {
  if (!row) return false;
  const parsed = staffGroupSettingSchema.safeParse(row.value);
  return parsed.success ? parsed.data.enabled : false;
}

/** System settings in app_settings. Read on every call (no cache) so a change applies at once. */
@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** No row or an invalid value → false (default OFF). */
  async getStaffCanCreateGroup(): Promise<boolean> {
    const row = await this.prisma.appSetting.findUnique({
      where: { key: SETTING_KEYS.staffCanCreateGroup },
    });
    return staffGroupEnabled(row);
  }

  /** No row or an invalid value → DEFAULT_LOGIN_MAX_ATTEMPTS. Read on every call so a change applies at once. */
  async getLoginMaxAttempts(): Promise<number> {
    const row = await this.prisma.appSetting.findUnique({
      where: { key: SETTING_KEYS.loginMaxAttempts },
    });
    if (!row) return DEFAULT_LOGIN_MAX_ATTEMPTS;
    const parsed = loginMaxAttemptsSettingSchema.safeParse(row.value);
    return parsed.success ? parsed.data.value : DEFAULT_LOGIN_MAX_ATTEMPTS;
  }

  /**
   * Both two-step switches in one query; a missing or invalid row → that switch's default
   * (admins ON, staff OFF). Read on every call so a change applies at once.
   */
  async getTwoFactorPolicy(): Promise<TwoFactorPolicy> {
    const rows = await this.prisma.appSetting.findMany({
      where: {
        key: { in: [SETTING_KEYS.twoFactorAdminRequired, SETTING_KEYS.twoFactorStaffRequired] },
      },
    });
    const read = (key: string, fallback: boolean): boolean => {
      const row = rows.find((r) => r.key === key);
      if (!row) return fallback;
      const parsed = staffGroupSettingSchema.safeParse(row.value);
      return parsed.success ? parsed.data.enabled : fallback;
    };
    return {
      adminRequired: read(SETTING_KEYS.twoFactorAdminRequired, DEFAULT_TWO_FACTOR_ADMIN_REQUIRED),
      staffRequired: read(SETTING_KEYS.twoFactorStaffRequired, DEFAULT_TWO_FACTOR_STAFF_REQUIRED),
    };
  }

  /** Writes the switch and a `setting_changed` audit row (old/new value) in one transaction. */
  async setStaffCanCreateGroup(
    enabled: boolean,
    by: AuthUser,
    ctx: AuditRequestInfo,
  ): Promise<boolean> {
    const key = SETTING_KEYS.staffCanCreateGroup;
    const value = { enabled };
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.appSetting.findUnique({ where: { key } });
      await tx.appSetting.upsert({
        where: { key },
        create: { key, value, updatedById: by.id },
        update: { value, updatedById: by.id },
      });
      await this.audit.record(
        {
          action: 'setting_changed',
          actorUserId: by.id,
          facilityId: by.facilityId,
          ip: ctx.ip,
          device: ctx.device,
          details: { setting: key, oldValue: staffGroupEnabled(before), newValue: enabled },
        },
        tx,
      );
    });
    return enabled;
  }
}
