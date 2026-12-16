import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, User } from '@prisma/client';
import { FacilityType, Role, userInputSchema } from '@shisetsu/shared';
import type { z } from 'zod';
import { PrismaService } from '../common/prisma/prisma.service';

/** Vai trò ↔ loại cơ sở được phép (staff ở mọi loại). */
const ALLOWED_FACILITY_TYPES: Record<Role, readonly FacilityType[]> = {
  hq_admin: ['headquarters'],
  area_admin: ['area_office'],
  facility_manager: ['care'],
  staff: ['headquarters', 'area_office', 'care'],
};

/** Mã lý do trong message của lỗi VALIDATION (filter đổi BadRequest → `{ code: 'VALIDATION' }`). */
export const USER_ERRORS = {
  FACILITY_NOT_FOUND: 'FACILITY_NOT_FOUND',
  FACILITY_CLOSED: 'FACILITY_CLOSED',
  ROLE_FACILITY_MISMATCH: 'ROLE_FACILITY_MISMATCH',
  DUPLICATE: 'DUPLICATE',
  CONSTRAINT_VIOLATION: 'CONSTRAINT_VIOLATION',
} as const;

/** Chỉ liệt kê trường + loại lỗi, không đưa giá trị người dùng nhập vào message. */
function describeIssues(issues: z.core.$ZodIssue[]): string {
  const parts = issues.map((i) => {
    const reason = i.code === 'custom' ? i.message : i.code;
    return `${i.path.join('.') || '(root)'} (${reason})`;
  });
  return `Invalid fields: ${parts.join(', ')}`;
}

/** Lỗi CHECK của Postgres (23514): Prisma báo bằng P2004 hoặc lỗi không phân loại. */
export function isCheckViolation(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) return err.code === 'P2004';
  if (err instanceof Prisma.PrismaClientUnknownRequestError) {
    return /23514|check constraint/i.test(err.message);
  }
  return false;
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /** Tạo một nhân viên: kiểm dữ liệu nhập + quy tắc vai trò ↔ loại cơ sở; lỗi dữ liệu → BadRequest (VALIDATION). */
  async create(input: unknown): Promise<User> {
    const parsed = userInputSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException(describeIssues(parsed.error.issues));
    const u = parsed.data;

    const facility = await this.prisma.facility.findUnique({ where: { code: u.facilityCode } });
    if (!facility) throw new BadRequestException(USER_ERRORS.FACILITY_NOT_FOUND);
    if (facility.status === 'closed') throw new BadRequestException(USER_ERRORS.FACILITY_CLOSED);
    if (!ALLOWED_FACILITY_TYPES[u.role].includes(facility.type)) {
      throw new BadRequestException(USER_ERRORS.ROLE_FACILITY_MISMATCH);
    }

    try {
      return await this.prisma.user.create({
        data: {
          employeeCode: u.employeeCode,
          name: u.name,
          displayName: u.displayName ?? null,
          email: u.email ?? null,
          role: u.role,
          title: u.title ?? null,
          employmentType: u.employmentType,
          facilityId: facility.id,
          lockDate: u.lockDate ? new Date(`${u.lockDate}T00:00:00Z`) : null,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new BadRequestException(USER_ERRORS.DUPLICATE);
      }
      if (isCheckViolation(err)) throw new BadRequestException(USER_ERRORS.CONSTRAINT_VIOLATION);
      throw err;
    }
  }
}
