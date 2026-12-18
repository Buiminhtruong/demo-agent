import { Injectable } from '@nestjs/common';
import {
  DEFAULT_LOGIN_MAX_ATTEMPTS,
  DEFAULT_TWO_FACTOR_ADMIN_REQUIRED,
  DEFAULT_TWO_FACTOR_STAFF_REQUIRED,
  loginMaxAttemptsSettingSchema,
  SETTING_KEYS,
  staffGroupSettingSchema,
} from '@shisetsu/shared';
import { PrismaService } from '../common/prisma/prisma.service';
import type { AuthUser } from './current-user';

/** Who must enter an emailed code (A-09 switches). */
export interface TwoFactorPolicy {
  /** Roles other than staff. */
  adminRequired: boolean;
  /** Every staff member. */
  staffRequired: boolean;
}

/** Cài đặt hệ thống trong bảng app_settings. Đọc DB mỗi lần (không cache) để đổi là có tác dụng ngay. */
@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Không có dòng hoặc giá trị hỏng → false (mặc định TẮT). */
  async getStaffCanCreateGroup(): Promise<boolean> {
    const row = await this.prisma.appSetting.findUnique({
      where: { key: SETTING_KEYS.staffCanCreateGroup },
    });
    if (!row) return false;
    const parsed = staffGroupSettingSchema.safeParse(row.value);
    return parsed.success ? parsed.data.enabled : false;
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

  /** TODO: ghi nhật ký kiểm toán khi có bảng audit_logs (ticket sau). */
  async setStaffCanCreateGroup(enabled: boolean, by: AuthUser): Promise<boolean> {
    const key = SETTING_KEYS.staffCanCreateGroup;
    const value = { enabled };
    await this.prisma.appSetting.upsert({
      where: { key },
      create: { key, value, updatedById: by.id },
      update: { value, updatedById: by.id },
    });
    return enabled;
  }
}
