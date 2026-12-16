import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { UsersService } from './users.service';

const careFacility = { id: 'fac-care', code: 'F-TEST-01', type: 'care', status: 'active' };

function makeService(facility: unknown = careFacility, create = jest.fn()) {
  const prisma = {
    facility: { findUnique: jest.fn().mockResolvedValue(facility) },
    user: { create },
  };
  return { service: new UsersService(prisma as unknown as PrismaService), prisma };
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
