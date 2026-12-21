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
import { RealtimeService } from '../realtime/realtime.service';
import { PrismaService } from '../common/prisma/prisma.service';
import type { AuthUser } from '../permissions/current-user';
import { ScopeService } from '../permissions/scope.service';

/** Role ↔ allowed facility types (staff in every type). */
const ALLOWED_FACILITY_TYPES: Record<Role, readonly FacilityType[]> = {
  hq_admin: ['headquarters'],
  area_admin: ['area_office'],
  facility_manager: ['care'],
  staff: ['headquarters', 'area_office', 'care'],
};

/** Reason codes in the message of a VALIDATION error (the filter maps BadRequest → `{ code: 'VALIDATION' }`). */
export const USER_ERRORS = {
  FACILITY_NOT_FOUND: 'FACILITY_NOT_FOUND',
  FACILITY_CLOSED: 'FACILITY_CLOSED',
  ROLE_FACILITY_MISMATCH: 'ROLE_FACILITY_MISMATCH',
  DUPLICATE: 'DUPLICATE',
  CONSTRAINT_VIOLATION: 'CONSTRAINT_VIOLATION',
  /** Locking / unlocking oneself. */
  SELF_LOCK: 'SELF_LOCK',
  /** Retired employee: cannot be locked / unlocked or get a temporary password. */
  RETIRED: 'RETIRED',
  /** Issuing a temporary password to oneself (use the password change instead). */
  SELF_TEMP_PASSWORD: 'SELF_TEMP_PASSWORD',
} as const;

const ADMIN_LOCK: LockReason = 'admin';

/** Role rank (higher number = higher role) for locking. */
const ROLE_RANK: Record<Role, number> = {
  hq_admin: 4,
  area_admin: 3,
  facility_manager: 2,
  staff: 1,
};

/** One employee row of the admin screens (A-03/A-04). */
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

/**
 * Roles the actor may lock/unlock (and issue temporary passwords to): hq_admin → every role;
 * others → only roles below their own.
 */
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

/** Lists fields + issue kinds only; never puts typed values in the message. */
function describeIssues(issues: z.core.$ZodIssue[]): string {
  const parts = issues.map((i) => {
    const reason = i.code === 'custom' ? i.message : i.code;
    return `${i.path.join('.') || '(root)'} (${reason})`;
  });
  return `Invalid fields: ${parts.join(', ')}`;
}

/** Postgres CHECK violation (23514): Prisma reports P2004 or an unclassified error. */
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
    private readonly realtime: RealtimeService,
  ) {}

  /**
   * Employees within the actor's `account.manage` scope, sorted by employee code, paged (≤ 50).
   * No permission → 403; bad query → 400; filter on a facility out of scope → 404.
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

  /** One employee; out of scope or missing → 404; no permission → 403. */
  async getForAdmin(actor: AuthUser, userId: string): Promise<AdminUserRow> {
    const facilityScope = await this.manageScope(actor);
    return toAdminRow(await this.findInScope(facilityScope, userId));
  }

  /**
   * Locks (`locked`) / unlocks (`active`) an employee.
   * 403 no permission; 404 out of scope / missing / role equal to or above the actor (except
   * hq_admin); 400 SELF_LOCK on oneself; 400 RETIRED when the person has retired.
   * The write repeats every condition (scope, not retired, allowed role): if the target changes
   * between the read and the write → 0 rows → 404, nothing written.
   */
  async setLocked(actor: AuthUser, userId: string, locked: boolean): Promise<AdminUserRow> {
    const facilityScope = await this.manageScope(actor);
    if (typeof locked !== 'boolean') throw new BadRequestException('Invalid fields: locked');
    if (userId === actor.id) throw new BadRequestException(USER_ERRORS.SELF_LOCK);

    // Read first only for a clear error (404 / RETIRED); the real decision is the write's condition.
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
    const { count, revokedIds } = await this.prisma.$transaction(async (tx) => {
      const result = await tx.user.updateMany({
        where: {
          id: target.id,
          facility: { is: facilityScope },
          status: { not: 'retired' },
          role: { in: allowedRoles },
        },
        data,
      });
      if (result.count === 0 || !locked) return { count: result.count, revokedIds: [] };
      const ids = await this.sessions.revokeAllForUser(target.id, tx, now);
      await this.trustedDevices.revokeAllForUser(target.id, tx, now);
      return { count: result.count, revokedIds: ids };
    });
    if (count === 0) throw new NotFoundException('Not found');
    // After the commit: the locked person's open app connections are cut at once.
    this.realtime.revokeSessions(revokedIds, 'locked');
    return toAdminRow(await this.findInScope(facilityScope, target.id));
  }

  /** Facility scope of the account management permission; none anywhere → 403. */
  private async manageScope(actor: AuthUser): Promise<Prisma.FacilityWhereInput> {
    const where = await this.scope.facilityWhere(actor, 'account.manage');
    if (!where) throw new ForbiddenException('Permission denied');
    return where;
  }

  /** Finds an employee with the scope condition in the query; malformed id / not found → 404. */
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

  /** Creates an employee: checks the input + role ↔ facility type rule; bad data → BadRequest (VALIDATION). */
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
