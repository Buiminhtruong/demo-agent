import { PrismaClient } from '@prisma/client';
import { loadConfig, loadEnvFileIfPresent } from '../src/common/config/app-config';
import { buildSeedData } from './seed-data';

const BATCH_SIZE = 1000;

const toDate = (ymd: string | null): Date | null => (ymd ? new Date(`${ymd}T00:00:00Z`) : null);

/** Nạp dữ liệu mẫu theo lô; `skipDuplicates` theo mã nên chạy nhiều lần không bị trùng. Trả số đếm thật trong DB. */
export async function seed(
  prisma: PrismaClient,
): Promise<{ regions: number; facilities: number; users: number }> {
  const data = buildSeedData();

  await prisma.region.createMany({ data: data.regions, skipDuplicates: true });
  const regionIds = new Map(
    (
      await prisma.region.findMany({ where: { code: { in: data.regions.map((r) => r.code) } } })
    ).map((r) => [r.code, r.id]),
  );

  await prisma.facility.createMany({
    data: data.facilities.map((f) => ({
      code: f.code,
      name: f.name,
      type: f.type,
      regionId: f.regionCode ? regionIds.get(f.regionCode) : null,
    })),
    skipDuplicates: true,
  });
  const facilityIds = new Map(
    (
      await prisma.facility.findMany({
        where: { code: { in: data.facilities.map((f) => f.code) } },
        select: { id: true, code: true },
      })
    ).map((f) => [f.code, f.id]),
  );

  for (let i = 0; i < data.users.length; i += BATCH_SIZE) {
    await prisma.user.createMany({
      data: data.users.slice(i, i + BATCH_SIZE).map((u) => ({
        employeeCode: u.employeeCode,
        name: u.name,
        email: u.email,
        role: u.role,
        title: u.title,
        employmentType: u.employmentType,
        facilityId: facilityIds.get(u.facilityCode) as string,
        lockDate: toDate(u.lockDate),
      })),
      skipDuplicates: true,
    });
  }

  // Gán trưởng cơ sở bằng một câu UPDATE (thay vì 230 câu).
  const managed = data.facilities.filter((f) => f.managerEmployeeCode !== null);
  await prisma.$executeRaw`
    UPDATE facilities AS f
    SET manager_user_id = u.id, updated_at = now()
    FROM unnest(${managed.map((f) => f.code)}::text[], ${managed.map((f) => f.managerEmployeeCode)}::text[])
      AS m(facility_code, employee_code)
    JOIN users AS u ON u.employee_code = m.employee_code
    WHERE f.code = m.facility_code AND f.manager_user_id IS DISTINCT FROM u.id`;

  const [regions, facilities, users] = await Promise.all([
    prisma.region.count(),
    prisma.facility.count(),
    prisma.user.count(),
  ]);
  return { regions, facilities, users };
}

async function main(): Promise<void> {
  loadEnvFileIfPresent();
  const prisma = new PrismaClient({ datasourceUrl: loadConfig().databaseUrl });
  const started = Date.now();
  try {
    const counts = await seed(prisma);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(
      `Seed xong (${seconds} giây): ${counts.regions} khu vực, ${counts.facilities} cơ sở, ${counts.users} người dùng`,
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
