import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Role } from '@shisetsu/shared';
import { PrismaService } from '../common/prisma/prisma.service';
import type { AuthUser } from '../permissions/current-user';
import { PermissionsService } from '../permissions/permissions.service';
import { ScopeService } from '../permissions/scope.service';
import type { SettingsService } from '../permissions/settings.service';
import type { SessionsService } from '../auth/sessions.service';
import type { TrustedDevicesService } from '../auth/trusted-devices.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { UsersService } from './users.service';

const careFacility = { id: 'fac-care', code: 'F-TEST-01', type: 'care', status: 'active' };

/** ScopeService thật (chỉ đọc bảng quyền), công tắc tắt. */
function makeScope(prisma: unknown): ScopeService {
  const settings = { getStaffCanCreateGroup: async () => false } as unknown as SettingsService;
  const permissions = new PermissionsService(prisma as PrismaService, settings);
  return new ScopeService(permissions, settings);
}

function makeService(facility: unknown = careFacility, create = jest.fn()) {
  const prisma = {
    facility: { findUnique: jest.fn().mockResolvedValue(facility) },
    user: { create },
  };
  return {
    service: new UsersService(
      prisma as unknown as PrismaService,
      makeScope(prisma),
      {} as unknown as SessionsService,
      {} as unknown as TrustedDevicesService,
      {} as unknown as RealtimeService,
    ),
    prisma,
  };
}

const staffInput = {
  employeeCode: 's-00002',
  name: '山田 太郎',
  role: 'staff',
  facilityCode: 'F-TEST-01',
};

async function errorOf(p: Promise<unknown>): Promise<BadRequestException> {
  const err = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(BadRequestException);
  return err as BadRequestException;
}

describe('UsersService.create', () => {
  it('staff hợp lệ: lưu với facilityId của cơ sở, email null, full_time', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'u1' });
    const { service, prisma } = makeService(careFacility, create);
    await expect(service.create(staffInput)).resolves.toEqual({ id: 'u1' });
    expect(prisma.facility.findUnique).toHaveBeenCalledWith({ where: { code: 'F-TEST-01' } });
    expect(create).toHaveBeenCalledWith({
      data: {
        employeeCode: 'S-00002',
        name: '山田 太郎',
        displayName: null,
        email: null,
        role: 'staff',
        title: null,
        employmentType: 'full_time',
        facilityId: 'fac-care',
        lockDate: null,
      },
    });
  });

  it('ngày khoá chuyển thành Date (UTC 0h)', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'u1' });
    const { service } = makeService(careFacility, create);
    await service.create({ ...staffInput, lockDate: '2027-03-31' });
    expect(create.mock.calls[0][0].data.lockDate).toEqual(new Date('2027-03-31T00:00:00.000Z'));
  });

  it('dữ liệu sai → BadRequest liệt kê trường lỗi, không lộ dữ liệu nhập, không lưu', async () => {
    const { service, prisma } = makeService();
    const err = await errorOf(
      service.create({ ...staffInput, role: 'facility_manager', name: '   ' }),
    );
    expect(err.message).toContain('email (ADMIN_EMAIL_REQUIRED)');
    expect(err.message).toContain('name');
    expect(err.message).not.toContain('山田');
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('cơ sở không tồn tại → BadRequest FACILITY_NOT_FOUND', async () => {
    const { service, prisma } = makeService(null);
    const err = await errorOf(service.create(staffInput));
    expect(err.message).toBe('FACILITY_NOT_FOUND');
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('cơ sở đã đóng → BadRequest FACILITY_CLOSED', async () => {
    const { service } = makeService({ ...careFacility, status: 'closed' });
    expect((await errorOf(service.create(staffInput))).message).toBe('FACILITY_CLOSED');
  });

  it.each([
    ['hq_admin', 'care'],
    ['hq_admin', 'area_office'],
    ['area_admin', 'care'],
    ['area_admin', 'headquarters'],
    ['facility_manager', 'headquarters'],
    ['facility_manager', 'area_office'],
  ])('%s ở cơ sở loại %s → BadRequest ROLE_FACILITY_MISMATCH', async (role, type) => {
    const { service, prisma } = makeService({ ...careFacility, type });
    const err = await errorOf(service.create({ ...staffInput, role, email: 'a@example.com' }));
    expect(err.message).toBe('ROLE_FACILITY_MISMATCH');
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it.each([
    ['hq_admin', 'headquarters'],
    ['area_admin', 'area_office'],
    ['facility_manager', 'care'],
    ['staff', 'headquarters'],
    ['staff', 'area_office'],
    ['staff', 'care'],
  ])('%s ở cơ sở loại %s → lưu được', async (role, type) => {
    const create = jest.fn().mockResolvedValue({ id: 'u1' });
    const { service } = makeService({ ...careFacility, type }, create);
    await service.create({ ...staffInput, role, email: 'a@example.com' });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('trùng mã NV/email (Prisma P2002) → BadRequest DUPLICATE', async () => {
    const create = jest.fn().mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    const { service } = makeService(careFacility, create);
    expect((await errorOf(service.create(staffInput))).message).toBe('DUPLICATE');
  });

  it('DB từ chối vì CHECK (23514) → BadRequest CONSTRAINT_VIOLATION', async () => {
    const create = jest
      .fn()
      .mockRejectedValue(
        new Prisma.PrismaClientUnknownRequestError(
          'new row for relation "users" violates check constraint "users_admin_email_required" (code 23514)',
          { clientVersion: 'test' },
        ),
      );
    const { service } = makeService(careFacility, create);
    expect((await errorOf(service.create(staffInput))).message).toBe('CONSTRAINT_VIOLATION');
  });

  it('lỗi DB khác → ném lại nguyên lỗi (không đổi thành VALIDATION)', async () => {
    const boom = new Error('connection lost');
    const { service } = makeService(careFacility, jest.fn().mockRejectedValue(boom));
    await expect(service.create(staffInput)).rejects.toBe(boom);
  });
});

// ---------------------------------------------------------------------------
// Quản trị nhân viên theo phạm vi (#22227)
// ---------------------------------------------------------------------------

const R1 = 'region-1';
const hq: AuthUser = { id: 'u-hq', role: 'hq_admin', facilityId: 'hq-fac', regionId: null };
const area: AuthUser = { id: 'u-area', role: 'area_admin', facilityId: 'ao-r1', regionId: R1 };
const manager: AuthUser = {
  id: 'u-fac',
  role: 'facility_manager',
  facilityId: 'care-r1-a',
  regionId: R1,
};
const staffActor: AuthUser = {
  id: 'u-staff',
  role: 'staff',
  facilityId: 'care-r1-a',
  regionId: R1,
};

const TARGET_ID = '3f2b8c1e-4a5d-4e6f-9a7b-1c2d3e4f5a6b';

function targetRow(role: Role, status = 'active') {
  return {
    id: TARGET_ID,
    employeeCode: 'S-00001',
    name: '山田 花子',
    role,
    status,
    facilityId: 'care-r1-a',
    email: null,
    facility: { code: 'F-TEST-01', name: 'テスト施設' },
  };
}

/**
 * Prisma giả: `findFirst` trả `found` (sau khi ghi thành công thì trả trạng thái mới);
 * `updateMany` trả `{ count: writeCount }` (0 = điều kiện ghi không còn đúng).
 */
function makeAdminService(found: unknown = targetRow('staff'), writeCount = 1) {
  let current = found as Record<string, unknown> | null;
  const updateMany = jest.fn(async ({ data }: { where: unknown; data: { status: string } }) => {
    if (writeCount > 0 && current) current = { ...current, status: data.status };
    return { count: writeCount };
  });
  const prisma = {
    facility: { findUnique: jest.fn(), findFirst: jest.fn() },
    user: {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      findFirst: jest.fn(async (_args: { where: unknown }) => current),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      updateMany,
    },
    $transaction: jest.fn(
      async (ops: Promise<unknown>[] | ((tx: unknown) => Promise<unknown>)): Promise<unknown> => {
        const result = await (typeof ops === 'function' ? ops(txClient) : Promise.all(ops));
        timeline.push('commit');
        return result;
      },
    ),
  };
  /** Order of transaction commits and realtime disconnects. */
  const timeline: string[] = [];
  const realtime = {
    revokeSessions: jest.fn((ids: string[], reason: string) =>
      timeline.push(`revoke:${reason}:${ids.join(',')}`),
    ),
  };
  const sessions = { revokeAllForUser: jest.fn(async () => ['s1', 's2']) };
  const trustedDevices = { revokeAllForUser: jest.fn(async () => 1) };
  const txClient: unknown = prisma;
  return {
    service: new UsersService(
      prisma as unknown as PrismaService,
      makeScope(prisma),
      sessions as unknown as SessionsService,
      trustedDevices as unknown as TrustedDevicesService,
      realtime as unknown as RealtimeService,
    ),
    prisma,
    sessions,
    trustedDevices,
    realtime,
    timeline,
  };
}

async function rejectionOf(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => {
      throw new Error('expected rejection');
    },
    (e: unknown) => e,
  );
}

describe('UsersService.setLocked — quy tắc khóa/mở khóa', () => {
  it('khóa người trong phạm vi → status locked, trả dòng quản trị (có mã/tên cơ sở)', async () => {
    const { service, prisma } = makeAdminService();
    const row = await service.setLocked(manager, TARGET_ID, true);
    expect(prisma.user.updateMany.mock.calls[0][0].data).toEqual({
      status: 'locked',
      lockedAt: expect.any(Date),
      lockReason: 'admin',
    });
    expect(row).toEqual({
      id: TARGET_ID,
      employeeCode: 'S-00001',
      name: '山田 花子',
      role: 'staff',
      status: 'locked',
      facilityId: 'care-r1-a',
      facilityCode: 'F-TEST-01',
      facilityName: 'テスト施設',
      email: null,
    });
  });

  it('mở khóa người đang khóa → status active', async () => {
    const { service, prisma } = makeAdminService(targetRow('staff', 'locked'));
    await service.setLocked(manager, TARGET_ID, false);
    expect(prisma.user.updateMany.mock.calls[0][0].data).toEqual({
      status: 'active',
      failedLoginCount: 0,
      lockedAt: null,
      lockReason: null,
    });
  });

  it('admin lock revokes every session of the target; unlock revokes nothing', async () => {
    const locking = makeAdminService();
    await locking.service.setLocked(manager, TARGET_ID, true);
    expect(locking.sessions.revokeAllForUser).toHaveBeenCalledWith(
      TARGET_ID,
      expect.anything(),
      expect.any(Date),
    );

    const unlocking = makeAdminService(targetRow('staff', 'locked'));
    await unlocking.service.setLocked(manager, TARGET_ID, false);
    expect(unlocking.sessions.revokeAllForUser).not.toHaveBeenCalled();
  });

  it('admin lock also revokes remembered devices (in the same transaction); unlock does not', async () => {
    const locking = makeAdminService();
    await locking.service.setLocked(manager, TARGET_ID, true);
    expect(locking.trustedDevices.revokeAllForUser).toHaveBeenCalledWith(
      TARGET_ID,
      locking.prisma,
      expect.any(Date),
    );

    const unlocking = makeAdminService(targetRow('staff', 'locked'));
    await unlocking.service.setLocked(manager, TARGET_ID, false);
    expect(unlocking.trustedDevices.revokeAllForUser).not.toHaveBeenCalled();
  });

  it('a lock that writes no row (target changed meanwhile) revokes nothing → 404', async () => {
    const { service, sessions, trustedDevices } = makeAdminService(targetRow('staff'), 0);
    await expect(service.setLocked(manager, TARGET_ID, true)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(sessions.revokeAllForUser).not.toHaveBeenCalled();
    expect(trustedDevices.revokeAllForUser).not.toHaveBeenCalled();
  });

  it('admin lock cuts the realtime connections of the revoked sessions after the commit', async () => {
    const locking = makeAdminService();
    await locking.service.setLocked(manager, TARGET_ID, true);
    expect(locking.timeline).toEqual(['commit', 'revoke:locked:s1,s2']);
  });

  it('unlock, or a lock that writes no row, cuts no realtime connection', async () => {
    const unlocking = makeAdminService(targetRow('staff', 'locked'));
    await unlocking.service.setLocked(manager, TARGET_ID, false);
    expect(unlocking.realtime.revokeSessions.mock.calls.flatMap(([ids]) => ids)).toEqual([]);

    const raced = makeAdminService(targetRow('staff'), 0);
    await raced.service.setLocked(manager, TARGET_ID, true).catch(() => undefined);
    expect(raced.realtime.revokeSessions).not.toHaveBeenCalled();
  });

  it('tìm người bị thao tác kèm bộ lọc phạm vi của actor (lọc ở câu truy vấn)', async () => {
    const { service, prisma } = makeAdminService();
    await service.setLocked(area, TARGET_ID, true);
    expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({
      id: TARGET_ID,
      facility: { is: { regionId: R1 } },
    });
  });

  it.each<[string, AuthUser, Role[]]>([
    ['area_admin', area, ['facility_manager', 'staff']],
    ['facility_manager', manager, ['staff']],
    ['hq_admin', hq, ['hq_admin', 'area_admin', 'facility_manager', 'staff']],
  ])(
    'câu ghi (%s) tự mang điều kiện: id + phạm vi + chưa nghỉ + vai trò được phép',
    async (_label, actor, roles) => {
      const { service, prisma } = makeAdminService(targetRow('staff'));
      const scope = await makeScope({}).facilityWhere(actor, 'account.manage');
      await service.setLocked(actor, TARGET_ID, true);
      expect(prisma.user.updateMany.mock.calls[0][0].where).toEqual({
        id: TARGET_ID,
        facility: { is: scope },
        status: { not: 'retired' },
        role: { in: roles },
      });
    },
  );

  it('đối tượng đổi (chuyển cơ sở / nghỉ) giữa lúc đọc và lúc ghi → câu ghi 0 dòng → 404', async () => {
    const { service, prisma } = makeAdminService(targetRow('staff'), 0);
    await expect(service.setLocked(area, TARGET_ID, true)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.user.updateMany).toHaveBeenCalledTimes(1);
  });

  it('tự khóa chính mình → 400 SELF_LOCK, không đụng DB', async () => {
    const { service, prisma } = makeAdminService();
    const err = await rejectionOf(service.setLocked(manager, manager.id, true));
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).message).toBe('SELF_LOCK');
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('staff (không có account.manage) → 403', async () => {
    const { service, prisma } = makeAdminService();
    await expect(service.setLocked(staffActor, TARGET_ID, true)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('không tìm thấy / ngoài phạm vi → 404, không cập nhật', async () => {
    const { service, prisma } = makeAdminService(null);
    await expect(service.setLocked(area, TARGET_ID, true)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('userId không phải uuid → 404, không truy vấn DB', async () => {
    const { service, prisma } = makeAdminService();
    await expect(service.setLocked(hq, 'khong-phai-uuid', true)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it.each<[string, AuthUser, Role, 'ok' | 404]>([
    ['area_admin khóa hq_admin', area, 'hq_admin', 404],
    ['area_admin khóa area_admin khác', area, 'area_admin', 404],
    ['area_admin khóa facility_manager', area, 'facility_manager', 'ok'],
    ['area_admin khóa staff', area, 'staff', 'ok'],
    ['facility_manager khóa hq_admin', manager, 'hq_admin', 404],
    ['facility_manager khóa area_admin', manager, 'area_admin', 404],
    ['facility_manager khóa facility_manager khác', manager, 'facility_manager', 404],
    ['facility_manager khóa staff', manager, 'staff', 'ok'],
    ['hq_admin khóa hq_admin khác', hq, 'hq_admin', 'ok'],
    ['hq_admin khóa area_admin', hq, 'area_admin', 'ok'],
  ])('thứ bậc vai trò: %s → %s', async (_label, actor, targetRole, expected) => {
    const { service, prisma } = makeAdminService(targetRow(targetRole));
    const p = service.setLocked(actor, TARGET_ID, true);
    if (expected === 'ok') {
      await expect(p).resolves.toMatchObject({ status: 'locked' });
    } else {
      await expect(p).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
    }
  });

  it.each([false, true])(
    'người đã nghỉ (retired), locked=%p → 400 RETIRED, giữ nguyên',
    async (locked) => {
      const { service, prisma } = makeAdminService(targetRow('staff', 'retired'));
      const err = await rejectionOf(service.setLocked(hq, TARGET_ID, locked));
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as BadRequestException).message).toBe('RETIRED');
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
    },
  );
});

describe('UsersService.getForAdmin', () => {
  it('trong phạm vi → dòng quản trị', async () => {
    const { service } = makeAdminService();
    await expect(service.getForAdmin(manager, TARGET_ID)).resolves.toMatchObject({
      id: TARGET_ID,
      facilityCode: 'F-TEST-01',
    });
  });

  it('ngoài phạm vi / không tồn tại / id sai → 404', async () => {
    await expect(
      makeAdminService(null).service.getForAdmin(area, TARGET_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(makeAdminService().service.getForAdmin(area, 'x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('staff → 403', async () => {
    await expect(
      makeAdminService().service.getForAdmin(staffActor, TARGET_ID),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('UsersService.listForAdmin', () => {
  it('staff → 403 trước cả khi kiểm query', async () => {
    const { service } = makeAdminService();
    await expect(service.listForAdmin(staffActor, { pageSize: 999 })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('query sai → 400 chỉ nêu tên trường, không lộ giá trị nhập', async () => {
    const { service } = makeAdminService();
    const err = await rejectionOf(service.listForAdmin(hq, { pageSize: '51', page: 'xyz-secret' }));
    expect(err).toBeInstanceOf(BadRequestException);
    const msg = (err as BadRequestException).message;
    expect(msg).toContain('pageSize');
    expect(msg).toContain('page');
    expect(msg).not.toContain('xyz-secret');
  });

  it('lọc theo phạm vi + trạng thái, sắp theo mã NV, chia trang', async () => {
    const { service, prisma } = makeAdminService();
    prisma.user.count.mockResolvedValue(120);
    prisma.user.findMany.mockResolvedValue([targetRow('staff')]);
    const res = await service.listForAdmin(area, { status: 'active', page: '3', pageSize: '50' });
    const args = prisma.user.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ facility: { is: { regionId: R1 } }, status: 'active' });
    expect(args.orderBy).toEqual({ employeeCode: 'asc' });
    expect(args.skip).toBe(100);
    expect(args.take).toBe(50);
    expect(prisma.user.count.mock.calls[0][0]).toEqual({ where: args.where });
    expect(res).toMatchObject({ total: 120, page: 3, pageSize: 50 });
    expect(res.items[0]).toMatchObject({ facilityCode: 'F-TEST-01', facilityName: 'テスト施設' });
  });

  it('facilityId ngoài phạm vi → 404, không truy vấn danh sách', async () => {
    const { service, prisma } = makeAdminService();
    prisma.facility.findFirst.mockResolvedValue(null);
    await expect(service.listForAdmin(area, { facilityId: TARGET_ID })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.facility.findFirst.mock.calls[0][0].where).toEqual({
      AND: [{ regionId: R1 }, { id: TARGET_ID }],
    });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('facilityId trong phạm vi → thêm điều kiện cơ sở', async () => {
    const { service, prisma } = makeAdminService();
    prisma.facility.findFirst.mockResolvedValue({ id: TARGET_ID });
    await service.listForAdmin(area, { facilityId: TARGET_ID });
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({
      facility: { is: { regionId: R1 } },
      facilityId: TARGET_ID,
    });
  });
});
