import { PERMISSION_ACTIONS } from '@shisetsu/shared';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { AuthUser } from './current-user';
import { PermissionsService } from './permissions.service';
import type { SettingsService } from './settings.service';

const R1 = 'region-1';
const R2 = 'region-2';
/** Cơ sở giả: id → khu vực. */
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

function setup(switchValues: boolean[] = [false]) {
  const values = [...switchValues];
  const getStaffCanCreateGroup = jest.fn(async () =>
    values.length > 1 ? (values.shift() as boolean) : values[0],
  );
  const settings = { getStaffCanCreateGroup } as unknown as SettingsService;
  const facilityFindUnique = jest.fn(async ({ where }: { where: { id: string } }) =>
    where.id in FACILITY_REGION ? { regionId: FACILITY_REGION[where.id] } : null,
  );
  const userFindUnique = jest.fn();
  const prisma = {
    facility: { findUnique: facilityFindUnique },
    user: { findUnique: userFindUnique },
  } as unknown as PrismaService;
  return {
    service: new PermissionsService(prisma, settings),
    getStaffCanCreateGroup,
    userFindUnique,
  };
}

describe('PermissionsService.can — phạm vi all / none', () => {
  it('hq_admin ở 本社 (regionId null) vẫn được mọi quyền, kể cả khi đối tượng ở khu vực bất kỳ', async () => {
    const { service } = setup();
    for (const action of PERMISSION_ACTIONS) {
      expect(await service.can(hq, action, { regionId: R2 })).toBe(true);
      expect(await service.can(hq, action, { facilityId: 'care-r2' })).toBe(true);
    }
  });

  it('none → từ chối dù đối tượng ở cơ sở mình', async () => {
    const { service } = setup();
    expect(await service.can(staff, 'account.manage', { facilityId: staff.facilityId })).toBe(
      false,
    );
    expect(await service.can(manager, 'system.manage', { facilityId: manager.facilityId })).toBe(
      false,
    );
    expect(await service.can(area, 'system.manage', { regionId: R1 })).toBe(false);
  });

  it('chat.use: cả 4 vai trò được', async () => {
    const { service } = setup();
    for (const u of [hq, area, manager, staff]) {
      expect(await service.can(u, 'chat.use', { facilityId: 'care-r2' })).toBe(true);
    }
  });
});

describe('PermissionsService.can — area_admin (region)', () => {
  it('tài khoản ở cơ sở trong khu vực mình → được', async () => {
    const { service } = setup();
    expect(await service.can(area, 'account.manage', { facilityId: 'care-r1-b' })).toBe(true);
  });

  it('tài khoản ở cơ sở khu vực khác → từ chối', async () => {
    const { service } = setup();
    expect(await service.can(area, 'account.manage', { facilityId: 'care-r2' })).toBe(false);
  });

  it('đối tượng chỉ có regionId: cùng khu vực được, khác khu vực / 本社 (null) từ chối', async () => {
    const { service } = setup();
    expect(await service.can(area, 'board.post_wide', { regionId: R1 })).toBe(true);
    expect(await service.can(area, 'board.post_wide', { regionId: R2 })).toBe(false);
    expect(await service.can(area, 'board.post_wide', { regionId: null })).toBe(false);
  });

  it('thiếu thông tin phạm vi (target rỗng) → từ chối, không mặc định cho qua', async () => {
    const { service } = setup();
    expect(await service.can(area, 'account.manage', {})).toBe(false);
  });

  it('real can(): target without facilityId and regionId is denied for scoped roles', async () => {
    const { service } = setup([true]);
    expect(await service.can(area, 'account.manage', {})).toBe(false);
    expect(await service.can(area, 'account.manage', { facilityId: undefined })).toBe(false);
    expect(await service.can(manager, 'account.manage', {})).toBe(false);
    expect(await service.can(staff, 'group.create_facility', {})).toBe(false);
  });

  it('target là tham số bắt buộc (kiểm "có ở đâu đó" thì dùng hasAction)', async () => {
    const { service } = setup([true]);
    // @ts-expect-error — gọi can() không có target phải lỗi kiểu
    const call = () => service.can(staff, 'group.create_facility');
    expect(typeof call).toBe('function');
  });

  it('cơ sở không tồn tại → từ chối', async () => {
    const { service } = setup();
    expect(await service.can(area, 'account.manage', { facilityId: 'khong-co' })).toBe(false);
  });

  it('facilityId và regionId mâu thuẫn → từ chối', async () => {
    const { service } = setup();
    expect(await service.can(area, 'account.manage', { facilityId: 'care-r2', regionId: R1 })).toBe(
      false,
    );
  });

  it('area_admin không có khu vực (dữ liệu hỏng) → từ chối', async () => {
    const { service } = setup();
    const broken: AuthUser = { ...area, regionId: null };
    expect(await service.can(broken, 'account.manage', { regionId: null })).toBe(false);
    expect(await service.can(broken, 'account.manage', { facilityId: 'hq-fac' })).toBe(false);
  });
});

describe('PermissionsService.can — facility_manager (facility)', () => {
  it('tài khoản ở cơ sở mình → được', async () => {
    const { service } = setup();
    expect(await service.can(manager, 'account.manage', { facilityId: 'care-r1-a' })).toBe(true);
  });

  it('tài khoản ở cơ sở khác (kể cả cùng khu vực) → từ chối', async () => {
    const { service } = setup();
    expect(await service.can(manager, 'account.manage', { facilityId: 'care-r1-b' })).toBe(false);
    expect(await service.can(manager, 'content.delete_others', { facilityId: 'care-r2' })).toBe(
      false,
    );
  });

  it('thiếu facilityId → từ chối', async () => {
    const { service } = setup();
    expect(await service.can(manager, 'account.manage', {})).toBe(false);
    expect(await service.can(manager, 'account.manage', { regionId: R1 })).toBe(false);
  });

  it('tạo nhóm trong cơ sở mình không phụ thuộc công tắc', async () => {
    const { service, getStaffCanCreateGroup } = setup([false]);
    expect(await service.can(manager, 'group.create_facility', { facilityId: 'care-r1-a' })).toBe(
      true,
    );
    expect(getStaffCanCreateGroup).not.toHaveBeenCalled();
  });
});

describe('PermissionsService.can — staff tạo nhóm (toggle)', () => {
  it('công tắc tắt → từ chối', async () => {
    const { service } = setup([false]);
    expect(await service.can(staff, 'group.create_facility', { facilityId: 'care-r1-a' })).toBe(
      false,
    );
  });

  it('công tắc bật → được trong cơ sở mình, không được ở cơ sở khác', async () => {
    const { service } = setup([true]);
    expect(await service.can(staff, 'group.create_facility', { facilityId: 'care-r1-a' })).toBe(
      true,
    );
    expect(await service.can(staff, 'group.create_facility', {})).toBe(false);
    expect(await service.can(staff, 'group.create_facility', { facilityId: 'care-r1-b' })).toBe(
      false,
    );
    expect(await service.can(staff, 'group.create_facility', { regionId: R1 })).toBe(false);
  });

  it('đọc lại công tắc mỗi lần kiểm (không cache): tắt → bật → tắt', async () => {
    const { service, getStaffCanCreateGroup } = setup([false, true, false]);
    const target = { facilityId: 'care-r1-a' };
    expect(await service.can(staff, 'group.create_facility', target)).toBe(false);
    expect(await service.can(staff, 'group.create_facility', target)).toBe(true);
    expect(await service.can(staff, 'group.create_facility', target)).toBe(false);
    expect(getStaffCanCreateGroup).toHaveBeenCalledTimes(3);
  });
});

describe('PermissionsService.hasAction', () => {
  it('có quyền ở ít nhất một phạm vi → true; none → false', async () => {
    const { service } = setup();
    expect(await service.hasAction(area, 'account.manage')).toBe(true);
    expect(await service.hasAction(manager, 'account.manage')).toBe(true);
    expect(await service.hasAction(staff, 'account.manage')).toBe(false);
    expect(await service.hasAction(area, 'system.manage')).toBe(false);
    expect(await service.hasAction(hq, 'system.manage')).toBe(true);
  });

  it('vai trò/phạm vi lạ (dữ liệu hỏng) → false, kể cả can()', async () => {
    const { service } = setup([true]);
    const weird = { ...staff, role: 'super_admin' } as unknown as AuthUser;
    expect(await service.hasAction(weird, 'chat.use')).toBe(false);
    expect(await service.can(weird, 'chat.use', { facilityId: weird.facilityId })).toBe(false);
  });

  it('toggle đọc công tắc mỗi lần', async () => {
    const { service } = setup([false, true]);
    expect(await service.hasAction(staff, 'group.create_facility')).toBe(false);
    expect(await service.hasAction(staff, 'group.create_facility')).toBe(true);
  });
});

describe('PermissionsService.effectiveFor', () => {
  it('staff, công tắc tắt: chỉ chat; tạo nhóm = none', async () => {
    const { service } = setup([false]);
    const p = await service.effectiveFor(staff);
    expect(p['chat.use']).toBe('all');
    expect(p['group.create_facility']).toBe('none');
    expect(p['account.manage']).toBe('none');
    expect(Object.keys(p).sort()).toEqual([...PERMISSION_ACTIONS].sort());
  });

  it('staff, công tắc bật: tạo nhóm = facility; không còn giá trị toggle', async () => {
    const { service } = setup([true]);
    const p = await service.effectiveFor(staff);
    expect(p['group.create_facility']).toBe('facility');
    expect(Object.values(p)).not.toContain('toggle');
  });

  it('area_admin: region; facility_manager: facility', async () => {
    const { service } = setup();
    expect((await service.effectiveFor(area))['account.manage']).toBe('region');
    expect((await service.effectiveFor(manager))['group.create_facility']).toBe('facility');
    expect((await service.effectiveFor(manager))['system.manage']).toBe('none');
  });
});

describe('PermissionsService.loadAuthUser (dùng cho resolver đăng nhập #22228)', () => {
  const row = (status: string, lockDate: Date | null = null) => ({
    id: 'u-1',
    role: 'area_admin',
    facilityId: 'ao-r1',
    status,
    lockDate,
    facility: { regionId: R1 },
  });
  /** Cột DATE của Prisma: nửa đêm UTC của ngày đó. */
  const date = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

  describe('ngày khóa (lockDate) theo ngày Nhật (Asia/Tokyo)', () => {
    // 2026-12-16 15:30 UTC = 2026-12-17 00:30 giờ Tokyo → "hôm nay" là 2026-12-17.
    beforeEach(() => {
      jest.useFakeTimers({ now: new Date('2026-12-16T15:30:00Z') });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it.each([
      ['hôm qua', '2026-12-16', null],
      ['hôm nay (ngày Tokyo, dù UTC còn là hôm trước)', '2026-12-17', null],
    ])('lockDate %s → null', async (_label, ymd) => {
      const { service, userFindUnique } = setup();
      userFindUnique.mockResolvedValue(row('active', date(ymd)));
      expect(await service.loadAuthUser('u-1')).toBeNull();
    });

    it('lockDate ngày mai → vẫn đăng nhập được', async () => {
      const { service, userFindUnique } = setup();
      userFindUnique.mockResolvedValue(row('active', date('2026-12-18')));
      expect(await service.loadAuthUser('u-1')).toMatchObject({ id: 'u-1' });
    });

    it('không có lockDate → vẫn đăng nhập được', async () => {
      const { service, userFindUnique } = setup();
      userFindUnique.mockResolvedValue(row('active', null));
      expect(await service.loadAuthUser('u-1')).toMatchObject({ id: 'u-1' });
    });
  });

  it('người dùng active → AuthUser có khu vực của cơ sở', async () => {
    const { service, userFindUnique } = setup();
    userFindUnique.mockResolvedValue(row('active'));
    expect(await service.loadAuthUser('u-1')).toEqual({
      id: 'u-1',
      role: 'area_admin',
      facilityId: 'ao-r1',
      regionId: R1,
    });
  });

  it.each(['locked', 'retired'])('người dùng %s → null (bị coi như chưa xác thực)', async (s) => {
    const { service, userFindUnique } = setup();
    userFindUnique.mockResolvedValue(row(s));
    expect(await service.loadAuthUser('u-1')).toBeNull();
  });

  it('không tìm thấy → null', async () => {
    const { service, userFindUnique } = setup();
    userFindUnique.mockResolvedValue(null);
    expect(await service.loadAuthUser('khong-co')).toBeNull();
  });
});
