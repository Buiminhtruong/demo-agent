import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PERMISSION_ACTIONS } from '@shisetsu/shared';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { AuthUser } from './current-user';
import { PermissionsService } from './permissions.service';
import { ScopeService } from './scope.service';
import type { SettingsService } from './settings.service';

const R1 = 'region-1';
const R2 = 'region-2';
/** Cơ sở giả: id → khu vực (本社 → null). */
const FACILITY_REGION: Record<string, string | null> = {
  'hq-fac': null,
  'ao-r1': R1,
  'care-r1-a': R1,
  'care-r1-b': R1,
  'care-r2': R2,
};

const hq: AuthUser = { id: 'u-hq', role: 'hq_admin', facilityId: 'hq-fac', regionId: null };
const area: AuthUser = { id: 'u-area', role: 'area_admin', facilityId: 'ao-r1', regionId: R1 };
const manager: AuthUser = {
  id: 'u-fac',
  role: 'facility_manager',
  facilityId: 'care-r1-a',
  regionId: R1,
};
const staff: AuthUser = { id: 'u-staff', role: 'staff', facilityId: 'care-r1-a', regionId: R1 };

function setup(switchOn = false) {
  const getStaffCanCreateGroup = jest.fn(async () => switchOn);
  const settings = { getStaffCanCreateGroup } as unknown as SettingsService;
  const prisma = {
    facility: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        where.id in FACILITY_REGION ? { regionId: FACILITY_REGION[where.id] } : null,
      ),
    },
  } as unknown as PrismaService;
  const permissions = new PermissionsService(prisma, settings);
  return { scope: new ScopeService(permissions, settings), getStaffCanCreateGroup };
}

describe('ScopeService.facilityWhere — account.manage theo 4 vai trò', () => {
  it('hq_admin (all) → {} (mọi cơ sở, kể cả 本社)', async () => {
    expect(await setup().scope.facilityWhere(hq, 'account.manage')).toEqual({});
  });

  it('area_admin (region) → lọc theo khu vực của mình', async () => {
    expect(await setup().scope.facilityWhere(area, 'account.manage')).toEqual({ regionId: R1 });
  });

  it('facility_manager (facility) → chỉ cơ sở của mình', async () => {
    expect(await setup().scope.facilityWhere(manager, 'account.manage')).toEqual({
      id: 'care-r1-a',
    });
  });

  it('staff (none) → null (không có quyền)', async () => {
    expect(await setup().scope.facilityWhere(staff, 'account.manage')).toBeNull();
  });
});

describe('ScopeService.facilityWhere — từ chối mặc định', () => {
  it('area_admin không có khu vực (regionId null) → null, không thành "mọi cơ sở"', async () => {
    const broken: AuthUser = { ...area, regionId: null };
    expect(await setup().scope.facilityWhere(broken, 'account.manage')).toBeNull();
  });

  it('phạm vi facility mà thiếu facilityId → null', async () => {
    const broken = { ...manager, facilityId: '' } as AuthUser;
    expect(await setup().scope.facilityWhere(broken, 'account.manage')).toBeNull();
  });

  it('vai trò lạ → null với mọi quyền', async () => {
    const weird = { ...staff, role: 'super_admin' } as unknown as AuthUser;
    for (const action of PERMISSION_ACTIONS) {
      expect(await setup(true).scope.facilityWhere(weird, action)).toBeNull();
    }
  });

  it('quyền lạ → null', async () => {
    const action = 'account.destroy' as unknown as 'account.manage';
    expect(await setup().scope.facilityWhere(hq, action)).toBeNull();
  });

  it('none của quản trị (system.manage với area_admin / facility_manager) → null', async () => {
    expect(await setup().scope.facilityWhere(area, 'system.manage')).toBeNull();
    expect(await setup().scope.facilityWhere(manager, 'system.manage')).toBeNull();
    expect(await setup().scope.facilityWhere(hq, 'system.manage')).toEqual({});
  });
});

describe('ScopeService.facilityWhere — toggle (staff tạo nhóm)', () => {
  it('công tắc tắt → null', async () => {
    const { scope, getStaffCanCreateGroup } = setup(false);
    expect(await scope.facilityWhere(staff, 'group.create_facility')).toBeNull();
    expect(getStaffCanCreateGroup).toHaveBeenCalledTimes(1);
  });

  it('công tắc bật → chỉ cơ sở mình', async () => {
    expect(await setup(true).scope.facilityWhere(staff, 'group.create_facility')).toEqual({
      id: 'care-r1-a',
    });
  });

  it('vai trò không phải toggle không đọc công tắc', async () => {
    const { scope, getStaffCanCreateGroup } = setup(true);
    await scope.facilityWhere(manager, 'group.create_facility');
    expect(getStaffCanCreateGroup).not.toHaveBeenCalled();
  });
});

describe('ScopeService.assertCan — bộ lọc dùng chung cho nhóm/bài (đầu vào facilityId)', () => {
  it('area_admin: đối tượng ở cơ sở trong khu vực → qua', async () => {
    await expect(
      setup().scope.assertCan(area, 'content.delete_others', { facilityId: 'care-r1-b' }),
    ).resolves.toBeUndefined();
  });

  it.each([
    ['ngoài khu vực', 'care-r2'],
    ['thuộc 本社', 'hq-fac'],
    ['cơ sở không tồn tại', 'khong-co'],
  ])('area_admin: đối tượng %s → 404 NotFound', async (_label, facilityId) => {
    const err = await setup()
      .scope.assertCan(area, 'content.delete_others', { facilityId })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    // message chung: không nhắc tới id/khu vực của đối tượng
    expect((err as NotFoundException).message).not.toContain(facilityId);
  });

  it('facility_manager: cơ sở mình qua; cơ sở khác cùng khu vực → 404', async () => {
    const { scope } = setup();
    await expect(
      scope.assertCan(manager, 'content.delete_others', { facilityId: 'care-r1-a' }),
    ).resolves.toBeUndefined();
    await expect(
      scope.assertCan(manager, 'content.delete_others', { facilityId: 'care-r1-b' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('hq_admin: mọi cơ sở → qua', async () => {
    await expect(
      setup().scope.assertCan(hq, 'content.delete_others', { facilityId: 'care-r2' }),
    ).resolves.toBeUndefined();
  });

  it('không có quyền ở bất kỳ phạm vi nào → 403 Forbidden (không phải 404), kể cả đối tượng cơ sở mình', async () => {
    const { scope } = setup();
    await expect(
      scope.assertCan(staff, 'content.delete_others', { facilityId: 'care-r1-a' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      scope.assertCan(area, 'system.manage', { facilityId: 'care-r1-b' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('toggle: công tắc tắt → 403; bật nhưng cơ sở khác → 404', async () => {
    await expect(
      setup(false).scope.assertCan(staff, 'group.create_facility', { facilityId: 'care-r1-a' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      setup(true).scope.assertCan(staff, 'group.create_facility', { facilityId: 'care-r1-b' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('vai trò lạ → 403', async () => {
    const weird = { ...staff, role: 'super_admin' } as unknown as AuthUser;
    await expect(
      setup().scope.assertCan(weird, 'chat.use', { facilityId: 'care-r1-a' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
