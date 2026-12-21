import { ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import {
  ERROR_CODES,
  type LoginSuccessResponse,
  type MfaChallengeResponse,
  type MfaVerifyResponse,
} from '@shisetsu/shared';
import type { AuditEntry, AuditService } from '../audit/audit.service';
import { AppException } from '../common/errors/app-exception';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { MailMessage, MailSender } from '../mail/mail-sender';
import type { AuthUser } from '../permissions/current-user';
import type { ScopeService } from '../permissions/scope.service';
import type { SettingsService, TwoFactorPolicy } from '../permissions/settings.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { AuthService, deviceOf, isTempPasswordExpired, type SelfContext } from './auth.service';
import {
  codeExpiryOf,
  isChallengeUsable,
  type LoginChallengesService,
  resendAvailableAtOf,
} from './login-challenges.service';
import { hashMfaCode, newCodeSalt } from './mfa-code';
import type { PasswordCheckResult, PasswordVerifier } from './password-verifier';
import type { SessionsService } from './sessions.service';
import type { TrustedDevicesService } from './trusted-devices.service';

interface FakeUser {
  id: string;
  employeeCode: string;
  name: string;
  displayName: string | null;
  role: string;
  facilityId: string;
  status: 'active' | 'locked' | 'retired';
  lockDate: Date | null;
  failedLoginCount: number;
  lockedAt: Date | null;
  lockReason: string | null;
  lastLoginAt: Date | null;
  email: string | null;
  twoFactorEnabled: boolean;
  passwordChangeRequired: boolean;
  tempPasswordExpiresAt: Date | null;
}

const PASSWORD = 'right-password';
const UUID = '11111111-1111-4111-8111-111111111111';

function makeUser(over: Partial<FakeUser> = {}): FakeUser {
  return {
    id: UUID,
    employeeCode: 'T-STAFF-01',
    name: 'Test Staff',
    displayName: null,
    role: 'staff',
    facilityId: 'fac-1',
    status: 'active',
    lockDate: null,
    failedLoginCount: 0,
    lockedAt: null,
    lockReason: null,
    lastLoginAt: null,
    email: 't-staff-01@example.com',
    twoFactorEnabled: false,
    passwordChangeRequired: false,
    tempPasswordExpiresAt: null,
    ...over,
  };
}

interface FakeChallenge {
  id: string;
  challengeId: string;
  userId: string;
  codeHash: string;
  codeSalt: string;
  attempts: number;
  resendCount: number;
  lastSentAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
}

/**
 * In-memory LoginChallengesService with the same rules as the SQL (the SQL itself is covered by
 * the e2e tests). Codes are predictable here; the real generator is tested in mfa-code.spec.ts.
 */
function fakeChallenges(users: FakeUser[]) {
  const rows: FakeChallenge[] = [];
  let next = 0;
  const newCode = () => {
    next += 1;
    const code = String(100000 + next);
    const codeSalt = newCodeSalt();
    return { code, codeSalt, codeHash: hashMfaCode(code, codeSalt) };
  };
  const service = {
    rows,
    create: jest.fn(async (userId: string, _ctx: unknown, now: Date = new Date()) => {
      const { code, codeSalt, codeHash } = newCode();
      const row: FakeChallenge = {
        id: `row-${next}`,
        challengeId: `challenge-${next}`,
        userId,
        codeHash,
        codeSalt,
        attempts: 0,
        resendCount: 0,
        lastSentAt: now,
        expiresAt: codeExpiryOf(now),
        consumedAt: null,
      };
      rows.push(row);
      return {
        id: row.id,
        challengeId: row.challengeId,
        code,
        expiresAt: row.expiresAt,
        resendAvailableAt: resendAvailableAtOf(now),
      };
    }),
    reserveAttempt: jest.fn(async (challengeId: string, now: Date = new Date()) => {
      const row = rows.find((r) => r.challengeId === challengeId);
      if (!row || !isChallengeUsable(row, now)) return null;
      row.attempts += 1;
      return {
        id: row.id,
        userId: row.userId,
        codeHash: row.codeHash,
        codeSalt: row.codeSalt,
        attempts: row.attempts,
      };
    }),
    consume: jest.fn(async (id: string, codeHash: string, now: Date = new Date()) => {
      const row = rows.find((r) => r.id === id);
      if (!row || row.consumedAt || row.codeHash !== codeHash || row.expiresAt <= now) return false;
      row.consumedAt = now;
      return true;
    }),
    findForResend: jest.fn(async (challengeId: string) => {
      const row = rows.find((r) => r.challengeId === challengeId);
      const user = row && users.find((u) => u.id === row.userId);
      return row && user ? { ...row, user } : null;
    }),
    rotateCode: jest.fn(async (id: string, lastSentAt: Date, now: Date = new Date()) => {
      const row = rows.find((r) => r.id === id);
      if (
        !row ||
        row.lastSentAt.getTime() !== lastSentAt.getTime() ||
        !isChallengeUsable(row, now) ||
        row.resendCount >= 5 ||
        now < resendAvailableAtOf(row.lastSentAt)
      ) {
        return null;
      }
      const { code, codeSalt, codeHash } = newCode();
      Object.assign(row, {
        codeSalt,
        codeHash,
        attempts: 0,
        resendCount: row.resendCount + 1,
        lastSentAt: now,
        expiresAt: codeExpiryOf(now),
      });
      return { code, expiresAt: row.expiresAt, resendAvailableAt: resendAvailableAtOf(now) };
    }),
    remove: jest.fn(async (id: string) => {
      const i = rows.findIndex((r) => r.id === id);
      if (i >= 0) rows.splice(i, 1);
    }),
  };
  return service;
}

/** Small in-memory world: users, sessions, audit rows; only what AuthService uses. */
function setup(
  opts: { users?: FakeUser[]; maxAttempts?: number; policy?: Partial<TwoFactorPolicy> } = {},
) {
  const users = opts.users ?? [makeUser()];
  const audit: AuditEntry[] = [];
  const sessions: { userId: string; token: string; revoked: boolean }[] = [];
  let verifierResult: PasswordCheckResult | Error = 'ok';

  // Same fields as LOGIN_USER_SELECT.
  const pick = (u: FakeUser) => ({
    id: u.id,
    employeeCode: u.employeeCode,
    name: u.name,
    displayName: u.displayName,
    role: u.role,
    facilityId: u.facilityId,
    status: u.status,
    lockDate: u.lockDate,
    email: u.email,
    twoFactorEnabled: u.twoFactorEnabled,
    passwordChangeRequired: u.passwordChangeRequired,
    tempPasswordExpiresAt: u.tempPasswordExpiresAt,
  });

  const userApi = {
    findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
      const u = users.find((x) => x.id === where.id);
      return u ? pick(u) : null;
    }),
    update: jest.fn(
      async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const u = users.find((x) => x.id === where.id);
        if (!u) throw new Error('not found');
        const inc = data.failedLoginCount as { increment?: number } | number;
        if (typeof inc === 'object') u.failedLoginCount += inc.increment ?? 0;
        else u.failedLoginCount = inc;
        return { failedLoginCount: u.failedLoginCount };
      },
    ),
    updateMany: jest.fn(
      async ({
        where,
        data,
      }: {
        where: { id: string; status: string };
        data: Partial<FakeUser>;
      }) => {
        const hit = users.filter((x) => x.id === where.id && x.status === where.status);
        hit.forEach((u) => Object.assign(u, data));
        return { count: hit.length };
      },
    ),
  };
  const prisma: Record<string, unknown> = {
    user: userApi,
    // Single-threaded, so each call is atomic like the real UPDATE ... RETURNING.
    $queryRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?');
      if (sql.includes('failed_login_count + 1')) {
        const [id, max] = values as [string, number];
        const u = users.find(
          (x) => x.id === id && x.status === 'active' && x.failedLoginCount < max,
        );
        if (!u) return [];
        u.failedLoginCount += 1;
        return [{ failed_login_count: u.failedLoginCount }];
      }
      const code = values[0] as string;
      return users
        .filter((u) => u.employeeCode.toLowerCase() === code.toLowerCase())
        .slice(0, 2)
        .map((u) => ({ id: u.id }));
    }),
    $executeRaw: jest.fn(async (strings: TemplateStringsArray, id: string) => {
      if (!strings.join('?').includes('GREATEST(failed_login_count - 1, 0)'))
        throw new Error('unexpected SQL');
      const u = users.find((x) => x.id === id);
      if (u) u.failedLoginCount = Math.max(u.failedLoginCount - 1, 0);
      return u ? 1 : 0;
    }),
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      const result = await fn(prisma);
      timeline.push('commit');
      return result;
    }),
  };

  const sessionsService = {
    create: jest.fn(async (userId: string) => {
      const token = `token-${sessions.length + 1}`;
      sessions.push({ userId, token, revoked: false });
      return { token, expiresAt: new Date('2027-01-16T00:00:00Z') };
    }),
    revoke: jest.fn(async (token: string) => {
      const s = sessions.find((x) => x.token === token && !x.revoked);
      if (s) s.revoked = true;
      return s ? `sid-${s.token}` : null;
    }),
    revokeAllForUser: jest.fn(async (userId: string) => {
      const live = sessions.filter((x) => x.userId === userId && !x.revoked);
      live.forEach((x) => (x.revoked = true));
      return live.map((x) => `sid-${x.token}`);
    }),
  };
  /** Order of transaction commits and realtime disconnects ("commit" / "revoke:<reason>"). */
  const timeline: string[] = [];
  const realtime = {
    revokeSessions: jest.fn((ids: string[], reason: string) =>
      timeline.push(`revoke:${reason}:${ids.join(',')}`),
    ),
  };
  const auditService = { record: jest.fn(async (e: AuditEntry) => void audit.push(e)) };
  const settings = {
    getLoginMaxAttempts: jest.fn(async () => opts.maxAttempts ?? 5),
    getTwoFactorPolicy: jest.fn(async () => ({
      adminRequired: true,
      staffRequired: false,
      ...opts.policy,
    })),
  };
  const challenges = fakeChallenges(users);
  const devices: { userId: string; token: string; revoked: boolean; expiresAt: Date }[] = [];
  const trustedDevices = {
    create: jest.fn(async (userId: string, _ctx: unknown, _tx: unknown, now: Date = new Date()) => {
      const token = `device-${devices.length + 1}`;
      const expiresAt = new Date(now.getTime() + 30 * 86_400_000);
      devices.push({ userId, token, revoked: false, expiresAt });
      return { token, expiresAt };
    }),
    use: jest.fn(async (userId: string, token: string, now: Date = new Date()) =>
      devices.some(
        (d) => d.userId === userId && d.token === token && !d.revoked && d.expiresAt > now,
      ),
    ),
    revokeAllForUser: jest.fn(async (userId: string) => {
      const live = devices.filter((d) => d.userId === userId && !d.revoked);
      live.forEach((d) => (d.revoked = true));
      return live.length;
    }),
  };
  const sent: MailMessage[] = [];
  let mailError: Error | null = null;
  const mail = {
    send: jest.fn(async (m: MailMessage) => {
      if (mailError) throw mailError;
      sent.push(m);
    }),
  };
  const scope = { assertCan: jest.fn(async () => undefined) };
  const verifier = {
    verify: jest.fn(async () => {
      if (verifierResult instanceof Error) throw verifierResult;
      return verifierResult;
    }),
  };

  const service = new AuthService(
    prisma as unknown as PrismaService,
    sessionsService as unknown as SessionsService,
    auditService as unknown as AuditService,
    settings as unknown as SettingsService,
    scope as unknown as ScopeService,
    challenges as unknown as LoginChallengesService,
    trustedDevices as unknown as TrustedDevicesService,
    verifier as PasswordVerifier,
    mail as MailSender,
    realtime as unknown as RealtimeService,
  );
  const ctx = { ip: '203.0.113.9', userAgent: 'Mozilla/5.0 test' };
  const login = (
    password = PASSWORD,
    employeeCode = 'T-STAFF-01',
    device?: string,
    trustedDeviceToken?: string,
  ) => service.login({ employeeCode, password, device, trustedDeviceToken }, ctx);
  const setVerifier = (r: PasswordCheckResult | Error) => (verifierResult = r);
  const setMailError = (e: Error | null) => (mailError = e);
  /** Code of the n-th email (from the end with negative n). */
  const codeInMail = (n = -1) => /確認コード: ([0-9]{6})/.exec(sent.at(n)?.text ?? '')?.[1] ?? '';

  return {
    service,
    users,
    audit,
    sessions,
    verifier,
    settings,
    scope,
    prisma,
    ctx,
    login,
    setVerifier,
    sessionsService,
    challenges,
    trustedDevices,
    devices,
    mail,
    sent,
    setMailError,
    codeInMail,
    realtime,
    timeline,
  };
}

async function expectCode(promise: Promise<unknown>, status: number, code: string) {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AppException);
  expect((err as AppException).getStatus()).toBe(status);
  expect((err as AppException).code).toBe(code);
}

describe('AuthService.login', () => {
  it('right password → token, counter reset, lastLoginAt set, login_succeeded audited', async () => {
    const t = setup({ users: [makeUser({ failedLoginCount: 2 })] });
    const res = await t.login();

    expect(res).toEqual({
      token: 'token-1',
      expiresAt: '2027-01-16T00:00:00.000Z',
      user: {
        id: UUID,
        employeeCode: 'T-STAFF-01',
        name: 'Test Staff',
        displayName: null,
        role: 'staff',
      },
      passwordChangeRequired: false,
    });
    expect(t.users[0].failedLoginCount).toBe(0);
    expect(t.users[0].lastLoginAt).toBeInstanceOf(Date);
    expect(t.verifier.verify).toHaveBeenCalledWith({
      username: 'T-STAFF-01',
      password: PASSWORD,
      ip: '203.0.113.9',
    });
    expect(t.sessionsService.create).toHaveBeenCalledWith(
      UUID,
      expect.objectContaining({ ip: '203.0.113.9', device: 'Mozilla/5.0 test' }),
      expect.anything(),
      expect.any(Date),
    );
    expect(t.audit).toEqual([
      {
        action: 'login_succeeded',
        actorUserId: UUID,
        targetUserId: UUID,
        facilityId: 'fac-1',
        ip: '203.0.113.9',
        device: 'Mozilla/5.0 test',
      },
    ]);
  });

  it('matches the employee code case-insensitively and answers with the stored code', async () => {
    const t = setup();
    const res = (await t.login(PASSWORD, 't-staff-01')) as LoginSuccessResponse;
    expect(res.user.employeeCode).toBe('T-STAFF-01');
    expect(t.verifier.verify).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'T-STAFF-01' }),
    );
  });

  it('uses the device sent by the app over the User-Agent', async () => {
    const t = setup();
    await t.login(PASSWORD, 'T-STAFF-01', 'Pixel 9');
    expect(t.audit[0].device).toBe('Pixel 9');
  });

  it('unknown code → 401 INVALID_CREDENTIALS, verifier not called, audit with null actor and the typed code', async () => {
    const t = setup();
    const long = `NOPE-${'x'.repeat(100)}`;
    await expectCode(t.login(PASSWORD, long), 401, ERROR_CODES.INVALID_CREDENTIALS);
    expect(t.verifier.verify).not.toHaveBeenCalled();
    expect(t.audit).toEqual([
      {
        action: 'login_failed',
        actorUserId: null,
        ip: '203.0.113.9',
        device: 'Mozilla/5.0 test',
        details: { employeeCode: long.slice(0, 64), reason: 'unknown_user' },
      },
    ]);
  });

  it('unknown code and wrong password give the same error message', async () => {
    const t = setup();
    const unknown = await t.login(PASSWORD, 'NOPE').catch((e: AppException) => e);
    t.setVerifier('invalid');
    const wrong = await t.login('wrong').catch((e: AppException) => e);
    expect((unknown as AppException).getResponse()).toEqual((wrong as AppException).getResponse());
  });

  it('two codes differing only in case are refused as unknown', async () => {
    const t = setup({
      users: [makeUser({ employeeCode: 'AB-1' }), makeUser({ id: 'other', employeeCode: 'ab-1' })],
    });
    await expectCode(t.login(PASSWORD, 'AB-1'), 401, ERROR_CODES.INVALID_CREDENTIALS);
    expect(t.verifier.verify).not.toHaveBeenCalled();
  });

  it('wrong password → 401, counter +1, login_failed with failedCount', async () => {
    const t = setup();
    t.setVerifier('invalid');
    await expectCode(t.login('wrong'), 401, ERROR_CODES.INVALID_CREDENTIALS);
    expect(t.users[0].failedLoginCount).toBe(1);
    expect(t.users[0].status).toBe('active');
    expect(t.audit).toEqual([
      {
        action: 'login_failed',
        actorUserId: UUID,
        targetUserId: UUID,
        facilityId: 'fac-1',
        ip: '203.0.113.9',
        device: 'Mozilla/5.0 test',
        details: { reason: 'invalid_password', failedCount: 1 },
      },
    ]);
  });

  it('the 5th wrong password locks the account, revokes sessions, audits account_locked once → 403', async () => {
    const t = setup({ users: [makeUser({ failedLoginCount: 3 })] });
    t.sessions.push(
      { userId: UUID, token: 'old-1', revoked: false },
      { userId: UUID, token: 'old-2', revoked: false },
    );
    t.setVerifier('invalid');

    await expectCode(t.login('wrong'), 401, ERROR_CODES.INVALID_CREDENTIALS); // 4th
    expect(t.users[0].status).toBe('active');
    await expectCode(t.login('wrong'), 403, ERROR_CODES.ACCOUNT_LOCKED); // 5th

    expect(t.users[0]).toMatchObject({
      status: 'locked',
      lockReason: 'too_many_failures',
      failedLoginCount: 5,
    });
    expect(t.users[0].lockedAt).toBeInstanceOf(Date);
    expect(t.sessions.every((s) => s.revoked)).toBe(true);
    const locked = t.audit.filter((e) => e.action === 'account_locked');
    expect(locked).toEqual([
      expect.objectContaining({
        actorUserId: null,
        targetUserId: UUID,
        facilityId: 'fac-1',
        details: {
          reason: 'too_many_failures',
          failedCount: 5,
          revokedSessions: 2,
          revokedDevices: 0,
        },
      }),
    ]);
  });

  it('locking after too many failures also revokes remembered devices', async () => {
    const t = setup({ users: [makeUser({ failedLoginCount: 4 })] });
    t.devices.push({
      userId: UUID,
      token: 'dev-1',
      revoked: false,
      expiresAt: new Date('2099-01-01'),
    });
    t.setVerifier('invalid');
    await expectCode(t.login('wrong'), 403, ERROR_CODES.ACCOUNT_LOCKED);
    expect(t.devices[0].revoked).toBe(true);
    expect(t.audit.find((e) => e.action === 'account_locked')?.details).toMatchObject({
      revokedDevices: 1,
    });
  });

  it('a concurrent attempt that finds the account already locked does not audit account_locked again', async () => {
    const t = setup({ users: [makeUser({ failedLoginCount: 4 })] });
    t.setVerifier('invalid');
    // Simulate another request locking the account between the status check and the lock.
    t.verifier.verify.mockImplementationOnce(async () => {
      t.users[0].status = 'locked';
      return 'invalid';
    });
    await expectCode(t.login('wrong'), 403, ERROR_CODES.ACCOUNT_LOCKED);
    expect(t.audit.filter((e) => e.action === 'account_locked')).toHaveLength(0);
  });

  it('20 parallel wrong passwords → the verifier answers at most 5, one account_locked', async () => {
    const t = setup();
    t.setVerifier('invalid');
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        t.login('wrong').then(
          () => null,
          (e: AppException) => e.code,
        ),
      ),
    );
    expect(t.verifier.verify).toHaveBeenCalledTimes(5);
    expect(results.filter((c) => c === ERROR_CODES.INVALID_CREDENTIALS)).toHaveLength(4);
    expect(results.filter((c) => c === ERROR_CODES.ACCOUNT_LOCKED)).toHaveLength(16);
    expect(t.users[0]).toMatchObject({ status: 'locked', failedLoginCount: 5 });
    expect(t.audit.filter((e) => e.action === 'account_locked')).toHaveLength(1);
  });

  it('no attempt slot left (all held / limit lowered) → 403, verifier not called, login_blocked', async () => {
    const t = setup({ users: [makeUser({ failedLoginCount: 5 })], maxAttempts: 5 });
    await expectCode(t.login(), 403, ERROR_CODES.ACCOUNT_LOCKED);
    expect(t.verifier.verify).not.toHaveBeenCalled();
    expect(t.users[0]).toMatchObject({ status: 'active', failedLoginCount: 5 });
    expect(t.audit).toEqual([
      expect.objectContaining({ action: 'login_blocked', details: { reason: 'attempt_limit' } }),
    ]);
  });

  it('the attempt slot is reserved before asking Auth0', async () => {
    const t = setup();
    let countSeenByVerifier = -1;
    t.verifier.verify.mockImplementationOnce(async () => {
      countSeenByVerifier = t.users[0].failedLoginCount;
      return 'ok';
    });
    await t.login();
    expect(countSeenByVerifier).toBe(1);
    expect(t.users[0].failedLoginCount).toBe(0);
  });

  it('uses the max attempts from app settings (3)', async () => {
    const t = setup({ maxAttempts: 3 });
    t.setVerifier('invalid');
    await expectCode(t.login('wrong'), 401, ERROR_CODES.INVALID_CREDENTIALS);
    await expectCode(t.login('wrong'), 401, ERROR_CODES.INVALID_CREDENTIALS);
    await expectCode(t.login('wrong'), 403, ERROR_CODES.ACCOUNT_LOCKED);
    expect(t.users[0].status).toBe('locked');
  });

  it('locked account + right password → 403, verifier NOT called', async () => {
    const t = setup({ users: [makeUser({ status: 'locked' })] });
    await expectCode(t.login(), 403, ERROR_CODES.ACCOUNT_LOCKED);
    expect(t.verifier.verify).not.toHaveBeenCalled();
    expect(t.sessionsService.create).not.toHaveBeenCalled();
    expect(t.audit).toEqual([
      expect.objectContaining({
        action: 'login_blocked',
        targetUserId: UUID,
        details: { reason: 'locked' },
      }),
    ]);
  });

  it('retired account → 403, verifier not called', async () => {
    const t = setup({ users: [makeUser({ status: 'retired' })] });
    await expectCode(t.login(), 403, ERROR_CODES.ACCOUNT_LOCKED);
    expect(t.verifier.verify).not.toHaveBeenCalled();
    expect(t.audit[0].details).toEqual({ reason: 'retired' });
  });

  describe('lock date (Tokyo time)', () => {
    afterEach(() => jest.useRealTimers());

    it('lock date today → 403, tomorrow → allowed', async () => {
      jest.useFakeTimers({
        now: new Date('2026-12-17T03:00:00Z'),
        doNotFake: ['nextTick', 'setImmediate'],
      });
      const today = setup({ users: [makeUser({ lockDate: new Date('2026-12-17T00:00:00Z') })] });
      await expectCode(today.login(), 403, ERROR_CODES.ACCOUNT_LOCKED);
      expect(today.verifier.verify).not.toHaveBeenCalled();
      expect(today.audit[0].details).toEqual({ reason: 'lock_date_reached' });

      const tomorrow = setup({ users: [makeUser({ lockDate: new Date('2026-12-18T00:00:00Z') })] });
      await expect(tomorrow.login()).resolves.toMatchObject({ token: 'token-1' });
    });
  });

  it('right password after a few failures resets the counter', async () => {
    const t = setup();
    t.setVerifier('invalid');
    await t.login('wrong').catch(() => undefined);
    await t.login('wrong').catch(() => undefined);
    expect(t.users[0].failedLoginCount).toBe(2);
    t.setVerifier('ok');
    await t.login();
    expect(t.users[0].failedLoginCount).toBe(0);
  });

  it('Auth0 too_many_attempts → 403 ACCOUNT_LOCKED, counter unchanged, login_blocked audited', async () => {
    const t = setup({ users: [makeUser({ failedLoginCount: 1 })] });
    t.setVerifier('too_many_attempts');
    await expectCode(t.login('x'), 403, ERROR_CODES.ACCOUNT_LOCKED);
    expect(t.users[0].failedLoginCount).toBe(1);
    expect(t.users[0].status).toBe('active');
    expect(t.audit).toEqual([
      expect.objectContaining({ action: 'login_blocked', details: { reason: 'auth0_blocked' } }),
    ]);
  });

  it('mfa_required → 403 MFA_REQUIRED, counter reset, no session', async () => {
    const t = setup({ users: [makeUser({ failedLoginCount: 3 })] });
    t.setVerifier('mfa_required');
    await expectCode(t.login(), 403, ERROR_CODES.MFA_REQUIRED);
    expect(t.users[0].failedLoginCount).toBe(0);
    expect(t.sessionsService.create).not.toHaveBeenCalled();
  });

  it('Auth0 unavailable → 503 propagated, counter unchanged, nothing audited', async () => {
    const t = setup({ users: [makeUser({ failedLoginCount: 4 })] });
    t.setVerifier(new ServiceUnavailableException('Authentication service unavailable'));
    await expect(t.login()).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(t.users[0].failedLoginCount).toBe(4);
    expect(t.users[0].status).toBe('active');
    expect(t.audit).toEqual([]);
  });

  it('right password but the account got locked concurrently → 403, no session', async () => {
    const t = setup();
    t.verifier.verify.mockImplementationOnce(async () => {
      t.users[0].status = 'locked';
      return 'ok';
    });
    await expectCode(t.login(), 403, ERROR_CODES.ACCOUNT_LOCKED);
    expect(t.sessionsService.create).not.toHaveBeenCalled();
    expect(t.audit.filter((e) => e.action === 'login_succeeded')).toHaveLength(0);
  });

  it('never puts the password into audit rows', async () => {
    const t = setup({ maxAttempts: 3 });
    t.setVerifier('invalid');
    for (let i = 0; i < 4; i++) await t.login('Secret-typed-pw').catch(() => undefined);
    await t.login('Secret-typed-pw', 'UNKNOWN').catch(() => undefined);
    expect(JSON.stringify(t.audit)).not.toContain('Secret-typed-pw');
  });
});

describe('AuthService two-step verification (#22229)', () => {
  const admin = (over: Partial<FakeUser> = {}) =>
    makeUser({ role: 'hq_admin', email: 'taro.yamada@example.com', ...over });
  const asChallenge = (r: unknown) => r as MfaChallengeResponse;
  const T0 = new Date('2026-12-17T03:00:00.000Z');

  afterEach(() => jest.useRealTimers());
  const freeze = (at: Date = T0) =>
    jest.useFakeTimers({ now: at, doNotFake: ['nextTick', 'setImmediate'] });

  describe('login', () => {
    it.each(['hq_admin', 'area_admin', 'facility_manager'])(
      '%s with the right password → challenge without token; code emailed; mfa_code_sent; no session',
      async (role) => {
        freeze();
        const t = setup({ users: [admin({ role, failedLoginCount: 2 })] });
        const res = await t.login();
        expect(res).toEqual({
          mfaRequired: true,
          challengeId: 'challenge-1',
          maskedEmail: 't*****@example.com',
          expiresAt: '2026-12-17T03:10:00.000Z',
          resendAvailableAt: '2026-12-17T03:01:00.000Z',
        });
        expect(res).not.toHaveProperty('token');
        expect(t.sessionsService.create).not.toHaveBeenCalled();
        expect(t.users[0].failedLoginCount).toBe(0);
        expect(t.users[0].lastLoginAt).toBeNull();
        expect(t.sent).toHaveLength(1);
        expect(t.sent[0].to).toBe('taro.yamada@example.com');
        expect(t.codeInMail()).toMatch(/^[0-9]{6}$/);
        expect(t.audit).toEqual([
          expect.objectContaining({
            action: 'mfa_code_sent',
            ip: '203.0.113.9',
            details: { resend: false },
          }),
        ]);
      },
    );

    it('admin switch off → admins get a session at once', async () => {
      const t = setup({ users: [admin()], policy: { adminRequired: false } });
      const res = await t.login();
      expect(res).toMatchObject({ token: 'token-1' });
      expect(t.sent).toEqual([]);
    });

    it('staff: no code by default; with two_factor_enabled or the staff switch → code', async () => {
      expect(await setup().login()).toMatchObject({ token: 'token-1' });
      const personal = setup({ users: [makeUser({ twoFactorEnabled: true })] });
      expect(await personal.login()).toMatchObject({ mfaRequired: true });
      const all = setup({ policy: { staffRequired: true } });
      expect(await all.login()).toMatchObject({ mfaRequired: true });
    });

    it('code required but no email → 403 MFA_UNAVAILABLE, login_blocked no_email, nothing sent', async () => {
      const t = setup({
        users: [makeUser({ email: null, failedLoginCount: 1 })],
        policy: { staffRequired: true },
      });
      await expectCode(t.login(), 403, ERROR_CODES.MFA_UNAVAILABLE);
      expect(t.users[0].failedLoginCount).toBe(0);
      expect(t.sent).toEqual([]);
      expect(t.challenges.rows).toEqual([]);
      expect(t.sessionsService.create).not.toHaveBeenCalled();
      expect(t.audit).toEqual([
        expect.objectContaining({ action: 'login_blocked', details: { reason: 'no_email' } }),
      ]);
    });

    it('mail server down → 503, challenge dropped, no mfa_code_sent', async () => {
      const t = setup({ users: [admin()] });
      t.setMailError(new ServiceUnavailableException('Mail service unavailable'));
      await expect(t.login()).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(t.challenges.rows).toEqual([]);
      expect(t.challenges.remove).toHaveBeenCalledWith('row-1');
      expect(t.audit.filter((e) => e.action === 'mfa_code_sent')).toEqual([]);
    });

    it('a valid remembered device of the same user skips the code; audited trustedDevice', async () => {
      const t = setup({ users: [admin()] });
      t.devices.push({
        userId: UUID,
        token: 'dev-ok',
        revoked: false,
        expiresAt: new Date('2099-01-01'),
      });
      const res = await t.login(PASSWORD, 'T-STAFF-01', undefined, 'dev-ok');
      expect(res).toMatchObject({ token: 'token-1' });
      expect(t.trustedDevices.use).toHaveBeenCalledWith(UUID, 'dev-ok');
      expect(t.sent).toEqual([]);
      expect(t.audit).toEqual([
        expect.objectContaining({ action: 'login_succeeded', details: { trustedDevice: true } }),
      ]);
    });

    it.each([
      ['unknown', 'nope'],
      ['revoked', 'dev-revoked'],
      ['expired', 'dev-expired'],
      ["another user's", 'dev-other'],
    ])('%s remembered-device token → code asked', async (_label, token) => {
      const t = setup({ users: [admin()] });
      t.devices.push(
        { userId: UUID, token: 'dev-revoked', revoked: true, expiresAt: new Date('2099-01-01') },
        { userId: UUID, token: 'dev-expired', revoked: false, expiresAt: new Date('2000-01-01') },
        {
          userId: 'someone-else',
          token: 'dev-other',
          revoked: false,
          expiresAt: new Date('2099-01-01'),
        },
      );
      expect(await t.login(PASSWORD, 'T-STAFF-01', undefined, token)).toMatchObject({
        mfaRequired: true,
      });
    });

    it('a remembered-device token never skips the password', async () => {
      const t = setup({ users: [admin()] });
      t.devices.push({
        userId: UUID,
        token: 'dev-ok',
        revoked: false,
        expiresAt: new Date('2099-01-01'),
      });
      t.setVerifier('invalid');
      await expectCode(
        t.login('wrong', 'T-STAFF-01', undefined, 'dev-ok'),
        401,
        ERROR_CODES.INVALID_CREDENTIALS,
      );
      expect(t.trustedDevices.use).not.toHaveBeenCalled();
    });

    it('account locked between the password check and the code → 403, nothing sent', async () => {
      const t = setup({ users: [admin()] });
      t.verifier.verify.mockImplementationOnce(async () => {
        t.users[0].status = 'locked';
        return 'ok';
      });
      await expectCode(t.login(), 403, ERROR_CODES.ACCOUNT_LOCKED);
      expect(t.sent).toEqual([]);
    });
  });

  describe('verifyMfa', () => {
    async function pending(over: Partial<FakeUser> = {}) {
      const t = setup({ users: [admin(over)] });
      const challenge = asChallenge(await t.login());
      t.audit.length = 0;
      const verify = (code: string, extra: { rememberDevice?: boolean; device?: string } = {}) =>
        t.service.verifyMfa({ challengeId: challenge.challengeId, code, ...extra }, t.ctx);
      return { ...t, challenge, verify };
    }
    const wrongOf = (code: string) => (code === '000000' ? '000001' : '000000');

    it('right code → session usable, login_succeeded { mfa: true }, lastLoginAt set; no device by default', async () => {
      const t = await pending();
      const res = await t.verify(t.codeInMail());
      expect(res).toEqual({
        token: 'token-1',
        expiresAt: '2027-01-16T00:00:00.000Z',
        user: {
          id: UUID,
          employeeCode: 'T-STAFF-01',
          name: 'Test Staff',
          displayName: null,
          role: 'hq_admin',
        },
        passwordChangeRequired: false,
      });
      expect(t.users[0].lastLoginAt).toBeInstanceOf(Date);
      expect(t.trustedDevices.create).not.toHaveBeenCalled();
      expect(t.audit).toEqual([
        expect.objectContaining({
          action: 'login_succeeded',
          ip: '203.0.113.9',
          details: { mfa: true },
        }),
      ]);
    });

    it('rememberDevice → device token valid 30 days; device_remembered audited with the device', async () => {
      freeze();
      const t = await pending();
      const res = (await t.verify(t.codeInMail(), {
        rememberDevice: true,
        device: 'Pixel 9',
      })) as MfaVerifyResponse;
      expect(res.trustedDeviceToken).toBe('device-1');
      expect(res.trustedDeviceExpiresAt).toBe('2027-01-16T03:00:00.000Z');
      expect(t.trustedDevices.create).toHaveBeenCalledWith(
        UUID,
        expect.objectContaining({ device: 'Pixel 9', ip: '203.0.113.9' }),
        expect.anything(),
        expect.any(Date),
      );
      expect(t.audit.map((e) => e.action)).toEqual(['login_succeeded', 'device_remembered']);
      expect(t.audit[1]).toMatchObject({ device: 'Pixel 9', ip: '203.0.113.9' });
    });

    it('wrong code → 401 MFA_CODE_INVALID with mfa_failed { attempts }; the 5th → EXPIRED; the right code then fails', async () => {
      const t = await pending();
      const right = t.codeInMail();
      for (let i = 1; i <= 4; i++)
        await expectCode(t.verify(wrongOf(right)), 401, ERROR_CODES.MFA_CODE_INVALID);
      await expectCode(t.verify(wrongOf(right)), 401, ERROR_CODES.MFA_CHALLENGE_EXPIRED);
      await expectCode(t.verify(right), 401, ERROR_CODES.MFA_CHALLENGE_EXPIRED);
      expect(t.audit.map((e) => e.details)).toEqual(
        [1, 2, 3, 4, 5].map((attempts) => ({ attempts })),
      );
      expect(t.sessionsService.create).not.toHaveBeenCalled();
    });

    it('the right code on the 5th try still works', async () => {
      const t = await pending();
      const right = t.codeInMail();
      for (let i = 1; i <= 4; i++) await t.verify(wrongOf(right)).catch(() => undefined);
      await expect(t.verify(right)).resolves.toMatchObject({ token: 'token-1' });
    });

    it('a code works once: the second use → EXPIRED', async () => {
      const t = await pending();
      await t.verify(t.codeInMail());
      await expectCode(t.verify(t.codeInMail()), 401, ERROR_CODES.MFA_CHALLENGE_EXPIRED);
      expect(t.sessionsService.create).toHaveBeenCalledTimes(1);
    });

    it('two parallel right verifies → exactly one session', async () => {
      const t = await pending();
      const code = t.codeInMail();
      const results = await Promise.allSettled([t.verify(code), t.verify(code)]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(t.sessionsService.create).toHaveBeenCalledTimes(1);
    });

    it('unknown challenge → EXPIRED, nothing audited', async () => {
      const t = setup({ users: [admin()] });
      await expectCode(
        t.service.verifyMfa({ challengeId: 'nope', code: '123456' }, t.ctx),
        401,
        ERROR_CODES.MFA_CHALLENGE_EXPIRED,
      );
      expect(t.audit).toEqual([]);
    });

    it('expiry with a fixed clock: works at 9:59, refused at 10:00', async () => {
      freeze();
      const t = await pending();
      jest.setSystemTime(new Date(T0.getTime() + 10 * 60_000 - 1000));
      await expect(t.verify(t.codeInMail())).resolves.toMatchObject({ token: 'token-1' });

      freeze();
      const late = await pending();
      jest.setSystemTime(new Date(T0.getTime() + 10 * 60_000));
      await expectCode(late.verify(late.codeInMail()), 401, ERROR_CODES.MFA_CHALLENGE_EXPIRED);
    });

    it.each([
      ['locked', { status: 'locked' as const }, 'locked'],
      ['retired', { status: 'retired' as const }, 'retired'],
    ])(
      'account %s while waiting for the code → 403 ACCOUNT_LOCKED, no session',
      async (_l, change, reason) => {
        const t = await pending();
        Object.assign(t.users[0], change);
        await expectCode(t.verify(t.codeInMail()), 403, ERROR_CODES.ACCOUNT_LOCKED);
        expect(t.sessionsService.create).not.toHaveBeenCalled();
        expect(t.audit).toEqual([
          expect.objectContaining({ action: 'login_blocked', details: { reason } }),
        ]);
      },
    );

    it('never puts codes, challenge ids or device tokens into audit rows', async () => {
      const t = await pending();
      const right = t.codeInMail();
      await t.verify(wrongOf(right)).catch(() => undefined);
      const res = (await t.verify(right, { rememberDevice: true })) as MfaVerifyResponse;
      const rows = JSON.stringify(t.audit);
      expect(rows).not.toContain(right);
      expect(rows).not.toContain(t.challenge.challengeId);
      expect(rows).not.toContain(res.trustedDeviceToken);
      expect(rows).not.toContain(res.token);
    });
  });

  describe('resendMfa', () => {
    async function pending() {
      freeze();
      const t = setup({ users: [admin()] });
      const challenge = asChallenge(await t.login());
      t.audit.length = 0;
      const resend = () => t.service.resendMfa({ challengeId: challenge.challengeId }, t.ctx);
      const verify = (code: string) =>
        t.service.verifyMfa({ challengeId: challenge.challengeId, code }, t.ctx);
      const later = (seconds: number) => jest.setSystemTime(new Date(Date.now() + seconds * 1000));
      return { ...t, challenge, resend, verify, later };
    }

    it('before 60 seconds → 429 MFA_RESEND_TOO_SOON with resendAvailableAt; nothing sent', async () => {
      const t = await pending();
      t.later(59);
      const err = (await t.resend().catch((e: unknown) => e)) as AppException;
      expect(err.getStatus()).toBe(429);
      expect(err.code).toBe(ERROR_CODES.MFA_RESEND_TOO_SOON);
      expect(err.details).toEqual({ resendAvailableAt: '2026-12-17T03:01:00.000Z' });
      expect(t.sent).toHaveLength(1);
    });

    it('after 60 seconds → a new code; the old code is refused; attempts restart; audited resend', async () => {
      const t = await pending();
      const old = t.codeInMail();
      await t.verify(old === '000000' ? '000001' : '000000').catch(() => undefined);
      t.later(60);
      const res = await t.resend();
      expect(res).toEqual({
        mfaRequired: true,
        challengeId: t.challenge.challengeId,
        maskedEmail: 't*****@example.com',
        expiresAt: '2026-12-17T03:11:00.000Z',
        resendAvailableAt: '2026-12-17T03:02:00.000Z',
      });
      const fresh = t.codeInMail();
      expect(t.sent).toHaveLength(2);
      expect(fresh).not.toBe(old);
      expect(t.challenges.rows[0].attempts).toBe(0);
      expect(t.audit.map((e) => e.action)).toEqual(['mfa_failed', 'mfa_code_sent']);
      expect(t.audit[1]).toMatchObject({
        details: { resend: true, resendCount: 1 },
        ip: '203.0.113.9',
      });
      await expectCode(t.verify(old), 401, ERROR_CODES.MFA_CODE_INVALID);
      await expect(t.verify(fresh)).resolves.toMatchObject({ token: 'token-1' });
    });

    it('5 resends allowed, the 6th → EXPIRED', async () => {
      const t = await pending();
      for (let i = 1; i <= 5; i++) {
        t.later(60);
        await t.resend();
      }
      t.later(60);
      await expectCode(t.resend(), 401, ERROR_CODES.MFA_CHALLENGE_EXPIRED);
      expect(t.sent).toHaveLength(6);
    });

    it('used or exhausted challenge → EXPIRED', async () => {
      const t = await pending();
      await t.verify(t.codeInMail());
      t.later(60);
      await expectCode(t.resend(), 401, ERROR_CODES.MFA_CHALLENGE_EXPIRED);
    });

    it('mail server down on resend → 503 and the challenge is dropped', async () => {
      const t = await pending();
      t.later(60);
      t.setMailError(new ServiceUnavailableException('Mail service unavailable'));
      await expect(t.resend()).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(t.challenges.rows).toEqual([]);
    });

    it('account locked meanwhile → 403, nothing sent', async () => {
      const t = await pending();
      t.users[0].status = 'locked';
      t.later(60);
      await expectCode(t.resend(), 403, ERROR_CODES.ACCOUNT_LOCKED);
      expect(t.sent).toHaveLength(1);
    });
  });
});

describe('AuthService.logout / forceLogout', () => {
  const actor: AuthUser = { id: 'admin-1', role: 'hq_admin', facilityId: 'hq', regionId: null };

  it('logout revokes only the current session and audits logout', async () => {
    const t = setup();
    t.sessions.push(
      { userId: UUID, token: 'a', revoked: false },
      { userId: UUID, token: 'b', revoked: false },
    );
    const me: AuthUser = { id: UUID, role: 'staff', facilityId: 'fac-1', regionId: 'r1' };
    await t.service.logout('a', me, t.ctx);
    expect(t.sessions.map((s) => s.revoked)).toEqual([true, false]);
    expect(t.audit).toEqual([
      expect.objectContaining({
        action: 'logout',
        actorUserId: UUID,
        targetUserId: UUID,
        facilityId: 'fac-1',
        ip: '203.0.113.9',
        details: { revokedSessions: 1 },
      }),
    ]);
  });

  it.each<[string, AuthUser, string]>([
    [
      'area admin on a peer area admin',
      { id: 'a1', role: 'area_admin', facilityId: 'ao', regionId: 'r1' },
      'area_admin',
    ],
    [
      'facility manager on another facility manager',
      { id: 'm1', role: 'facility_manager', facilityId: 'fac-1', regionId: 'r1' },
      'facility_manager',
    ],
    [
      'facility manager on an hq admin',
      { id: 'm1', role: 'facility_manager', facilityId: 'fac-1', regionId: 'r1' },
      'hq_admin',
    ],
  ])('forceLogout: %s → 404 (role not lockable), nothing revoked', async (_label, who, role) => {
    const t = setup({ users: [makeUser({ role })] });
    t.sessions.push({ userId: UUID, token: 'a', revoked: false });
    await expect(t.service.forceLogout(who, UUID, t.ctx)).rejects.toBeInstanceOf(NotFoundException);
    expect(t.sessions[0].revoked).toBe(false);
    expect(t.audit).toEqual([]);
  });

  it('forceLogout revokes every session of the target and audits force_logout', async () => {
    const t = setup();
    t.sessions.push(
      { userId: UUID, token: 'a', revoked: false },
      { userId: UUID, token: 'b', revoked: false },
    );
    await expect(t.service.forceLogout(actor, UUID, t.ctx)).resolves.toEqual({
      revokedSessions: 2,
    });
    expect(t.scope.assertCan).toHaveBeenCalledWith(actor, 'account.manage', {
      facilityId: 'fac-1',
    });
    expect(t.sessions.every((s) => s.revoked)).toBe(true);
    expect(t.audit).toEqual([
      expect.objectContaining({
        action: 'force_logout',
        actorUserId: 'admin-1',
        targetUserId: UUID,
        facilityId: 'fac-1',
        details: { revokedSessions: 2 },
      }),
    ]);
  });

  it.each([
    ['not a uuid', 'abc'],
    ['missing user', '22222222-2222-4222-8222-222222222222'],
  ])('forceLogout on %s → 404, nothing revoked', async (_label, id) => {
    const t = setup();
    await expect(t.service.forceLogout(actor, id, t.ctx)).rejects.toBeInstanceOf(NotFoundException);
    expect(t.sessionsService.revokeAllForUser).not.toHaveBeenCalled();
    expect(t.audit).toEqual([]);
  });

  it.each([
    ['out of scope (404)', new NotFoundException('Not found')],
    ['no permission (403)', new ForbiddenException('Permission denied')],
  ])('forceLogout %s → error from ScopeService, nothing revoked', async (_label, error) => {
    const t = setup();
    t.sessions.push({ userId: UUID, token: 'a', revoked: false });
    t.scope.assertCan.mockRejectedValueOnce(error);
    await expect(t.service.forceLogout(actor, UUID, t.ctx)).rejects.toBe(error);
    expect(t.sessions[0].revoked).toBe(false);
    expect(t.audit).toEqual([]);
    expect(t.realtime.revokeSessions).not.toHaveBeenCalled();
  });

  describe('realtime connections of revoked sessions', () => {
    it('logout cuts the realtime connection of the current session only', async () => {
      const t = setup();
      t.sessions.push(
        { userId: UUID, token: 'a', revoked: false },
        { userId: UUID, token: 'b', revoked: false },
      );
      const me: AuthUser = { id: UUID, role: 'staff', facilityId: 'fac-1', regionId: 'r1' };
      await t.service.logout('a', me, t.ctx);
      expect(t.realtime.revokeSessions).toHaveBeenCalledWith(['sid-a'], 'logout');
    });

    it('logout of an already ended session → nothing to cut', async () => {
      const t = setup();
      const me: AuthUser = { id: UUID, role: 'staff', facilityId: 'fac-1', regionId: 'r1' };
      await t.service.logout('gone', me, t.ctx);
      expect(t.realtime.revokeSessions).not.toHaveBeenCalled();
    });

    it('forceLogout cuts every revoked session, after the transaction committed', async () => {
      const t = setup();
      t.sessions.push(
        { userId: UUID, token: 'a', revoked: false },
        { userId: UUID, token: 'b', revoked: false },
      );
      await t.service.forceLogout(actor, UUID, t.ctx);
      expect(t.timeline).toEqual(['commit', 'revoke:force_logout:sid-a,sid-b']);
    });

    it('forceLogout whose transaction fails (audit error) → no realtime disconnect', async () => {
      const t = setup();
      t.sessions.push({ userId: UUID, token: 'a', revoked: false });
      const boom = new Error('audit failed');
      (t.prisma.$transaction as jest.Mock).mockImplementationOnce(async () => {
        throw boom;
      });
      await expect(t.service.forceLogout(actor, UUID, t.ctx)).rejects.toBe(boom);
      expect(t.realtime.revokeSessions).not.toHaveBeenCalled();
    });

    it('locking after too many wrong passwords cuts the sessions after the commit', async () => {
      const t = setup({ users: [makeUser({ failedLoginCount: 4 })] });
      t.sessions.push({ userId: UUID, token: 'old', revoked: false });
      t.setVerifier('invalid');
      await expectCode(t.login('wrong'), 403, ERROR_CODES.ACCOUNT_LOCKED);
      expect(t.timeline).toEqual(['commit', 'revoke:locked:sid-old']);
    });

    it('a concurrent attempt that finds the account already locked cuts nothing', async () => {
      const t = setup({ users: [makeUser({ failedLoginCount: 4 })] });
      t.sessions.push({ userId: UUID, token: 'old', revoked: false });
      t.setVerifier('invalid');
      // Another request locks between the status check and the lock: no row is updated here.
      t.verifier.verify.mockImplementationOnce(async () => {
        t.users[0].status = 'locked';
        return 'invalid';
      });
      await expectCode(t.login('wrong'), 403, ERROR_CODES.ACCOUNT_LOCKED);
      const cut = t.realtime.revokeSessions.mock.calls.flatMap(([ids]) => ids);
      expect(cut).toEqual([]);
      expect(t.sessions[0].revoked).toBe(false);
    });
  });
});

describe('deviceOf', () => {
  it('prefers the app device, falls back to the User-Agent, truncates to 100', () => {
    expect(deviceOf('Pixel', 'UA')).toBe('Pixel');
    expect(deviceOf(undefined, 'UA')).toBe('UA');
    expect(deviceOf('', 'UA')).toBe('UA');
    expect(deviceOf(undefined, null)).toBeNull();
    expect(deviceOf('x'.repeat(150), null)).toHaveLength(100);
  });
});

describe('AuthService.login with a temporary password (#22230)', () => {
  const future = () => new Date(Date.now() + 86_400_000);
  const past = () => new Date(Date.now() - 1000);

  it('valid temporary password → session with passwordChangeRequired: true', async () => {
    const t = setup({
      users: [makeUser({ passwordChangeRequired: true, tempPasswordExpiresAt: future() })],
    });
    const res = await t.login();
    expect(res).toMatchObject({ token: 'token-1', passwordChangeRequired: true });
  });

  it('expired temporary password, right password → 403 TEMP_PASSWORD_EXPIRED, not counted', async () => {
    const t = setup({
      users: [
        makeUser({
          passwordChangeRequired: true,
          tempPasswordExpiresAt: past(),
          failedLoginCount: 2,
        }),
      ],
    });
    await expectCode(t.login(), 403, ERROR_CODES.TEMP_PASSWORD_EXPIRED);
    expect(t.users[0].failedLoginCount).toBe(2);
    expect(t.sessions).toEqual([]);
    expect(t.audit).toEqual([
      expect.objectContaining({
        action: 'login_blocked',
        details: { reason: 'temp_password_expired' },
      }),
    ]);
  });

  it('expired temporary password, wrong password → the usual 401, counted', async () => {
    const t = setup({
      users: [makeUser({ passwordChangeRequired: true, tempPasswordExpiresAt: past() })],
    });
    t.setVerifier('invalid');
    await expectCode(t.login('wrong'), 401, ERROR_CODES.INVALID_CREDENTIALS);
    expect(t.users[0].failedLoginCount).toBe(1);
  });

  it('temporary password expiring while the code is on its way → 403 TEMP_PASSWORD_EXPIRED', async () => {
    const t = setup({
      users: [
        makeUser({
          role: 'hq_admin',
          passwordChangeRequired: true,
          tempPasswordExpiresAt: future(),
        }),
      ],
    });
    const challenge = (await t.login()) as MfaChallengeResponse;
    t.users[0].tempPasswordExpiresAt = past();
    await expectCode(
      t.service.verifyMfa({ challengeId: challenge.challengeId, code: t.codeInMail() }, t.ctx),
      403,
      ERROR_CODES.TEMP_PASSWORD_EXPIRED,
    );
    expect(t.sessions).toEqual([]);
  });
});

describe('isTempPasswordExpired', () => {
  const now = new Date('2026-12-18T00:00:00Z');

  it.each([
    ['no temporary password', false, null, false],
    ['flag without a date', true, null, false],
    ['one second left', true, new Date(now.getTime() + 1000), false],
    ['exactly now', true, now, true],
    ['past', true, new Date(now.getTime() - 1000), true],
    ['old date but flag cleared', false, new Date(now.getTime() - 1000), false],
  ])('%s → %s', (_label, passwordChangeRequired, tempPasswordExpiresAt, expected) => {
    expect(isTempPasswordExpired({ passwordChangeRequired, tempPasswordExpiresAt }, now)).toBe(
      expected,
    );
  });
});

describe('AuthService.checkCurrentPassword (#22230)', () => {
  const selfOf = (u: FakeUser): SelfContext => ({
    ip: '203.0.113.9',
    device: 'Pixel',
    actorUserId: u.id,
    targetUserId: u.id,
    facilityId: u.facilityId,
  });
  const check = (t: ReturnType<typeof setup>, password = PASSWORD) =>
    t.service.checkCurrentPassword(
      { ...t.users[0], role: 'staff' } as never,
      password,
      selfOf(t.users[0]),
    );

  it('right password → resolves and clears the failure streak', async () => {
    const t = setup({ users: [makeUser({ failedLoginCount: 3 })] });
    await expect(check(t)).resolves.toBeUndefined();
    expect(t.users[0].failedLoginCount).toBe(0);
    expect(t.verifier.verify).toHaveBeenCalledWith({
      username: 'T-STAFF-01',
      password: PASSWORD,
      ip: '203.0.113.9',
    });
  });

  it('mfa_required from Auth0 counts as right', async () => {
    const t = setup({ users: [makeUser({ failedLoginCount: 1 })] });
    t.setVerifier('mfa_required');
    await expect(check(t)).resolves.toBeUndefined();
    expect(t.users[0].failedLoginCount).toBe(0);
  });

  it('wrong password → 400 CURRENT_PASSWORD_INVALID, counted, login_failed audited', async () => {
    const t = setup();
    t.setVerifier('invalid');
    await expectCode(check(t, 'wrong'), 400, ERROR_CODES.CURRENT_PASSWORD_INVALID);
    expect(t.users[0].failedLoginCount).toBe(1);
    expect(t.audit).toEqual([
      expect.objectContaining({
        action: 'login_failed',
        device: 'Pixel',
        details: { reason: 'invalid_current_password', failedCount: 1 },
      }),
    ]);
    expect(JSON.stringify(t.audit)).not.toContain('wrong');
  });

  it('the N-th wrong password locks the account and ends its sessions → 403 ACCOUNT_LOCKED', async () => {
    const t = setup({ users: [makeUser({ failedLoginCount: 4 })] });
    t.sessions.push({ userId: UUID, token: 'live', revoked: false });
    t.setVerifier('invalid');
    await expectCode(check(t, 'wrong'), 403, ERROR_CODES.ACCOUNT_LOCKED);
    expect(t.users[0]).toMatchObject({ status: 'locked', lockReason: 'too_many_failures' });
    expect(t.sessions[0].revoked).toBe(true);
  });

  it('Auth0 unavailable → 503, not counted', async () => {
    const t = setup({ users: [makeUser({ failedLoginCount: 2 })] });
    t.setVerifier(new ServiceUnavailableException('down'));
    await expect(check(t)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(t.users[0].failedLoginCount).toBe(2);
  });

  it('Auth0 block → 403 ACCOUNT_LOCKED, not counted', async () => {
    const t = setup();
    t.setVerifier('too_many_attempts');
    await expectCode(check(t), 403, ERROR_CODES.ACCOUNT_LOCKED);
    expect(t.users[0].failedLoginCount).toBe(0);
  });

  it('account already locked → 403 ACCOUNT_LOCKED without asking Auth0', async () => {
    const t = setup({ users: [makeUser({ status: 'locked' })] });
    await expectCode(check(t), 403, ERROR_CODES.ACCOUNT_LOCKED);
    expect(t.verifier.verify).not.toHaveBeenCalled();
  });
});
