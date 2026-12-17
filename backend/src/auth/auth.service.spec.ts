import { ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ERROR_CODES } from '@shisetsu/shared';
import type { AuditEntry, AuditService } from '../audit/audit.service';
import { AppException } from '../common/errors/app-exception';
import type { PrismaService } from '../common/prisma/prisma.service';
import type { AuthUser } from '../permissions/current-user';
import type { ScopeService } from '../permissions/scope.service';
import type { SettingsService } from '../permissions/settings.service';
import { AuthService, deviceOf } from './auth.service';
import type { PasswordCheckResult, PasswordVerifier } from './password-verifier';
import type { SessionsService } from './sessions.service';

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
    ...over,
  };
}

/** Small in-memory world: users, sessions, audit rows; only what AuthService uses. */
function setup(opts: { users?: FakeUser[]; maxAttempts?: number } = {}) {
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
  });

  const userApi = {
    findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
      const u = users.find((x) => x.id === where.id);
      return u ? pick(u) : null;
    }),
    update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const u = users.find((x) => x.id === where.id);
      if (!u) throw new Error('not found');
      const inc = data.failedLoginCount as { increment?: number } | number;
      if (typeof inc === 'object') u.failedLoginCount += inc.increment ?? 0;
      else u.failedLoginCount = inc;
      return { failedLoginCount: u.failedLoginCount };
    }),
    updateMany: jest.fn(
      async ({ where, data }: { where: { id: string; status: string }; data: Partial<FakeUser> }) => {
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
        const u = users.find((x) => x.id === id && x.status === 'active' && x.failedLoginCount < max);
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
      if (!strings.join('?').includes('GREATEST(failed_login_count - 1, 0)')) throw new Error('unexpected SQL');
      const u = users.find((x) => x.id === id);
      if (u) u.failedLoginCount = Math.max(u.failedLoginCount - 1, 0);
      return u ? 1 : 0;
    }),
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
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
      return Boolean(s);
    }),
    revokeAllForUser: jest.fn(async (userId: string) => {
      const live = sessions.filter((x) => x.userId === userId && !x.revoked);
      live.forEach((x) => (x.revoked = true));
      return live.length;
    }),
  };
  const auditService = { record: jest.fn(async (e: AuditEntry) => void audit.push(e)) };
  const settings = { getLoginMaxAttempts: jest.fn(async () => opts.maxAttempts ?? 5) };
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
    verifier as PasswordVerifier,
  );
  const ctx = { ip: '203.0.113.9', userAgent: 'Mozilla/5.0 test' };
  const login = (password = PASSWORD, employeeCode = 'T-STAFF-01', device?: string) =>
    service.login({ employeeCode, password, device }, ctx);
  const setVerifier = (r: PasswordCheckResult | Error) => (verifierResult = r);

  return { service, users, audit, sessions, verifier, settings, scope, prisma, ctx, login, setVerifier, sessionsService };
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
      user: { id: UUID, employeeCode: 'T-STAFF-01', name: 'Test Staff', displayName: null, role: 'staff' },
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
    const res = await t.login(PASSWORD, 't-staff-01');
    expect(res.user.employeeCode).toBe('T-STAFF-01');
    expect(t.verifier.verify).toHaveBeenCalledWith(expect.objectContaining({ username: 'T-STAFF-01' }));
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
    t.sessions.push({ userId: UUID, token: 'old-1', revoked: false }, { userId: UUID, token: 'old-2', revoked: false });
    t.setVerifier('invalid');

    await expectCode(t.login('wrong'), 401, ERROR_CODES.INVALID_CREDENTIALS); // 4th
    expect(t.users[0].status).toBe('active');
    await expectCode(t.login('wrong'), 403, ERROR_CODES.ACCOUNT_LOCKED); // 5th

    expect(t.users[0]).toMatchObject({ status: 'locked', lockReason: 'too_many_failures', failedLoginCount: 5 });
    expect(t.users[0].lockedAt).toBeInstanceOf(Date);
    expect(t.sessions.every((s) => s.revoked)).toBe(true);
    const locked = t.audit.filter((e) => e.action === 'account_locked');
    expect(locked).toEqual([
      expect.objectContaining({
        actorUserId: null,
        targetUserId: UUID,
        facilityId: 'fac-1',
        details: { reason: 'too_many_failures', failedCount: 5, revokedSessions: 2 },
      }),
    ]);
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
      Array.from({ length: 20 }, () => t.login('wrong').then(() => null, (e: AppException) => e.code)),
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
      expect.objectContaining({ action: 'login_blocked', targetUserId: UUID, details: { reason: 'locked' } }),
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
      jest.useFakeTimers({ now: new Date('2026-12-17T03:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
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

describe('AuthService.logout / forceLogout', () => {
  const actor: AuthUser = { id: 'admin-1', role: 'hq_admin', facilityId: 'hq', regionId: null };

  it('logout revokes only the current session and audits logout', async () => {
    const t = setup();
    t.sessions.push({ userId: UUID, token: 'a', revoked: false }, { userId: UUID, token: 'b', revoked: false });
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
    ['area admin on a peer area admin', { id: 'a1', role: 'area_admin', facilityId: 'ao', regionId: 'r1' }, 'area_admin'],
    ['facility manager on another facility manager', { id: 'm1', role: 'facility_manager', facilityId: 'fac-1', regionId: 'r1' }, 'facility_manager'],
    ['facility manager on an hq admin', { id: 'm1', role: 'facility_manager', facilityId: 'fac-1', regionId: 'r1' }, 'hq_admin'],
  ])('forceLogout: %s → 404 (role not lockable), nothing revoked', async (_label, who, role) => {
    const t = setup({ users: [makeUser({ role })] });
    t.sessions.push({ userId: UUID, token: 'a', revoked: false });
    await expect(t.service.forceLogout(who, UUID, t.ctx)).rejects.toBeInstanceOf(NotFoundException);
    expect(t.sessions[0].revoked).toBe(false);
    expect(t.audit).toEqual([]);
  });

  it('forceLogout revokes every session of the target and audits force_logout', async () => {
    const t = setup();
    t.sessions.push({ userId: UUID, token: 'a', revoked: false }, { userId: UUID, token: 'b', revoked: false });
    await expect(t.service.forceLogout(actor, UUID, t.ctx)).resolves.toEqual({ revokedSessions: 2 });
    expect(t.scope.assertCan).toHaveBeenCalledWith(actor, 'account.manage', { facilityId: 'fac-1' });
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
