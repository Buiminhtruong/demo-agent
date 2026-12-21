import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  PASSWORD_RESET_COOLDOWN_SECONDS,
  PASSWORD_RESET_TTL_MINUTES,
  passwordResetEmail,
  TEMP_PASSWORD_TTL_DAYS,
  type PasswordChangeRequest,
  type PasswordResetConfirmRequest,
  type PasswordResetRequest,
  type TemporaryPasswordResponse,
} from '@shisetsu/shared';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { APP_CONFIG, type AppConfig } from '../common/config/app-config';
import {
  passwordSameAsCurrent,
  passwordTooWeak,
  resetTokenInvalid,
  tempPasswordExpired,
} from '../common/errors/app-exception';
import { PrismaService } from '../common/prisma/prisma.service';
import { MAIL_SENDER, type MailSender } from '../mail/mail-sender';
import type { AuthUser } from '../permissions/current-user';
import { ScopeService } from '../permissions/scope.service';
import { RealtimeService } from '../realtime/realtime.service';
import { lockableRoles, USER_ERRORS } from '../users/users.service';
import {
  AuthService,
  blockReasonOf,
  deviceOf,
  isTempPasswordExpired,
  LOGIN_USER_SELECT,
  MAX_LOGGED_CODE_LENGTH,
  truncate,
  type LoginUser,
  type RequestContext,
  type SelfContext,
} from './auth.service';
import { PASSWORD_MANAGER, PasswordTooWeakError, type PasswordManager } from './password-manager';
import { hashToken, SessionsService } from './sessions.service';
import { generateTemporaryPassword } from './temporary-password';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const uuidSchema = z.uuid();

/** Auth0 refused the password itself → 400 PASSWORD_TOO_WEAK; anything else as it is (503). */
function mapPasswordError(err: unknown): unknown {
  return err instanceof PasswordTooWeakError ? passwordTooWeak() : err;
}

/**
 * Forgotten password (emailed link), password change, and temporary passwords issued by
 * managers (#22230). Passwords live in Auth0 only; they are never stored or logged here.
 */
@Injectable()
export class PasswordService {
  private readonly logger = new Logger(PasswordService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
    private readonly scope: ScopeService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Inject(PASSWORD_MANAGER) private readonly passwords: PasswordManager,
    private readonly realtime: RealtimeService,
  ) {}

  /**
   * Emails a reset link. The caller always gets the same 202, so nothing tells whether the code
   * exists or has an email. No email when: unknown code, no email, account not active, or a link
   * was sent less than 60 seconds ago. A new link deletes the older ones of that person. When the
   * mail server refuses, the link is deleted and only a warning is logged.
   */
  async requestReset(input: PasswordResetRequest, ctx: RequestContext): Promise<void> {
    const base = { ip: ctx.ip, device: deviceOf(input.device, ctx.userAgent) };
    const user = await this.auth.findByEmployeeCode(input.employeeCode);
    if (!user) {
      await this.audit.record({
        ...base,
        action: 'password_reset_requested',
        actorUserId: null,
        details: {
          sent: false,
          reason: 'unknown_user',
          employeeCode: truncate(input.employeeCode, MAX_LOGGED_CODE_LENGTH),
        },
      });
      return;
    }
    const self = selfOf(user, base);
    const record = (details: Record<string, unknown>) =>
      this.audit.record({ ...self, action: 'password_reset_requested', details });

    if (blockReasonOf(user)) return record({ sent: false, reason: 'inactive' });
    const email = user.email?.trim();
    if (!email) return record({ sent: false, reason: 'no_email' });

    const now = new Date();
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MINUTES * MINUTE_MS);
    const created = await this.prisma.$transaction(async (tx) => {
      // Row lock: parallel requests of one person are handled one after the other.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
      const latest = await tx.passwordResetToken.findFirst({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      const cooldownMs = PASSWORD_RESET_COOLDOWN_SECONDS * 1000;
      if (latest && now.getTime() - latest.createdAt.getTime() < cooldownMs) return null;
      await tx.passwordResetToken.deleteMany({ where: { userId: user.id } });
      return tx.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(token),
          createdAt: now,
          expiresAt,
          ip: self.ip,
          device: self.device,
        },
        select: { id: true },
      });
    });
    if (!created) return record({ sent: false, reason: 'too_soon' });

    const url = `${this.config.appWebUrl}/reset-password?token=${encodeURIComponent(token)}`;
    try {
      await this.mail.send({ to: email, ...passwordResetEmail(url, PASSWORD_RESET_TTL_MINUTES) });
    } catch {
      this.logger.warn('Password reset email could not be sent; the link was dropped');
      await this.prisma.passwordResetToken.deleteMany({ where: { id: created.id } });
      return record({ sent: false, reason: 'mail_failed' });
    }
    return record({ sent: true, expiresAt: expiresAt.toISOString() });
  }

  /**
   * Sets a new password from an emailed link. The link is consumed atomically BEFORE Auth0 is
   * asked (two parallel requests: one wins); when Auth0 refuses or fails, the link is given back
   * so the person can try again. Unknown / used / expired link or inactive account → 400
   * RESET_TOKEN_INVALID. Does NOT unlock a locked account. Ends every session.
   */
  async confirmReset(input: PasswordResetConfirmRequest, ctx: RequestContext): Promise<void> {
    const now = new Date();
    const rows = await this.prisma.$queryRaw<{ id: string; user_id: string }[]>`
      UPDATE password_reset_tokens SET consumed_at = ${now}
      WHERE token_hash = ${hashToken(input.token)}
        AND consumed_at IS NULL AND expires_at > ${now}
      RETURNING id, user_id`;
    if (rows.length !== 1) throw resetTokenInvalid();
    const tokenId = rows[0].id;
    const user = await this.prisma.user.findUnique({
      where: { id: rows[0].user_id },
      select: LOGIN_USER_SELECT,
    });
    if (!user || blockReasonOf(user)) throw resetTokenInvalid();

    try {
      await this.passwords.setPassword({
        employeeCode: user.employeeCode,
        password: input.newPassword,
      });
    } catch (err) {
      await this.prisma.passwordResetToken.updateMany({
        where: { id: tokenId },
        data: { consumedAt: null },
      });
      throw mapPasswordError(err);
    }

    const self = selfOf(user, { ip: ctx.ip, device: deviceOf(input.device, ctx.userAgent) });
    const revokedIds = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordChangeRequired: false, tempPasswordExpiresAt: null, failedLoginCount: 0 },
      });
      const ids = await this.sessions.revokeAllForUser(user.id, tx, now);
      await this.audit.record(
        { ...self, action: 'password_reset_completed', details: { revokedSessions: ids.length } },
        tx,
      );
      return ids;
    });
    this.realtime.revokeSessions(revokedIds, 'password_reset');
  }

  /**
   * Changes the caller's own password. The current password is checked like a login (wrong →
   * 400 CURRENT_PASSWORD_INVALID and counted; N-th → locked). Same as the current → 400
   * PASSWORD_SAME_AS_CURRENT. Clears the temporary password flag and ends every other session;
   * the current one keeps working. Remembered devices are kept.
   */
  async changePassword(
    actor: AuthUser,
    sessionToken: string,
    input: PasswordChangeRequest,
    ctx: RequestContext,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      select: LOGIN_USER_SELECT,
    });
    if (!user) throw new UnauthorizedException('Authentication required');
    const self = selfOf(user, { ip: ctx.ip, device: deviceOf(input.device, ctx.userAgent) });
    if (isTempPasswordExpired(user)) throw tempPasswordExpired();

    await this.auth.checkCurrentPassword(user, input.currentPassword, self);
    if (input.newPassword === input.currentPassword) throw passwordSameAsCurrent();
    try {
      await this.passwords.setPassword({
        employeeCode: user.employeeCode,
        password: input.newPassword,
      });
    } catch (err) {
      throw mapPasswordError(err);
    }

    const now = new Date();
    const revokedIds = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordChangeRequired: false, tempPasswordExpiresAt: null },
      });
      // A reset link sent earlier must not set the password again after this change.
      await tx.passwordResetToken.deleteMany({ where: { userId: user.id } });
      const ids = await this.sessions.revokeOthersForUser(user.id, sessionToken, tx, now);
      await this.audit.record(
        { ...self, action: 'password_changed', details: { revokedSessions: ids.length } },
        tx,
      );
      return ids;
    });
    // The current session keeps its connection; the other devices are cut.
    this.realtime.revokeSessions(revokedIds, 'password_changed');
  }

  /**
   * Issues a temporary password (shown once, valid 7 days, must be changed at the next login).
   * Same rule as locking (`UsersService.setLocked`): `account.manage` in scope and a target role
   * the actor may lock. 403 no permission; 404 out of scope / unknown / role not allowed;
   * 400 SELF_TEMP_PASSWORD for oneself; 400 RETIRED. Auth0 first, then the database (conditional
   * on the same rules); every session of the target ends.
   */
  async issueTemporaryPassword(
    actor: AuthUser,
    targetUserId: string,
    ctx: RequestContext,
  ): Promise<TemporaryPasswordResponse> {
    const facilityScope = await this.scope.facilityWhere(actor, 'account.manage');
    if (!facilityScope) throw new ForbiddenException('Permission denied');
    if (targetUserId === actor.id) throw new BadRequestException(USER_ERRORS.SELF_TEMP_PASSWORD);
    if (!uuidSchema.safeParse(targetUserId).success) throw new NotFoundException('Not found');

    const allowedRoles = lockableRoles(actor.role);
    const target = await this.prisma.user.findFirst({
      where: { id: targetUserId, facility: { is: facilityScope } },
      select: { id: true, employeeCode: true, role: true, status: true, facilityId: true },
    });
    if (!target || !allowedRoles.includes(target.role)) throw new NotFoundException('Not found');
    if (target.status === 'retired') throw new BadRequestException(USER_ERRORS.RETIRED);

    const temporaryPassword = generateTemporaryPassword();
    try {
      await this.passwords.setPassword({
        employeeCode: target.employeeCode,
        password: temporaryPassword,
      });
    } catch (err) {
      throw mapPasswordError(err);
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + TEMP_PASSWORD_TTL_DAYS * DAY_MS);
    const revokedIds = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({
        where: {
          id: target.id,
          facility: { is: facilityScope },
          status: { not: 'retired' },
          role: { in: allowedRoles },
        },
        data: {
          passwordChangeRequired: true,
          tempPasswordExpiresAt: expiresAt,
          failedLoginCount: 0,
        },
      });
      if (count !== 1) return null;
      // A reset link sent earlier must not replace the temporary password.
      await tx.passwordResetToken.deleteMany({ where: { userId: target.id } });
      const ids = await this.sessions.revokeAllForUser(target.id, tx, now);
      await this.audit.record(
        {
          action: 'temporary_password_issued',
          actorUserId: actor.id,
          targetUserId: target.id,
          facilityId: target.facilityId,
          ip: ctx.ip,
          device: deviceOf(undefined, ctx.userAgent),
          details: { expiresAt: expiresAt.toISOString(), revokedSessions: ids.length },
        },
        tx,
      );
      return ids;
    });
    if (!revokedIds) throw new NotFoundException('Not found');
    this.realtime.revokeSessions(revokedIds, 'temporary_password');
    return { temporaryPassword, expiresAt: expiresAt.toISOString() };
  }
}

function selfOf(user: LoginUser, base: { ip: string | null; device: string | null }): SelfContext {
  return { ...base, actorUserId: user.id, targetUserId: user.id, facilityId: user.facilityId };
}
