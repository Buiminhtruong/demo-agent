import { PERMISSION_ACTIONS } from '@shisetsu/shared';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { AuthUser } from './current-user';
import { PermissionsService } from './permissions.service';
import type { SettingsService } from './settings.service';

const R1 = 'region-1';
const R2 = 'region-2';
/** Fake facilities: id → region. */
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

describe('PermissionsService.can — scope all / none', () => {
  it('hq_admin at 本社 (regionId null) has every permission, for objects in any region', async () => {
    const { service } = setup();
    for (const action of PERMISSION_ACTIONS) {
      expect(await service.can(hq, action, { regionId: R2 })).toBe(true);
      expect(await service.can(hq, action, { facilityId: 'care-r2' })).toBe(true);
    }
  });

  it('none → denied even in the own facility', async () => {
    const { service } = setup();
    expect(await service.can(staff, 'account.manage', { facilityId: staff.facilityId })).toBe(
      false,
    );
    expect(await service.can(manager, 'system.manage', { facilityId: manager.facilityId })).toBe(
      false,
    );
    expect(await service.can(area, 'system.manage', { regionId: R1 })).toBe(false);
  });

  it('chat.use: allowed for all 4 roles', async () => {
    const { service } = setup();
    for (const u of [hq, area, manager, staff]) {
      expect(await service.can(u, 'chat.use', { facilityId: 'care-r2' })).toBe(true);
    }
  });
});

describe('PermissionsService.can — area_admin (region)', () => {
  it('account in a facility of the own region → allowed', async () => {
    const { service } = setup();
    expect(await service.can(area, 'account.manage', { facilityId: 'care-r1-b' })).toBe(true);
  });

  it('account in a facility of another region → denied', async () => {
    const { service } = setup();
    expect(await service.can(area, 'account.manage', { facilityId: 'care-r2' })).toBe(false);
  });

  it('object with regionId only: same region allowed, other region / 本社 (null) denied', async () => {
    const { service } = setup();
    expect(await service.can(area, 'board.post_wide', { regionId: R1 })).toBe(true);
    expect(await service.can(area, 'board.post_wide', { regionId: R2 })).toBe(false);
    expect(await service.can(area, 'board.post_wide', { regionId: null })).toBe(false);
  });

  it('missing scope info (empty target) → denied, never allowed by default', async () => {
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

  it('target is required (use hasAction for "somewhere")', async () => {
    const { service } = setup([true]);
    // @ts-expect-error — can() without a target must be a type error
    const call = () => service.can(staff, 'group.create_facility');
    expect(typeof call).toBe('function');
  });

  it('unknown facility → denied', async () => {
    const { service } = setup();
    expect(await service.can(area, 'account.manage', { facilityId: 'khong-co' })).toBe(false);
  });

  it('facilityId and regionId disagree → denied', async () => {
    const { service } = setup();
    expect(await service.can(area, 'account.manage', { facilityId: 'care-r2', regionId: R1 })).toBe(
      false,
    );
  });

  it('area_admin without a region (broken data) → denied', async () => {
    const { service } = setup();
    const broken: AuthUser = { ...area, regionId: null };
    expect(await service.can(broken, 'account.manage', { regionId: null })).toBe(false);
    expect(await service.can(broken, 'account.manage', { facilityId: 'hq-fac' })).toBe(false);
  });
});

describe('PermissionsService.can — facility_manager (facility)', () => {
  it('account in the own facility → allowed', async () => {
    const { service } = setup();
    expect(await service.can(manager, 'account.manage', { facilityId: 'care-r1-a' })).toBe(true);
  });

  it('account in another facility (even in the same region) → denied', async () => {
    const { service } = setup();
    expect(await service.can(manager, 'account.manage', { facilityId: 'care-r1-b' })).toBe(false);
    expect(await service.can(manager, 'content.delete_others', { facilityId: 'care-r2' })).toBe(
      false,
    );
  });

  it('missing facilityId → denied', async () => {
    const { service } = setup();
    expect(await service.can(manager, 'account.manage', {})).toBe(false);
    expect(await service.can(manager, 'account.manage', { regionId: R1 })).toBe(false);
  });

  it('group creation in the own facility does not depend on the switch', async () => {
    const { service, getStaffCanCreateGroup } = setup([false]);
    expect(await service.can(manager, 'group.create_facility', { facilityId: 'care-r1-a' })).toBe(
      true,
    );
    expect(getStaffCanCreateGroup).not.toHaveBeenCalled();
  });
});

describe('PermissionsService.can — staff group creation (toggle)', () => {
  it('switch off → denied', async () => {
    const { service } = setup([false]);
    expect(await service.can(staff, 'group.create_facility', { facilityId: 'care-r1-a' })).toBe(
      false,
    );
  });

  it('switch on → allowed in the own facility, not in another one', async () => {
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

  it('reads the switch on every check (no cache): off → on → off', async () => {
    const { service, getStaffCanCreateGroup } = setup([false, true, false]);
    const target = { facilityId: 'care-r1-a' };
    expect(await service.can(staff, 'group.create_facility', target)).toBe(false);
    expect(await service.can(staff, 'group.create_facility', target)).toBe(true);
    expect(await service.can(staff, 'group.create_facility', target)).toBe(false);
    expect(getStaffCanCreateGroup).toHaveBeenCalledTimes(3);
  });
});

describe('PermissionsService.hasAction', () => {
  it('permission in at least one scope → true; none → false', async () => {
    const { service } = setup();
    expect(await service.hasAction(area, 'account.manage')).toBe(true);
    expect(await service.hasAction(manager, 'account.manage')).toBe(true);
    expect(await service.hasAction(staff, 'account.manage')).toBe(false);
    expect(await service.hasAction(area, 'system.manage')).toBe(false);
    expect(await service.hasAction(hq, 'system.manage')).toBe(true);
  });

  it('unknown role/scope (broken data) → false, can() too', async () => {
    const { service } = setup([true]);
    const weird = { ...staff, role: 'super_admin' } as unknown as AuthUser;
    expect(await service.hasAction(weird, 'chat.use')).toBe(false);
    expect(await service.can(weird, 'chat.use', { facilityId: weird.facilityId })).toBe(false);
  });

  it('toggle reads the switch every time', async () => {
    const { service } = setup([false, true]);
    expect(await service.hasAction(staff, 'group.create_facility')).toBe(false);
    expect(await service.hasAction(staff, 'group.create_facility')).toBe(true);
  });
});

describe('PermissionsService.effectiveFor', () => {
  it('staff, switch off: chat only; group creation = none', async () => {
    const { service } = setup([false]);
    const p = await service.effectiveFor(staff);
    expect(p['chat.use']).toBe('all');
    expect(p['group.create_facility']).toBe('none');
    expect(p['account.manage']).toBe('none');
    expect(Object.keys(p).sort()).toEqual([...PERMISSION_ACTIONS].sort());
  });

  it('staff, switch on: group creation = facility; no toggle value left', async () => {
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

describe('PermissionsService.loadAuthUser (used by the login resolver #22228)', () => {
  const row = (status: string, lockDate: Date | null = null) => ({
    id: 'u-1',
    role: 'area_admin',
    facilityId: 'ao-r1',
    status,
    lockDate,
    passwordChangeRequired: false,
    facility: { regionId: R1 },
  });
  /** Prisma DATE column: midnight UTC of that day. */
  const date = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

  describe('lock date (lockDate) by the Japanese day (Asia/Tokyo)', () => {
    // 2026-12-16 15:30 UTC = 2026-12-17 00:30 Tokyo time → "today" is 2026-12-17.
    beforeEach(() => {
      jest.useFakeTimers({ now: new Date('2026-12-16T15:30:00Z') });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it.each([
      ['yesterday', '2026-12-16', null],
      ['today (Tokyo day, while UTC is still the day before)', '2026-12-17', null],
    ])('lockDate %s → null', async (_label, ymd) => {
      const { service, userFindUnique } = setup();
      userFindUnique.mockResolvedValue(row('active', date(ymd)));
      expect(await service.loadAuthUser('u-1')).toBeNull();
    });

    it('lockDate tomorrow → can still log in', async () => {
      const { service, userFindUnique } = setup();
      userFindUnique.mockResolvedValue(row('active', date('2026-12-18')));
      expect(await service.loadAuthUser('u-1')).toMatchObject({ id: 'u-1' });
    });

    it('no lockDate → can still log in', async () => {
      const { service, userFindUnique } = setup();
      userFindUnique.mockResolvedValue(row('active', null));
      expect(await service.loadAuthUser('u-1')).toMatchObject({ id: 'u-1' });
    });
  });

  it('active user → AuthUser with the region of the facility', async () => {
    const { service, userFindUnique } = setup();
    userFindUnique.mockResolvedValue(row('active'));
    expect(await service.loadAuthUser('u-1')).toEqual({
      id: 'u-1',
      role: 'area_admin',
      facilityId: 'ao-r1',
      regionId: R1,
      passwordChangeRequired: false,
    });
  });

  it('carries the temporary password flag', async () => {
    const { service, userFindUnique } = setup();
    userFindUnique.mockResolvedValue({ ...row('active'), passwordChangeRequired: true });
    expect(await service.loadAuthUser('u-1')).toMatchObject({ passwordChangeRequired: true });
  });

  it.each(['locked', 'retired'])('%s user → null (treated as not authenticated)', async (s) => {
    const { service, userFindUnique } = setup();
    userFindUnique.mockResolvedValue(row(s));
    expect(await service.loadAuthUser('u-1')).toBeNull();
  });

  it('not found → null', async () => {
    const { service, userFindUnique } = setup();
    userFindUnique.mockResolvedValue(null);
    expect(await service.loadAuthUser('khong-co')).toBeNull();
  });
});
