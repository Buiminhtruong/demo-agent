import { HttpException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient, UserStatus } from '@prisma/client';
import { seed } from '../prisma/seed';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import type { AuthUser } from '../src/permissions/current-user';
import { PermissionsService } from '../src/permissions/permissions.service';
import { UsersService } from '../src/users/users.service';

/** Bắt lỗi HTTP của service: trả mã HTTP + message. */
async function httpErrorOf(p: Promise<unknown>): Promise<{ status: number; message: string }> {
  const err = await p.then(
    () => {
      throw new Error('expected rejection');
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(HttpException);
  const http = err as HttpException;
  return { status: http.getStatus(), message: http.message };
}

describe('Phạm vi khu vực / cơ sở cho quản trị nhân viên (DB test thật)', () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  let users: UsersService;
  let permissions: PermissionsService;
  /** PrismaService của app (để chen một thay đổi vào giữa lúc service đọc và lúc ghi). */
  let appPrisma: PrismaService;
  /** Người bị đổi trạng thái trong test → trả về trạng thái cũ sau mỗi test. */
  const touched = new Map<string, UserStatus>();

  async function actor(code: string): Promise<AuthUser> {
    const u = await prisma.user.findUniqueOrThrow({ where: { employeeCode: code } });
    const auth = await permissions.loadAuthUser(u.id);
    if (!auth) throw new Error(`${code} không đăng nhập được`);
    return auth;
  }

  async function remember(id: string): Promise<void> {
    if (touched.has(id)) return;
    const u = await prisma.user.findUniqueOrThrow({ where: { id } });
    touched.set(id, u.status);
  }

  async function statusOf(id: string): Promise<UserStatus> {
    return (await prisma.user.findUniqueOrThrow({ where: { id } })).status;
  }

  /** Một nhân viên (staff, đang hoạt động) của cơ sở có mã cho trước, khác các mã loại trừ. */
  async function staffOf(facilityCode: string, exclude: string[] = []) {
    const u = await prisma.user.findFirstOrThrow({
      where: {
        role: 'staff',
        status: 'active',
        facility: { code: facilityCode },
        employeeCode: { notIn: exclude },
      },
      orderBy: { employeeCode: 'asc' },
    });
    await remember(u.id);
    return u;
  }

  /** Một nhân viên (staff) của khu vực có mã cho trước. */
  async function staffOfRegion(regionCode: string) {
    const u = await prisma.user.findFirstOrThrow({
      where: { role: 'staff', status: 'active', facility: { region: { code: regionCode } } },
      orderBy: { employeeCode: 'asc' },
    });
    await remember(u.id);
    return u;
  }

  beforeAll(async () => {
    // Tự đủ và đúng 4.000 người: các e2e khác có thể đã xoá / thêm dữ liệu.
    await prisma.user.deleteMany();
    await prisma.facility.deleteMany();
    await prisma.region.deleteMany();
    await seed(prisma);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    users = moduleRef.get(UsersService);
    permissions = moduleRef.get(PermissionsService);
    appPrisma = moduleRef.get(PrismaService);
  }, 120_000);

  afterEach(async () => {
    for (const [id, status] of touched) {
      await prisma.user.update({ where: { id }, data: { status } });
    }
    touched.clear();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('T-AREA-01 (quản trị khu vực R-01)', () => {
    it('danh sách chỉ có người của R-01 (không có khu vực khác hay 本社), total khớp số đếm DB', async () => {
      const me = await actor('T-AREA-01');
      const r01Facilities = new Set(
        (
          await prisma.facility.findMany({
            where: { region: { code: 'R-01' } },
            select: { id: true },
          })
        ).map((f) => f.id),
      );
      const expected = await prisma.user.count({
        where: { facility: { region: { code: 'R-01' } } },
      });

      const first = await users.listForAdmin(me, {});
      expect(first.total).toBe(expected);
      expect(first.pageSize).toBe(50);
      expect(first.items).toHaveLength(50);

      const seen: string[] = [];
      for (let page = 1; page <= Math.ceil(expected / 50); page++) {
        const res = await users.listForAdmin(me, { page: String(page) });
        for (const row of res.items) {
          expect(r01Facilities.has(row.facilityId)).toBe(true);
          seen.push(row.employeeCode);
        }
      }
      expect(seen).toHaveLength(expected);
      expect(seen).toEqual([...seen].sort());
      expect(seen).not.toContain('T-HQ-01');
    }, 60_000);

    it('chi tiết / khóa người R-02 → 404; người đó vẫn hoạt động', async () => {
      const me = await actor('T-AREA-01');
      const other = await staffOfRegion('R-02');
      expect((await httpErrorOf(users.getForAdmin(me, other.id))).status).toBe(404);
      expect((await httpErrorOf(users.setLocked(me, other.id, true))).status).toBe(404);
      expect(await statusOf(other.id)).toBe('active');
    });

    it('lọc theo cơ sở của R-02 → 404', async () => {
      const me = await actor('T-AREA-01');
      const r02 = await prisma.facility.findFirstOrThrow({ where: { region: { code: 'R-02' } } });
      expect((await httpErrorOf(users.listForAdmin(me, { facilityId: r02.id }))).status).toBe(404);
    });

    it('lọc theo F-TEST-02 (trong R-01) → chỉ người của F-TEST-02', async () => {
      const me = await actor('T-AREA-01');
      const f2 = await prisma.facility.findUniqueOrThrow({ where: { code: 'F-TEST-02' } });
      const res = await users.listForAdmin(me, { facilityId: f2.id });
      expect(res.total).toBe(await prisma.user.count({ where: { facilityId: f2.id } }));
      expect(res.items.every((r) => r.facilityCode === 'F-TEST-02')).toBe(true);
    });

    it('khóa T-HQ-01 → 404 (ngoài phạm vi), T-HQ-01 vẫn hoạt động', async () => {
      const me = await actor('T-AREA-01');
      const hq = await prisma.user.findUniqueOrThrow({ where: { employeeCode: 'T-HQ-01' } });
      await remember(hq.id);
      expect((await httpErrorOf(users.setLocked(me, hq.id, true))).status).toBe(404);
      expect(await statusOf(hq.id)).toBe('active');
    });

    it('khóa / mở trưởng cơ sở trong R-01 → được', async () => {
      const me = await actor('T-AREA-01');
      const fm = await prisma.user.findUniqueOrThrow({ where: { employeeCode: 'T-FAC-01' } });
      await remember(fm.id);
      await expect(users.setLocked(me, fm.id, true)).resolves.toMatchObject({ status: 'locked' });
      await expect(users.setLocked(me, fm.id, false)).resolves.toMatchObject({ status: 'active' });
      expect(await statusOf(fm.id)).toBe('active');
    });
  });

  describe('T-FAC-01 (trưởng cơ sở F-TEST-01)', () => {
    it('danh sách chỉ có người của F-TEST-01', async () => {
      const me = await actor('T-FAC-01');
      const expected = await prisma.user.count({ where: { facility: { code: 'F-TEST-01' } } });
      const res = await users.listForAdmin(me, {});
      expect(res.total).toBe(expected);
      expect(res.items.length).toBe(Math.min(expected, 50));
      expect(res.items.every((r) => r.facilityId === me.facilityId)).toBe(true);
    });

    it('khóa rồi mở khóa nhân viên F-TEST-01 → locked rồi active', async () => {
      const me = await actor('T-FAC-01');
      const target = await staffOf('F-TEST-01', ['T-STAFF-01']);
      const locked = await users.setLocked(me, target.id, true);
      expect(locked).toMatchObject({ id: target.id, status: 'locked', facilityCode: 'F-TEST-01' });
      expect(await statusOf(target.id)).toBe('locked');
      await users.setLocked(me, target.id, false);
      expect(await statusOf(target.id)).toBe('active');
    });

    it('khóa nhân viên F-TEST-02 (cùng khu vực, khác cơ sở) → 404, không bị khóa', async () => {
      const me = await actor('T-FAC-01');
      const target = await staffOf('F-TEST-02');
      expect((await httpErrorOf(users.setLocked(me, target.id, true))).status).toBe(404);
      expect(await statusOf(target.id)).toBe('active');
    });

    it('nhân viên bị chuyển sang F-TEST-02 ngay sau lúc đọc, trước lúc ghi → 404, không bị khóa', async () => {
      const me = await actor('T-FAC-01');
      const target = await staffOf('F-TEST-01', ['T-STAFF-01']);
      const f2 = await prisma.facility.findUniqueOrThrow({ where: { code: 'F-TEST-02' } });
      const realFindFirst = appPrisma.user.findFirst.bind(appPrisma.user);
      const spy = jest.spyOn(appPrisma.user, 'findFirst').mockImplementationOnce((async (
        args: Parameters<typeof realFindFirst>[0],
      ) => {
        const row = await realFindFirst(args);
        // Người khác chuyển cơ sở cho nhân viên này giữa lúc service đọc và lúc ghi.
        await prisma.user.update({ where: { id: target.id }, data: { facilityId: f2.id } });
        return row;
      }) as unknown as typeof appPrisma.user.findFirst);
      try {
        expect((await httpErrorOf(users.setLocked(me, target.id, true))).status).toBe(404);
        expect(await statusOf(target.id)).toBe('active');
      } finally {
        spy.mockRestore();
        await prisma.user.update({
          where: { id: target.id },
          data: { facilityId: target.facilityId },
        });
      }
    });

    it('tự khóa chính mình → 400 SELF_LOCK', async () => {
      const me = await actor('T-FAC-01');
      await remember(me.id);
      expect(await httpErrorOf(users.setLocked(me, me.id, true))).toEqual({
        status: 400,
        message: 'SELF_LOCK',
      });
      expect(await statusOf(me.id)).toBe('active');
    });
  });

  describe('T-STAFF-01 (nhân viên)', () => {
    it('xem danh sách / chi tiết / khóa đồng nghiệp cùng cơ sở → 403', async () => {
      const me = await actor('T-STAFF-01');
      const colleague = await staffOf('F-TEST-01', ['T-STAFF-01']);
      expect((await httpErrorOf(users.listForAdmin(me, {}))).status).toBe(403);
      expect((await httpErrorOf(users.getForAdmin(me, colleague.id))).status).toBe(403);
      expect((await httpErrorOf(users.setLocked(me, colleague.id, true))).status).toBe(403);
      expect(await statusOf(colleague.id)).toBe('active');
    });
  });

  describe('T-HQ-01 (quản trị trụ sở)', () => {
    it('danh sách toàn bộ: total 4.000, 50 người/trang; trang cuối 80 đủ 50, trang 81 rỗng', async () => {
      const me = await actor('T-HQ-01');
      const first = await users.listForAdmin(me, {});
      expect(first).toMatchObject({ total: 4000, page: 1, pageSize: 50 });
      expect(first.items).toHaveLength(50);
      const last = await users.listForAdmin(me, { page: '80' });
      expect(last.items).toHaveLength(50);
      const beyond = await users.listForAdmin(me, { page: '81' });
      expect(beyond).toMatchObject({ total: 4000, page: 81, items: [] });
    });

    it('khóa rồi mở khóa người R-08 → được; lọc status=locked thấy người đó', async () => {
      const me = await actor('T-HQ-01');
      const target = await staffOfRegion('R-08');
      await users.setLocked(me, target.id, true);
      expect(await statusOf(target.id)).toBe('locked');
      const locked = await users.listForAdmin(me, { status: 'locked' });
      expect(locked.items.map((r) => r.id)).toContain(target.id);
      expect(locked.items.every((r) => r.status === 'locked')).toBe(true);
      await users.setLocked(me, target.id, false);
      expect(await statusOf(target.id)).toBe('active');
    });

    it('mở khóa người đã nghỉ (retired) → 400 RETIRED, vẫn là retired', async () => {
      const me = await actor('T-HQ-01');
      const target = await staffOfRegion('R-08');
      await prisma.user.update({ where: { id: target.id }, data: { status: 'retired' } });
      expect(await httpErrorOf(users.setLocked(me, target.id, false))).toEqual({
        status: 400,
        message: 'RETIRED',
      });
      expect(await statusOf(target.id)).toBe('retired');
    });

    it.each([
      ['pageSize 51', { pageSize: '51' }],
      ['page 0', { page: '0' }],
      ['page chữ', { page: 'abc' }],
      ['facilityId không phải uuid', { facilityId: 'F-TEST-01' }],
    ])('query sai (%s) → 400', async (_label, query) => {
      const me = await actor('T-HQ-01');
      expect((await httpErrorOf(users.listForAdmin(me, query))).status).toBe(400);
    });

    it('chi tiết id không tồn tại → 404', async () => {
      const me = await actor('T-HQ-01');
      const missing = '00000000-0000-4000-8000-000000000000';
      expect((await httpErrorOf(users.getForAdmin(me, missing))).status).toBe(404);
    });
  });
});
