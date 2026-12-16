import { PrismaClient } from '@prisma/client';
import { ROLES } from '@shisetsu/shared';
import { seed } from '../prisma/seed';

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

  it('lần 1: tạo 1 khu vực, 2 cơ sở, 4 người dùng — mỗi vai trò đúng 1 người', async () => {
    await expect(seed(prisma)).resolves.toEqual({ regions: 1, facilities: 2, users: 4 });

    const users = await prisma.user.findMany({ include: { facility: true, region: true } });
    expect(users).toHaveLength(4);
    for (const role of ROLES) {
      expect(users.filter((u) => u.role === role)).toHaveLength(1);
    }

    const byCode = Object.fromEntries(users.map((u) => [u.employeeCode, u]));
    expect(byCode['T-FAC-01'].facility?.code).toBe('F-TEST-01');
    expect(byCode['T-STAFF-01'].facility?.code).toBe('F-TEST-01');
    expect(byCode['T-STAFF-01'].email).toBeNull();
    expect(byCode['T-AREA-01'].region?.code).toBe('R-TEST-01');
    expect(byCode['T-HQ-01'].facilityId).toBeNull();
    expect(byCode['T-HQ-01'].email).toBe('hq01@example.com');

    const facilities = await prisma.facility.findMany({ include: { region: true } });
    expect(facilities.map((f) => [f.code, f.region.code]).sort()).toEqual([
      ['F-TEST-01', 'R-TEST-01'],
      ['F-TEST-02', 'R-TEST-01'],
    ]);
  });

  it('lần 2: không tạo trùng — vẫn 4 người dùng, 2 cơ sở, 1 khu vực', async () => {
    await seed(prisma);
    expect(await prisma.user.count()).toBe(4);
    expect(await prisma.facility.count()).toBe(2);
    expect(await prisma.region.count()).toBe(1);
  });
});
