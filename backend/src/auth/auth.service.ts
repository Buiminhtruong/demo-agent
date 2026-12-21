import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Role, UserStatus } from '@prisma/client';
import {
  maskEmail,
  MFA_CODE_TTL_MINUTES,
  MFA_MAX_ATTEMPTS,
  mfaCodeEmail,
  type LockReason,
  type LoginRequest,
  type LoginResponse,
  type LoginSuccessResponse,
  type MfaChallengeResponse,
  type MfaResendRequest,
  type MfaVerifyRequest,
  type MfaVerifyResponse,
} from '@shisetsu/shared';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import {
  accountLocked,
  currentPasswordInvalid,
  invalidCredentials,
  mfaChallengeExpired,
  mfaCodeInvalid,
  mfaRequired,
  mfaResendTooSoon,
  mfaUnavailable,
  tempPasswordExpired,
} from '../common/errors/app-exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { isLockDateReached } from '../common/time/tokyo-date';
import type { AuthUser } from '../permissions/current-user';
import { ScopeService } from '../permissions/scope.service';
import { SettingsService } from '../permissions/settings.service';
import { RealtimeService } from '../realtime/realtime.service';
import { MAIL_SENDER, type MailSender } from '../mail/mail-sender';
import { lockableRoles } from '../users/users.service';
import {
  canEverResend,
  LoginChallengesService,
  resendAvailableAtOf,
  type CreatedChallenge,
  type SentCode,
} from './login-challenges.service';
import { isTwoFactorRequired, mfaCodeMatches } from './mfa-code';
import { PASSWORD_VERIFIER, type PasswordVerifier } from './password-verifier';
import { SessionsService } from './sessions.service';
import { TrustedDevicesService } from './trusted-devices.service';

export const MAX_DEVICE_LENGTH = 100;
export const MAX_LOGGED_CODE_LENGTH = 64;
const TOO_MANY_FAILURES: LockReason = 'too_many_failures';

/** Request facts recorded with sessions and audit rows. */
export interface RequestContext {
  ip: string | null;
  userAgent: string | null;
}

export interface LoginUser {
  id: string;
  employeeCode: string;
  name: string;
  displayName: string | null;
  role: Role;
  facilityId: string;
  status: UserStatus;
  lockDate: Date | null;
  email: string | null;
  twoFactorEnabled: boolean;
  passwordChangeRequired: boolean;
  tempPasswordExpiresAt: Date | null;
}

export const LOGIN_USER_SELECT = {
  id: true,
  employeeCode: true,
  name: true,
  displayName: true,
  role: true,
  facilityId: true,
  status: true,
  lockDate: true,
  email: true,
  twoFactorEnabled: true,
  passwordChangeRequired: true,
  tempPasswordExpiresAt: true,
} as const;

/** Audit fields of a request by a known user about themself. */
export interface SelfContext {
  ip: string | null;
  device: string | null;
  actorUserId: string;
  targetUserId: string;
  facilityId: string;
}

const uuidSchema = z.uuid();

export const truncate = (value: string, max: number): string =>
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
    private readonly challenges: LoginChallengesService,
    private readonly trustedDevices: TrustedDevicesService,
    @Inject(PASSWORD_VERIFIER) private readonly verifier: PasswordVerifier,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    private readonly realtime: RealtimeService,
  ) {}

  /**
   * Employee code + password login. Password checking is delegated to the PasswordVerifier
   * (Auth0); failed attempts are counted per person here, across all devices and IPs.
   *
   * - unknown code and wrong password → the same 401 INVALID_CREDENTIALS;
   * - locked / retired / lock date reached → 403 ACCOUNT_LOCKED without asking the verifier;
   * - the N-th consecutive wrong password locks the account (admin unlock only) → 403;
   * - verifier unavailable → 503, not counted as a failure, nothing audited;
   * - right password and a code required (#22229) → a code is emailed and the answer is a
   *   challenge without a token, unless a valid remembered-device token was sent;
   * - right temporary password past its validity (#22230) → 403 TEMP_PASSWORD_EXPIRED, not
   *   counted; a valid one gives a session with `passwordChangeRequired: true`.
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

    const self: SelfContext = {
      ...base,
      actorUserId: user.id,
      targetUserId: user.id,
      facilityId: user.facilityId,
    };
    const blockedReason = blockReasonOf(user);
    if (blockedReason) {
      await this.audit.record({
        ...self,
        action: 'login_blocked',
        details: { reason: blockedReason },
      });
      throw accountLocked();
    }

    // Reserve an attempt slot BEFORE asking Auth0: parallel guesses can never get more than
    // `maxAttempts` answers. Each slot is either cleared (right password), kept (wrong password)
    // or given back (no answer).
    const maxAttempts = await this.settings.getLoginMaxAttempts();
    const attempt = await this.reserveAttempt(user.id, maxAttempts);
    if (attempt === null) {
      // No slot left: the account was locked meanwhile, or every remaining slot is held by an
      // attempt still waiting for Auth0. Not locked here, since one of those may be right.
      await this.audit.record({
        ...self,
        action: 'login_blocked',
        details: { reason: 'attempt_limit' },
      });
      throw accountLocked();
    }

    let result: Awaited<ReturnType<PasswordVerifier['verify']>>;
    try {
      result = await this.verifier.verify({
        username: user.employeeCode,
        password: input.password,
        ip: ctx.ip,
      });
    } catch (err) {
      // Auth0 could not answer (503): not a failed attempt.
      await this.releaseAttempt(user.id);
      throw err;
    }

    switch (result) {
      case 'ok':
        if (isTempPasswordExpired(user)) {
          // Right temporary password, but too old: not a failed attempt.
          await this.releaseAttempt(user.id);
          await this.blocked(self, 'temp_password_expired');
          throw tempPasswordExpired();
        }
        return this.afterRightPassword(user, self, input.trustedDeviceToken);
      case 'invalid':
        return this.fail(self, attempt, maxAttempts);
      case 'too_many_attempts':
        // Auth0's own per user + IP block: not counted by us.
        await this.releaseAttempt(user.id);
        await this.audit.record({
          ...self,
          action: 'login_blocked',
          details: { reason: 'auth0_blocked' },
        });
        throw accountLocked();
      case 'mfa_required':
        // The password was right, so the failure streak ends here. Our own emailed code replaced
        // Auth0 MFA: this only happens when the tenant still has an MFA rule/Action.
        this.logger.warn(
          'Auth0 asked for MFA: remove MFA from the Auth0 tenant (codes are sent by the backend)',
        );
        await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0 } });
        throw mfaRequired();
      default:
        await this.releaseAttempt(user.id);
        throw new Error(`Unexpected password check result: ${String(result)}`);
    }
  }

  /**
   * Second step: checks the emailed code of a challenge.
   * - unknown / used / expired / out of attempts → 401 MFA_CHALLENGE_EXPIRED (log in again);
   * - wrong code → 401 MFA_CODE_INVALID, the 5th wrong code ends the challenge (EXPIRED);
   * - right code → one request consumes the challenge; the account must still be active (else
   *   403 ACCOUNT_LOCKED); a session is created, plus a remembered device when asked.
   */
  async verifyMfa(input: MfaVerifyRequest, ctx: RequestContext): Promise<MfaVerifyResponse> {
    const device = deviceOf(input.device, ctx.userAgent);
    const base = { ip: ctx.ip, device };
    const now = new Date();

    // The attempt slot is taken before comparing: parallel guesses get at most 5 answers.
    const attempt = await this.challenges.reserveAttempt(input.challengeId, now);
    if (!attempt) throw mfaChallengeExpired();
    const user = await this.prisma.user.findUnique({
      where: { id: attempt.userId },
      select: LOGIN_USER_SELECT,
    });
    if (!user) throw mfaChallengeExpired();
    const self: SelfContext = {
      ...base,
      actorUserId: user.id,
      targetUserId: user.id,
      facilityId: user.facilityId,
    };

    if (!mfaCodeMatches(input.code, attempt.codeSalt, attempt.codeHash)) {
      await this.audit.record({
        ...self,
        action: 'mfa_failed',
        details: { attempts: attempt.attempts },
      });
      throw attempt.attempts >= MFA_MAX_ATTEMPTS ? mfaChallengeExpired() : mfaCodeInvalid();
    }
    if (!(await this.challenges.consume(attempt.id, attempt.codeHash, now))) {
      throw mfaChallengeExpired();
    }

    // Locked, retired or past the lock date while the code was on its way.
    const blockedReason = blockReasonOf(user);
    if (blockedReason) {
      await this.audit.record({
        ...self,
        action: 'login_blocked',
        details: { reason: blockedReason },
      });
      throw accountLocked();
    }
    // The temporary password ran out while the code was on its way.
    if (isTempPasswordExpired(user)) {
      await this.blocked(self, 'temp_password_expired');
      throw tempPasswordExpired();
    }
    return this.succeed(user, self, { mfa: true }, input.rememberDevice === true);
  }

  /**
   * Sends a NEW code for a pending challenge (the old code stops working, attempts restart,
   * 10 more minutes). 429 MFA_RESEND_TOO_SOON within 60 seconds of the last send; after
   * 5 resends, or when the challenge is no longer usable → 401 MFA_CHALLENGE_EXPIRED.
   */
  async resendMfa(input: MfaResendRequest, ctx: RequestContext): Promise<MfaChallengeResponse> {
    const now = new Date();
    const challenge = await this.challenges.findForResend(input.challengeId);
    if (!challenge || !canEverResend(challenge, now)) throw mfaChallengeExpired();
    const availableAt = resendAvailableAtOf(challenge.lastSentAt);
    if (now < availableAt) throw mfaResendTooSoon(availableAt);

    const user = challenge.user;
    const self: SelfContext = {
      ip: ctx.ip,
      device: deviceOf(undefined, ctx.userAgent),
      actorUserId: user.id,
      targetUserId: user.id,
      facilityId: user.facilityId,
    };
    const blockedReason = blockReasonOf(user);
    if (blockedReason) {
      await this.audit.record({
        ...self,
        action: 'login_blocked',
        details: { reason: blockedReason },
      });
      throw accountLocked();
    }
    const email = user.email?.trim();
    if (!email) throw mfaUnavailable();

    const sent = await this.challenges.rotateCode(challenge.id, challenge.lastSentAt, now);
    if (!sent) {
      // Another request changed the challenge first (usually a parallel resend).
      const latest = await this.challenges.findForResend(input.challengeId);
      if (!latest || !canEverResend(latest, now)) throw mfaChallengeExpired();
      throw mfaResendTooSoon(resendAvailableAtOf(latest.lastSentAt));
    }
    await this.sendCode(email, sent, challenge.id);
    await this.audit.record({
      ...self,
      action: 'mfa_code_sent',
      details: { resend: true, resendCount: challenge.resendCount + 1 },
    });
    return challengeResponse(input.challengeId, email, sent);
  }

  /**
   * Checks the caller's current password before a password change. Counted like a login:
   * - wrong → login_failed (reason invalid_current_password) + 400 CURRENT_PASSWORD_INVALID; the
   *   N-th wrong password locks the account (sessions end) → 403 ACCOUNT_LOCKED;
   * - Auth0 unavailable → 503, not counted; Auth0's own block → 403 ACCOUNT_LOCKED;
   * - right (or `mfa_required`, which also means right) → the failure streak ends.
   */
  async checkCurrentPassword(user: LoginUser, password: string, self: SelfContext): Promise<void> {
    const maxAttempts = await this.settings.getLoginMaxAttempts();
    const attempt = await this.reserveAttempt(user.id, maxAttempts);
    if (attempt === null) {
      await this.blocked(self, 'attempt_limit');
      throw accountLocked();
    }
    let result: Awaited<ReturnType<PasswordVerifier['verify']>>;
    try {
      result = await this.verifier.verify({
        username: user.employeeCode,
        password,
        ip: self.ip,
      });
    } catch (err) {
      await this.releaseAttempt(user.id);
      throw err;
    }
    switch (result) {
      case 'ok':
      case 'mfa_required': {
        const { count } = await this.prisma.user.updateMany({
          where: { id: user.id, status: 'active' },
          data: { failedLoginCount: 0 },
        });
        if (count !== 1) throw accountLocked();
        return;
      }
      case 'invalid':
        return this.fail(
          self,
          attempt,
          maxAttempts,
          'invalid_current_password',
          currentPasswordInvalid,
        );
      case 'too_many_attempts':
        await this.releaseAttempt(user.id);
        await this.blocked(self, 'auth0_blocked');
        throw accountLocked();
      default:
        await this.releaseAttempt(user.id);
        throw new Error(`Unexpected password check result: ${String(result)}`);
    }
  }

  /** Revokes the caller's current session. */
  async logout(token: string, user: AuthUser, ctx: RequestContext): Promise<void> {
    const revoked = await this.sessions.revoke(token);
    // The revoke is its own committed statement: cut that session's realtime connection now.
    if (revoked) this.realtime.revokeSessions([revoked], 'logout');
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
   * The route requires `account.manage`; here the target must be inside the actor's scope and of
   * a role the actor may lock (same rule as `UsersService.setLocked`). Out of scope, role not
   * allowed or missing → 404, so existence is not revealed.
   */
  async forceLogout(
    actor: AuthUser,
    targetUserId: string,
    ctx: RequestContext,
  ): Promise<{ revokedSessions: number }> {
    if (!uuidSchema.safeParse(targetUserId).success) throw new NotFoundException('Not found');
    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, facilityId: true, role: true },
    });
    if (!target) throw new NotFoundException('Not found');
    await this.scope.assertCan(actor, 'account.manage', { facilityId: target.facilityId });
    if (!lockableRoles(actor.role).includes(target.role)) throw new NotFoundException('Not found');

    const revokedIds = await this.prisma.$transaction(async (tx) => {
      const ids = await this.sessions.revokeAllForUser(target.id, tx);
      await this.audit.record(
        {
          action: 'force_logout',
          actorUserId: actor.id,
          targetUserId: target.id,
          facilityId: target.facilityId,
          ip: ctx.ip,
          device: deviceOf(undefined, ctx.userAgent),
          details: { revokedSessions: ids.length },
        },
        tx,
      );
      return ids;
    });
    // Only after the commit: a rolled-back revoke must not cut anyone.
    this.realtime.revokeSessions(revokedIds, 'force_logout');
    return { revokedSessions: revokedIds.length };
  }

  /**
   * Looks up an employee code case-insensitively, because Auth0 usernames are case-insensitive
   * (stored lowercase): "t-hq-01" and "T-HQ-01" are the same login. employee_code is unique
   * case-sensitively in the database, so two codes differing only in case would share one Auth0
   * account; that ambiguous case is refused like an unknown code (and logged for admins).
   * Raw SQL with a bound parameter: Prisma's `mode: 'insensitive'` uses ILIKE, where `%` and `_`
   * in the input would act as wildcards.
   */
  async findByEmployeeCode(code: string): Promise<LoginUser | null> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM users WHERE lower(employee_code) = lower(${code}) LIMIT 2`;
    if (rows.length !== 1) {
      if (rows.length > 1) this.logger.warn('Employee code matches several users ignoring case');
      return null;
    }
    return this.prisma.user.findUnique({ where: { id: rows[0].id }, select: LOGIN_USER_SELECT });
  }

  /**
   * After the right password: session at once when no code is needed or a valid remembered
   * device was sent; otherwise a code is emailed and a challenge is returned.
   */
  private async afterRightPassword(
    user: LoginUser,
    self: SelfContext,
    trustedDeviceToken: string | undefined,
  ): Promise<LoginResponse> {
    const policy = await this.settings.getTwoFactorPolicy();
    if (!isTwoFactorRequired(user.role, user.twoFactorEnabled, policy)) {
      return this.succeed(user, self);
    }
    if (trustedDeviceToken && (await this.trustedDevices.use(user.id, trustedDeviceToken))) {
      return this.succeed(user, self, { trustedDevice: true });
    }

    // The password was right: the failure streak ends here (as for a direct login). Conditional
    // on `active`, since a concurrent attempt may have locked the account meanwhile.
    const { count } = await this.prisma.user.updateMany({
      where: { id: user.id, status: 'active' },
      data: { failedLoginCount: 0 },
    });
    if (count !== 1) throw accountLocked();

    const email = user.email?.trim();
    if (!email) {
      // Only staff can lack an email (CHECK constraint); they must ask an admin.
      await this.audit.record({
        ...self,
        action: 'login_blocked',
        details: { reason: 'no_email' },
      });
      throw mfaUnavailable();
    }

    const created: CreatedChallenge = await this.challenges.create(user.id, self);
    await this.sendCode(email, created, created.id);
    await this.audit.record({ ...self, action: 'mfa_code_sent', details: { resend: false } });
    return challengeResponse(created.challengeId, email, created);
  }

  /** Emails a code; when the mail server refuses, the challenge is dropped and 503 propagates. */
  private async sendCode(to: string, sent: SentCode, challengeRowId: string): Promise<void> {
    try {
      await this.mail.send({ to, ...mfaCodeEmail(sent.code, MFA_CODE_TTL_MINUTES) });
    } catch (err) {
      await this.challenges.remove(challengeRowId);
      throw err;
    }
  }

  private async succeed(
    user: LoginUser,
    self: SelfContext,
    details?: Record<string, unknown>,
    rememberDevice = false,
  ): Promise<MfaVerifyResponse> {
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      // Conditional on `active`: a concurrent attempt may have locked the account meanwhile.
      const { count } = await tx.user.updateMany({
        where: { id: user.id, status: 'active' },
        data: { failedLoginCount: 0, lastLoginAt: now },
      });
      if (count !== 1) return null;
      const session = await this.sessions.create(user.id, self, tx, now);
      await this.audit.record(
        { ...self, action: 'login_succeeded', ...(details ? { details } : {}) },
        tx,
      );
      if (!rememberDevice) return { session, trusted: null };
      const trusted = await this.trustedDevices.create(user.id, self, tx, now);
      await this.audit.record(
        {
          ...self,
          action: 'device_remembered',
          details: { expiresAt: trusted.expiresAt.toISOString() },
        },
        tx,
      );
      return { session, trusted };
    });
    if (!result) throw accountLocked();

    const response: LoginSuccessResponse = {
      token: result.session.token,
      expiresAt: result.session.expiresAt.toISOString(),
      user: {
        id: user.id,
        employeeCode: user.employeeCode,
        name: user.name,
        displayName: user.displayName,
        role: user.role,
      },
      passwordChangeRequired: user.passwordChangeRequired,
    };
    if (!result.trusted) return response;
    return {
      ...response,
      trustedDeviceToken: result.trusted.token,
      trustedDeviceExpiresAt: result.trusted.expiresAt.toISOString(),
    };
  }

  /**
   * Atomically takes one attempt slot: +1 on failed_login_count only while the account is active
   * and below the limit. Returns the new count, or null when no slot is left.
   */
  private async reserveAttempt(userId: string, maxAttempts: number): Promise<number | null> {
    const rows = await this.prisma.$queryRaw<{ failed_login_count: number }[]>`
      UPDATE users
      SET failed_login_count = failed_login_count + 1, updated_at = now()
      WHERE id = ${userId}::uuid AND status = 'active' AND failed_login_count < ${maxAttempts}
      RETURNING failed_login_count`;
    return rows.length === 1 ? Number(rows[0].failed_login_count) : null;
  }

  /** Gives a reserved slot back (never below 0). */
  private async releaseAttempt(userId: string): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE users SET failed_login_count = GREATEST(failed_login_count - 1, 0)
      WHERE id = ${userId}::uuid`;
  }

  private async blocked(self: SelfContext, reason: string): Promise<void> {
    await this.audit.record({ ...self, action: 'login_blocked', details: { reason } });
  }

  /**
   * Wrong password: the reserved slot stays counted; the slot that reaches the limit locks.
   * Below the limit the error of `wrongPassword` is thrown (login: INVALID_CREDENTIALS).
   */
  private async fail(
    self: SelfContext,
    failedCount: number,
    maxAttempts: number,
    reason = 'invalid_password',
    wrongPassword: () => Error = invalidCredentials,
  ): Promise<never> {
    await this.audit.record({
      ...self,
      action: 'login_failed',
      details: { reason, failedCount },
    });
    if (failedCount < maxAttempts) throw wrongPassword();

    const revokedIds = await this.prisma.$transaction(async (tx) => {
      // Only the attempt that flips active → locked writes account_locked (exactly once).
      const { count } = await tx.user.updateMany({
        where: { id: self.targetUserId, status: 'active' },
        data: { status: 'locked', lockedAt: new Date(), lockReason: TOO_MANY_FAILURES },
      });
      if (count !== 1) return [];
      const ids = await this.sessions.revokeAllForUser(self.targetUserId, tx);
      // Remembered devices are forgotten too: after an unlock the code is asked again.
      const revokedDevices = await this.trustedDevices.revokeAllForUser(self.targetUserId, tx);
      await this.audit.record(
        {
          ...self,
          action: 'account_locked',
          actorUserId: null,
          details: {
            reason: TOO_MANY_FAILURES,
            failedCount,
            revokedSessions: ids.length,
            revokedDevices,
          },
        },
        tx,
      );
      return ids;
    });
    this.realtime.revokeSessions(revokedIds, 'locked');
    throw accountLocked();
  }
}

/** Body of a 200 asking for the emailed code. */
function challengeResponse(
  challengeId: string,
  email: string,
  sent: SentCode,
): MfaChallengeResponse {
  return {
    mfaRequired: true,
    challengeId,
    maskedEmail: maskEmail(email),
    expiresAt: sent.expiresAt.toISOString(),
    resendAvailableAt: sent.resendAvailableAt.toISOString(),
  };
}

/** Logged in with a temporary password that is past its validity. */
export function isTempPasswordExpired(
  user: { passwordChangeRequired: boolean; tempPasswordExpiresAt: Date | null },
  now: Date = new Date(),
): boolean {
  return (
    user.passwordChangeRequired &&
    user.tempPasswordExpiresAt !== null &&
    user.tempPasswordExpiresAt <= now
  );
}

/** Why a user may not log in at all, or null. */
export function blockReasonOf(user: { status: UserStatus; lockDate: Date | null }): string | null {
  if (user.status === 'locked') return 'locked';
  if (user.status === 'retired') return 'retired';
  if (user.status !== 'active') return 'inactive';
  if (isLockDateReached(user.lockDate)) return 'lock_date_reached';
  return null;
}
