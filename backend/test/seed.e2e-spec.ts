import { PrismaClient } from '@prisma/client';
import { ADMIN_ROLES, ROLES } from '@shisetsu/shared';
import { seed } from '../prisma/seed';

const EXPECTED = { regions: 8, facilities: 239, users: 4000 };

describe('seed (DB test thật)', () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });

  beforeAll(async () => {
    await prisma.user.deleteMany();
    await prisma.facility.deleteMany();
    await prisma.region.deleteMany();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('lần 1: 8 khu vực, 239 cơ sở, 4.000 nhân viên (đếm thật trong DB)', async () => {
    const started = Date.now();
    await expect(seed(prisma)).resolves.toEqual(EXPECTED);
    console.log(`seed lần 1: ${Date.now() - started} ms`);

    expect(await prisma.region.count()).toBe(8);
    expect(await prisma.facility.count()).toBe(239);
    expect(await prisma.facility.count({ where: { type: 'care' } })).toBe(230);
    expect(await prisma.user.count()).toBe(4000);
  }, 60_000);

  it('đủ 4 vai trò; 0 nhân viên thiếu cơ sở; 0 quản trị thiếu email', async () => {
    for (const role of ROLES) {
      expect(await prisma.user.count({ where: { role } })).toBeGreaterThan(0);
    }
    const noFacility = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM users WHERE facility_id IS NULL`;
    expect(Number(noFacility[0].n)).toBe(0);
    expect(
      await prisma.user.count({ where: { role: { in: [...ADMIN_ROLES] }, email: null } }),
    ).toBe(0);
  });

  it('mỗi cơ sở chăm sóc có trưởng cơ sở là facility_manager của chính cơ sở đó', async () => {
    const care = await prisma.facility.findMany({
      where: { type: 'care' },
      include: { manager: true },
    });
    for (const f of care) {
      expect(f.manager?.role).toBe('facility_manager');
      expect(f.manager?.facilityId).toBe(f.id);
    }
  });

  it('4 tài khoản test đúng vai trò và cơ sở; T-STAFF-01 không email', async () => {
    const users = await prisma.user.findMany({
      where: { employeeCode: { in: ['T-HQ-01', 'T-AREA-01', 'T-FAC-01', 'T-STAFF-01'] } },
      include: { facility: { include: { region: true } } },
    });
    const byCode = Object.fromEntries(users.map((u) => [u.employeeCode, u]));
    expect(byCode['T-HQ-01']).toMatchObject({ role: 'hq_admin', email: 't-hq-01@example.com' });
    expect(byCode['T-HQ-01'].facility).toMatchObject({ code: 'HQ-001', type: 'headquarters' });
    expect(byCode['T-AREA-01'].role).toBe('area_admin');
    expect(byCode['T-AREA-01'].facility.code).toBe('AO-01');
    expect(byCode['T-AREA-01'].facility.region?.code).toBe('R-01');
    expect(byCode['T-FAC-01'].role).toBe('facility_manager');
    expect(byCode['T-FAC-01'].facility.code).toBe('F-TEST-01');
    expect(byCode['T-STAFF-01']).toMatchObject({ role: 'staff', email: null });
    expect(byCode['T-STAFF-01'].facility.code).toBe('F-TEST-01');
  });

  it('lần 2: không tạo trùng — số đếm vẫn như lần 1', async () => {
    const started = Date.now();
    await expect(seed(prisma)).resolves.toEqual(EXPECTED);
    console.log(`seed lần 2: ${Date.now() - started} ms`);
    expect(await prisma.user.count()).toBe(4000);
    expect(await prisma.facility.count()).toBe(239);
    expect(await prisma.region.count()).toBe(8);
  }, 60_000);
});
