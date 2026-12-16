import { Injectable } from '@nestjs/common';
import { SETTING_KEYS, staffGroupSettingSchema } from '@shisetsu/shared';
import { PrismaService } from '../common/prisma/prisma.service';
import type { AuthUser } from './current-user';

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
