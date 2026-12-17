import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { UserStatus } from '@prisma/client';
import type { LockReason, LoginRequest, LoginResponse } from '@shisetsu/shared';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { accountLocked, invalidCredentials, mfaRequired } from '../common/errors/app-exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { isLockDateReached } from '../common/time/tokyo-date';
import type { AuthUser } from '../permissions/current-user';
import { ScopeService } from '../permissions/scope.service';
import { SettingsService } from '../permissions/settings.service';
import { PASSWORD_VERIFIER, type PasswordVerifier } from './password-verifier';
import { SessionsService } from './sessions.service';

export const MAX_DEVICE_LENGTH = 100;
export const MAX_LOGGED_CODE_LENGTH = 64;
const TOO_MANY_FAILURES: LockReason = 'too_many_failures';

/** Request facts recorded with sessions and audit rows. */
export interface RequestContext {
  ip: string | null;
  userAgent: string | null;
}

interface LoginUser {
  id: string;
  employeeCode: string;
  name: string;
  displayName: string | null;
  role: string;
  facilityId: string;
  status: UserStatus;
  lockDate: Date | null;
}

const LOGIN_USER_SELECT = {
  id: true,
  employeeCode: true,
  name: true,
  displayName: true,
  role: true,
  facilityId: true,
  status: true,
  lockDate: true,
} as const;

const uuidSchema = z.uuid();

const truncate = (value: string, max: number): string =>
  value.length > max ? value.slice(0, max) : value;

/** Device label: what the app sent, else the User-Agent; at most 100 characters. */
export function deviceOf(device: string | undefined, userAgent: string | null): string | null {
  const value = device?.trim() || userAgent?.trim() || '';
  return value ? truncate(value, MAX_DEVICE_LENGTH) : null;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly scope: ScopeService,
    @Inject(PASSWORD_VERIFIER) private readonly verifier: PasswordVerifier,
  ) {}

  /**
   * Employee code + password login. Password checking is delegated to the PasswordVerifier
   * (Auth0); failed attempts are counted per person here, across all devices and IPs.
   *
   * - unknown code and wrong password → the same 401 INVALID_CREDENTIALS;
   * - locked / retired / lock date reached → 403 ACCOUNT_LOCKED without asking the verifier;
   * - the N-th consecutive wrong password locks the account (admin unlock only) → 403;
   * - verifier unavailable → 503, not counted as a failure, nothing audited.
   */
  async login(input: LoginRequest, ctx: RequestContext): Promise<LoginResponse> {
    const device = deviceOf(input.device, ctx.userAgent);
    const base = { ip: ctx.ip, device };

    const user = await this.findByEmployeeCode(input.employeeCode);
    if (!user) {
      await this.audit.record({
        ...base,
        action: 'login_failed',
        actorUserId: null,
        details: {
          employeeCode: truncate(input.employeeCode, MAX_LOGGED_CODE_LENGTH),
          reason: 'unknown_user',
        },
      });
      throw invalidCredentials();
    }

    const self = { ...base, actorUserId: user.id, targetUserId: user.id, facilityId: user.facilityId };
    const blockedReason = blockReasonOf(user);
    if (blockedReason) {
      await this.audit.record({ ...self, action: 'login_blocked', details: { reason: blockedReason } });
      throw accountLocked();
    }

    // Throws ServiceUnavailableException when Auth0 cannot answer: propagated as 503 untouched.
    const result = await this.verifier.verify({
      username: user.employeeCode,
      password: input.password,
      ip: ctx.ip,
    });

    switch (result) {
      case 'ok':
        return this.succeed(user, self);
      case 'invalid':
        return this.fail(user, self);
      case 'too_many_attempts':
        // Auth0's own per user + IP block. Our counter is left as is.
        await this.audit.record({ ...self, action: 'login_blocked', details: { reason: 'auth0_blocked' } });
        throw accountLocked();
      case 'mfa_required':
        // The password was right, so the failure streak ends here.
        // TODO(#22229): continue with the second factor instead of rejecting.
        await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0 } });
        throw mfaRequired();
      default:
        throw new Error(`Unexpected password check result: ${String(result)}`);
    }
  }

  /** Revokes the caller's current session. */
  async logout(token: string, user: AuthUser, ctx: RequestContext): Promise<void> {
    const revoked = await this.sessions.revoke(token);
    await this.audit.record({
      action: 'logout',
      actorUserId: user.id,
      targetUserId: user.id,
      facilityId: user.facilityId,
      ip: ctx.ip,
      device: deviceOf(undefined, ctx.userAgent),
      details: { revokedSessions: revoked ? 1 : 0 },
    });
  }

  /**
   * Revokes every session of `targetUserId`: the next request from any of their devices gets 401.
   * The route requires `account.manage`; here the target must be inside the actor's scope
   * (out of scope or missing → 404, so existence is not revealed).
   */
  async forceLogout(
    actor: AuthUser,
    targetUserId: string,
    ctx: RequestContext,
  ): Promise<{ revokedSessions: number }> {
    if (!uuidSchema.safeParse(targetUserId).success) throw new NotFoundException('Not found');
    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, facilityId: true },
    });
    if (!target) throw new NotFoundException('Not found');
    await this.scope.assertCan(actor, 'account.manage', { facilityId: target.facilityId });

    return this.prisma.$transaction(async (tx) => {
      const revokedSessions = await this.sessions.revokeAllForUser(target.id, tx);
      await this.audit.record(
        {
          action: 'force_logout',
          actorUserId: actor.id,
          targetUserId: target.id,
          facilityId: target.facilityId,
          ip: ctx.ip,
          device: deviceOf(undefined, ctx.userAgent),
          details: { revokedSessions },
        },
        tx,
      );
      return { revokedSessions };
    });
  }

  /**
   * Looks up an employee code case-insensitively, because Auth0 usernames are case-insensitive
   * (stored lowercase): "t-hq-01" and "T-HQ-01" are the same login. employee_code is unique
   * case-sensitively in the database, so two codes differing only in case would share one Auth0
   * account; that ambiguous case is refused like an unknown code (and logged for admins).
   * Raw SQL with a bound parameter: Prisma's `mode: 'insensitive'` uses ILIKE, where `%` and `_`
   * in the input would act as wildcards.
   */
  private async findByEmployeeCode(code: string): Promise<LoginUser | null> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM users WHERE lower(employee_code) = lower(${code}) LIMIT 2`;
    if (rows.length !== 1) {
      if (rows.length > 1) this.logger.warn('Employee code matches several users ignoring case');
      return null;
    }
    return this.prisma.user.findUnique({ where: { id: rows[0].id }, select: LOGIN_USER_SELECT });
  }

  private async succeed(
    user: LoginUser,
    self: { ip: string | null; device: string | null },
  ): Promise<LoginResponse> {
    const now = new Date();
    const session = await this.prisma.$transaction(async (tx) => {
      // Conditional on `active`: a concurrent attempt may have locked the account meanwhile.
      const { count } = await tx.user.updateMany({
        where: { id: user.id, status: 'active' },
        data: { failedLoginCount: 0, lastLoginAt: now },
      });
      if (count !== 1) return null;
      const created = await this.sessions.create(user.id, self, tx, now);
      await this.audit.record(
        {
          ...self,
          action: 'login_succeeded',
          actorUserId: user.id,
          targetUserId: user.id,
          facilityId: user.facilityId,
        },
        tx,
      );
      return created;
    });
    if (!session) throw accountLocked();

    return {
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
      user: {
        id: user.id,
        employeeCode: user.employeeCode,
        name: user.name,
        displayName: user.displayName,
        role: user.role,
      },
    };
  }

  private async fail(
    user: LoginUser,
    self: {
      ip: string | null;
      device: string | null;
      actorUserId: string;
      targetUserId: string;
      facilityId: string;
    },
  ): Promise<never> {
    // Atomic increment: concurrent wrong attempts each get a distinct new value.
    const { failedLoginCount } = await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    await this.audit.record({
      ...self,
      action: 'login_failed',
      details: { reason: 'invalid_password', failedCount: failedLoginCount },
    });

    const maxAttempts = await this.settings.getLoginMaxAttempts();
    if (failedLoginCount < maxAttempts) throw invalidCredentials();

    await this.prisma.$transaction(async (tx) => {
      // Only the attempt that flips active → locked writes account_locked (exactly once).
      const { count } = await tx.user.updateMany({
        where: { id: user.id, status: 'active' },
        data: { status: 'locked', lockedAt: new Date(), lockReason: TOO_MANY_FAILURES },
      });
      if (count !== 1) return;
      const revokedSessions = await this.sessions.revokeAllForUser(user.id, tx);
      await this.audit.record(
        {
          ...self,
          action: 'account_locked',
          actorUserId: null,
          details: { reason: TOO_MANY_FAILURES, failedCount: failedLoginCount, revokedSessions },
        },
        tx,
      );
    });
    throw accountLocked();
  }
}

/** Why a user may not log in at all, or null. */
function blockReasonOf(user: LoginUser): string | null {
  if (user.status === 'locked') return 'locked';
  if (user.status === 'retired') return 'retired';
  if (user.status !== 'active') return 'inactive';
  if (isLockDateReached(user.lockDate)) return 'lock_date_reached';
  return null;
}
