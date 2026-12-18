import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, User } from '@prisma/client';
import {
  adminUserQuerySchema,
  FacilityType,
  LockReason,
  Role,
  userInputSchema,
  UserStatus,
} from '@shisetsu/shared';
import { z } from 'zod';
import { SessionsService } from '../auth/sessions.service';
import { TrustedDevicesService } from '../auth/trusted-devices.service';
import { PrismaService } from '../common/prisma/prisma.service';
import type { AuthUser } from '../permissions/current-user';
import { ScopeService } from '../permissions/scope.service';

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
  /** Tự khóa / mở khóa chính mình. */
  SELF_LOCK: 'SELF_LOCK',
  /** Người đã nghỉ việc: không khóa / mở khóa được. */
  RETIRED: 'RETIRED',
} as const;

const ADMIN_LOCK: LockReason = 'admin';

/** Thứ bậc vai trò (số lớn = cao hơn) cho thao tác khóa. */
const ROLE_RANK: Record<Role, number> = {
  hq_admin: 4,
  area_admin: 3,
  facility_manager: 2,
  staff: 1,
};

/** Một dòng nhân viên trên màn quản trị (A-03/A-04). */
export interface AdminUserRow {
  id: string;
  employeeCode: string;
  name: string;
  role: Role;
  status: UserStatus;
  facilityId: string;
  facilityCode: string;
  facilityName: string;
  email: string | null;
}

export interface AdminUserPage {
  items: AdminUserRow[];
  total: number;
  page: number;
  pageSize: number;
}

const ADMIN_USER_SELECT = {
  id: true,
  employeeCode: true,
  name: true,
  role: true,
  status: true,
  facilityId: true,
  email: true,
  facility: { select: { code: true, name: true } },
} satisfies Prisma.UserSelect;

type AdminUserRecord = Prisma.UserGetPayload<{ select: typeof ADMIN_USER_SELECT }>;

/** Vai trò mà actor được khóa/mở: hq_admin → mọi vai trò; còn lại → chỉ vai trò thấp hơn mình. */
export function lockableRoles(actorRole: Role): Role[] {
  const all = Object.keys(ROLE_RANK) as Role[];
  if (actorRole === 'hq_admin') return all;
  const rank = ROLE_RANK[actorRole];
  if (rank === undefined) return [];
  return all.filter((r) => ROLE_RANK[r] < rank);
}

function toAdminRow(u: AdminUserRecord): AdminUserRow {
  return {
    id: u.id,
    employeeCode: u.employeeCode,
    name: u.name,
    role: u.role,
    status: u.status,
    facilityId: u.facilityId,
    facilityCode: u.facility.code,
    facilityName: u.facility.name,
    email: u.email,
  };
}

const uuidSchema = z.uuid();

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
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly sessions: SessionsService,
    private readonly trustedDevices: TrustedDevicesService,
  ) {}

  /**
   * Danh sách nhân viên trong phạm vi `account.manage` của actor, sắp theo mã NV, chia trang (≤ 50).
   * Không có quyền → 403; query sai → 400; lọc theo cơ sở ngoài phạm vi → 404.
   */
  async listForAdmin(actor: AuthUser, query: unknown): Promise<AdminUserPage> {
    const facilityScope = await this.manageScope(actor);
    const parsed = adminUserQuerySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException(describeIssues(parsed.error.issues));
    const { facilityId, status, page, pageSize } = parsed.data;

    if (facilityId) {
      const facility = await this.prisma.facility.findFirst({
        where: { AND: [facilityScope, { id: facilityId }] },
        select: { id: true },
      });
      if (!facility) throw new NotFoundException('Not found');
    }

    const where: Prisma.UserWhereInput = {
      facility: { is: facilityScope },
      ...(facilityId ? { facilityId } : {}),
      ...(status ? { status } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        select: ADMIN_USER_SELECT,
        orderBy: { employeeCode: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items: rows.map(toAdminRow), total, page, pageSize };
  }

  /** Chi tiết một nhân viên; ngoài phạm vi hoặc không tồn tại → 404; không có quyền → 403. */
  async getForAdmin(actor: AuthUser, userId: string): Promise<AdminUserRow> {
    const facilityScope = await this.manageScope(actor);
    return toAdminRow(await this.findInScope(facilityScope, userId));
  }

  /**
   * Khóa (`locked`) / mở khóa (`active`) một nhân viên.
   * 403 không có quyền; 404 ngoài phạm vi / không tồn tại / vai trò bằng hoặc cao hơn actor (trừ
   * hq_admin); 400 SELF_LOCK khi tự thao tác chính mình; 400 RETIRED khi người đó đã nghỉ việc.
   * Câu ghi tự mang lại mọi điều kiện (phạm vi, chưa nghỉ, vai trò được phép): đối tượng đổi giữa lúc
   * đọc và lúc ghi → 0 dòng → 404, không ghi gì.
   */
  async setLocked(actor: AuthUser, userId: string, locked: boolean): Promise<AdminUserRow> {
    const facilityScope = await this.manageScope(actor);
    if (typeof locked !== 'boolean') throw new BadRequestException('Invalid fields: locked');
    if (userId === actor.id) throw new BadRequestException(USER_ERRORS.SELF_LOCK);

    // Đọc trước chỉ để trả lỗi rõ (404 / RETIRED); quyết định thật nằm ở điều kiện của câu ghi.
    const target = await this.findInScope(facilityScope, userId);
    const allowedRoles = lockableRoles(actor.role);
    if (!allowedRoles.includes(target.role)) throw new NotFoundException('Not found');
    if (target.status === 'retired') throw new BadRequestException(USER_ERRORS.RETIRED);

    // Lock: mark it as an admin lock, end every session (all devices out at once) and forget
    // remembered devices (the next login asks for the emailed code again).
    // Unlock: also clear the failed-login streak, otherwise the next wrong password locks again.
    // TODO(A-04 unlock): unlocking should also clear Auth0's own per user + IP block
    // (Management API `user-blocks`) once the unlock screen is built.
    const now = new Date();
    const data: Prisma.UserUpdateManyMutationInput = locked
      ? { status: 'locked', lockedAt: now, lockReason: ADMIN_LOCK }
      : { status: 'active', failedLoginCount: 0, lockedAt: null, lockReason: null };
    const count = await this.prisma.$transaction(async (tx) => {
      const result = await tx.user.updateMany({
        where: {
          id: target.id,
          facility: { is: facilityScope },
          status: { not: 'retired' },
          role: { in: allowedRoles },
        },
        data,
      });
      if (result.count > 0 && locked) {
        await this.sessions.revokeAllForUser(target.id, tx, now);
        await this.trustedDevices.revokeAllForUser(target.id, tx, now);
      }
      return result.count;
    });
    if (count === 0) throw new NotFoundException('Not found');
    return toAdminRow(await this.findInScope(facilityScope, target.id));
  }

  /** Phạm vi cơ sở của quyền quản lý tài khoản; không có ở đâu cả → 403. */
  private async manageScope(actor: AuthUser): Promise<Prisma.FacilityWhereInput> {
    const where = await this.scope.facilityWhere(actor, 'account.manage');
    if (!where) throw new ForbiddenException('Permission denied');
    return where;
  }

  /** Tìm nhân viên kèm điều kiện phạm vi ngay trong câu truy vấn; id sai dạng / không thấy → 404. */
  private async findInScope(
    facilityScope: Prisma.FacilityWhereInput,
    userId: string,
  ): Promise<AdminUserRecord> {
    if (!uuidSchema.safeParse(userId).success) throw new NotFoundException('Not found');
    const user = await this.prisma.user.findFirst({
      where: { id: userId, facility: { is: facilityScope } },
      select: ADMIN_USER_SELECT,
    });
    if (!user) throw new NotFoundException('Not found');
    return user;
  }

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
