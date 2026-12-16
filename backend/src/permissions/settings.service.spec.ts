import type { PrismaService } from '../common/prisma/prisma.service';
import type { AuthUser } from './current-user';
import { SettingsService } from './settings.service';

const hq: AuthUser = { id: 'u-hq', role: 'hq_admin', facilityId: 'hq-fac', regionId: null };

function setup(row: unknown) {
  const findUnique = jest.fn().mockResolvedValue(row);
  const upsert = jest.fn().mockResolvedValue({});
  const prisma = { appSetting: { findUnique, upsert } } as unknown as PrismaService;
  return { service: new SettingsService(prisma), findUnique, upsert };
}

describe('SettingsService.getStaffCanCreateGroup', () => {
  it('chưa có dòng → false (mặc định TẮT)', async () => {
    const { service, findUnique } = setup(null);
    expect(await service.getStaffCanCreateGroup()).toBe(false);
    expect(findUnique).toHaveBeenCalledWith({ where: { key: 'staff_can_create_group' } });
  });

  it.each([true, false])('dòng { enabled: %s } → %s', async (enabled) => {
    const { service } = setup({ key: 'staff_can_create_group', value: { enabled } });
    expect(await service.getStaffCanCreateGroup()).toBe(enabled);
  });

  it.each([
    ['chuỗi "true"', { enabled: 'true' }],
    ['số 1', { enabled: 1 }],
    ['true trần', true],
  ])('giá trị hỏng trong DB (%s) → false (an toàn: coi như tắt)', async (_label, value) => {
    const { service } = setup({ key: 'staff_can_create_group', value });
    expect(await service.getStaffCanCreateGroup()).toBe(false);
  });

  it('đọc DB mỗi lần gọi (không cache)', async () => {
    const { service, findUnique } = setup(null);
    await service.getStaffCanCreateGroup();
    await service.getStaffCanCreateGroup();
    expect(findUnique).toHaveBeenCalledTimes(2);
  });
});

describe('SettingsService.setStaffCanCreateGroup', () => {
  it('upsert { enabled } kèm người đổi, trả giá trị mới', async () => {
    const { service, upsert } = setup(null);
    expect(await service.setStaffCanCreateGroup(true, hq)).toBe(true);
    expect(upsert).toHaveBeenCalledWith({
      where: { key: 'staff_can_create_group' },
      create: { key: 'staff_can_create_group', value: { enabled: true }, updatedById: 'u-hq' },
      update: { value: { enabled: true }, updatedById: 'u-hq' },
    });
  });
});
