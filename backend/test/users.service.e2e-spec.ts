import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../src/app.module';
import { isCheckViolation, UsersService } from '../src/users/users.service';

/** Bắt lỗi BadRequest của service và trả message (VALIDATION qua filter). */
async function badRequestOf(p: Promise<unknown>): Promise<string> {
  const err = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(BadRequestException);
  return (err as BadRequestException).message;
}

describe('UsersService.create (DB test thật)', () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  let service: UsersService;
  let careId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    service = moduleRef.get(UsersService);

    await prisma.user.deleteMany();
    await prisma.facility.deleteMany();
    await prisma.region.deleteMany();
    const region = await prisma.region.create({ data: { code: 'R-E2E', name: 'テストエリア' } });
    await prisma.facility.create({
      data: { code: 'HQ-E2E', name: '本社', type: 'headquarters' },
    });
    await prisma.facility.create({
      data: { code: 'AO-E2E', name: 'エリア事務所', type: 'area_office', regionId: region.id },
    });
    const care = await prisma.facility.create({
      data: { code: 'CB-E2E', name: 'ケア施設', type: 'care', regionId: region.id },
    });
    careId = care.id;
    await prisma.facility.create({
      data: {
        code: 'CB-CLOSED',
        name: '閉鎖施設',
        type: 'care',
        regionId: region.id,
        status: 'closed',
      },
    });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const staff = {
    employeeCode: 'E2E-S-01',
    name: '山田 太郎',
    role: 'staff',
    facilityCode: 'CB-E2E',
  };

  it('staff không email: lưu được, đúng cơ sở, email null, trạng thái active', async () => {
    const user = await service.create(staff);
    expect(user).toMatchObject({
      employeeCode: 'E2E-S-01',
      role: 'staff',
      facilityId: careId,
      email: null,
      status: 'active',
      employmentType: 'full_time',
    });
  });

  it('facility_manager thiếu email → VALIDATION (ADMIN_EMAIL_REQUIRED), không có dòng mới', async () => {
    const before = await prisma.user.count();
    const msg = await badRequestOf(
      service.create({ ...staff, employeeCode: 'E2E-M-01', role: 'facility_manager' }),
    );
    expect(msg).toContain('ADMIN_EMAIL_REQUIRED');
    expect(await prisma.user.count()).toBe(before);
  });

  it('facility_manager có email ở cơ sở chăm sóc → lưu được', async () => {
    const user = await service.create({
      ...staff,
      employeeCode: 'E2E-M-02',
      role: 'facility_manager',
      email: 'E2E-M-02@Example.com',
    });
    expect(user.email).toBe('e2e-m-02@example.com');
  });

  it('hq_admin ở cơ sở chăm sóc → VALIDATION ROLE_FACILITY_MISMATCH', async () => {
    const msg = await badRequestOf(
      service.create({
        ...staff,
        employeeCode: 'E2E-H-01',
        role: 'hq_admin',
        email: 'h1@example.com',
      }),
    );
    expect(msg).toBe('ROLE_FACILITY_MISMATCH');
    expect(await prisma.user.findUnique({ where: { employeeCode: 'E2E-H-01' } })).toBeNull();
  });

  it('hq_admin ở 本社, area_admin ở văn phòng khu vực → lưu được', async () => {
    await service.create({
      ...staff,
      employeeCode: 'E2E-H-02',
      role: 'hq_admin',
      email: 'h2@example.com',
      facilityCode: 'HQ-E2E',
    });
    await service.create({
      ...staff,
      employeeCode: 'E2E-A-01',
      role: 'area_admin',
      email: 'a1@example.com',
      facilityCode: 'AO-E2E',
    });
    expect(
      await prisma.user.count({ where: { employeeCode: { in: ['E2E-H-02', 'E2E-A-01'] } } }),
    ).toBe(2);
  });

  it('cơ sở không tồn tại → VALIDATION FACILITY_NOT_FOUND', async () => {
    const msg = await badRequestOf(
      service.create({ ...staff, employeeCode: 'E2E-S-09', facilityCode: 'KHONG-CO' }),
    );
    expect(msg).toBe('FACILITY_NOT_FOUND');
  });

  it('cơ sở đã đóng → VALIDATION FACILITY_CLOSED', async () => {
    const msg = await badRequestOf(
      service.create({ ...staff, employeeCode: 'E2E-S-08', facilityCode: 'CB-CLOSED' }),
    );
    expect(msg).toBe('FACILITY_CLOSED');
  });

  it('mã NV trùng → VALIDATION DUPLICATE', async () => {
    const msg = await badRequestOf(service.create({ ...staff, name: '別人' }));
    expect(msg).toBe('DUPLICATE');
  });

  it('email trùng (khác hoa thường) → VALIDATION DUPLICATE; nhiều staff không email vẫn được', async () => {
    const msg = await badRequestOf(
      service.create({ ...staff, employeeCode: 'E2E-S-02', email: 'H2@EXAMPLE.COM' }),
    );
    expect(msg).toBe('DUPLICATE');
    await service.create({ ...staff, employeeCode: 'E2E-S-03' });
    expect(await prisma.user.count({ where: { email: null } })).toBeGreaterThanOrEqual(2);
  });

  it('tạo thẳng bằng Prisma (bỏ qua service) quản trị không email → DB từ chối', async () => {
    const roles = ['hq_admin', 'area_admin', 'facility_manager'] as const;
    for (const [i, role] of roles.entries()) {
      await expect(
        prisma.user.create({
          data: { employeeCode: `E2E-X-0${i}`, name: 'x', role, facilityId: careId },
        }),
      ).rejects.toThrow(/users_admin_email_required/);
    }
    expect(await prisma.user.count({ where: { employeeCode: { startsWith: 'E2E-X-' } } })).toBe(0);
  });

  it.each([
    ['rỗng', ''],
    ['chỉ khoảng trắng', '   '],
  ])('tạo thẳng bằng Prisma facility_manager có email %s → DB từ chối', async (_label, email) => {
    await expect(
      prisma.user.create({
        data: {
          employeeCode: 'E2E-BLANK',
          name: 'x',
          role: 'facility_manager',
          email,
          facilityId: careId,
        },
      }),
    ).rejects.toThrow(/users_admin_email_required/);
    expect(await prisma.user.findUnique({ where: { employeeCode: 'E2E-BLANK' } })).toBeNull();
  });

  it('đổi staff → facility_manager khi chưa có email → DB từ chối (service nhận ra là lỗi CHECK)', async () => {
    const err = await prisma.user
      .update({ where: { employeeCode: 'E2E-S-01' }, data: { role: 'facility_manager' } })
      .catch((e: unknown) => e);
    expect(String(err)).toMatch(/users_admin_email_required/);
    expect(isCheckViolation(err)).toBe(true);
    const user = await prisma.user.findUnique({ where: { employeeCode: 'E2E-S-01' } });
    expect(user?.role).toBe('staff');
  });

  it('user không có cơ sở → DB từ chối (facility_id NOT NULL)', async () => {
    await expect(
      prisma.$executeRaw`INSERT INTO users (id, employee_code, name, role, updated_at)
        VALUES (gen_random_uuid(), 'E2E-NOFAC', 'x', 'staff', now())`,
    ).rejects.toThrow(/23502/);
    expect(await prisma.user.findUnique({ where: { employeeCode: 'E2E-NOFAC' } })).toBeNull();
  });

  it('cơ sở chăm sóc không có khu vực → DB từ chối (facilities_region_required)', async () => {
    await expect(
      prisma.facility.create({ data: { code: 'CB-NOREG', name: 'x', type: 'care' } }),
    ).rejects.toThrow(/facilities_region_required/);
  });
});
