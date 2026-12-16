import { PrismaClient } from '@prisma/client';
import type { Role } from '@shisetsu/shared';
import { loadConfig, loadEnvFileIfPresent } from '../src/common/config/app-config';

const REGION = { code: 'R-TEST-01', name: '関東エリア' };

const FACILITIES = [
  { code: 'F-TEST-01', name: 'テスト施設A' },
  { code: 'F-TEST-02', name: 'テスト施設B' },
];

interface SeedUser {
  employeeCode: string;
  name: string;
  role: Role;
  regionCode?: string;
  facilityCode?: string;
  email: string | null;
}

const USERS: SeedUser[] = [
  {
    employeeCode: 'T-HQ-01',
    name: 'テスト本部管理者',
    role: 'hq_admin',
    email: 'hq01@example.com',
  },
  {
    employeeCode: 'T-AREA-01',
    name: 'テストエリア管理者',
    role: 'area_admin',
    regionCode: 'R-TEST-01',
    email: 'area01@example.com',
  },
  {
    employeeCode: 'T-FAC-01',
    name: 'テスト施設長',
    role: 'facility_manager',
    facilityCode: 'F-TEST-01',
    email: 'fac01@example.com',
  },
  {
    employeeCode: 'T-STAFF-01',
    name: 'テスト職員',
    role: 'staff',
    facilityCode: 'F-TEST-01',
    email: null,
  },
];

/** Tạo dữ liệu mẫu; upsert theo mã nên chạy nhiều lần không bị trùng. */
export async function seed(
  prisma: PrismaClient,
): Promise<{ regions: number; facilities: number; users: number }> {
  const region = await prisma.region.upsert({
    where: { code: REGION.code },
    update: { name: REGION.name },
    create: REGION,
  });
  const regionIds: Record<string, string> = { [region.code]: region.id };

  const facilityIds: Record<string, string> = {};
  for (const f of FACILITIES) {
    const data = { name: f.name, regionId: region.id };
    const facility = await prisma.facility.upsert({
      where: { code: f.code },
      update: data,
      create: { code: f.code, ...data },
    });
    facilityIds[facility.code] = facility.id;
  }

  for (const u of USERS) {
    const data = {
      name: u.name,
      role: u.role,
      email: u.email,
      regionId: u.regionCode ? regionIds[u.regionCode] : null,
      facilityId: u.facilityCode ? facilityIds[u.facilityCode] : null,
    };
    await prisma.user.upsert({
      where: { employeeCode: u.employeeCode },
      update: data,
      create: { employeeCode: u.employeeCode, ...data },
    });
  }

  return { regions: 1, facilities: FACILITIES.length, users: USERS.length };
}

async function main(): Promise<void> {
  loadEnvFileIfPresent();
  const prisma = new PrismaClient({ datasourceUrl: loadConfig().databaseUrl });
  try {
    const counts = await seed(prisma);
    console.log(
      `Seed xong: ${counts.regions} khu vực, ${counts.facilities} cơ sở, ${counts.users} người dùng`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}
