import { INestApplication, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { seed } from '../prisma/seed';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import {
  PASSWORD_VERIFIER,
  type PasswordCheckInput,
  type PasswordCheckResult,
  type PasswordVerifier,
} from '../src/auth/password-verifier';
import { hashToken } from '../src/auth/sessions.service';
import { UsersService } from '../src/users/users.service';
import { APP_CONFIG, AppConfig } from '../src/common/config/app-config';
import { tokyoToday } from '../src/common/time/tokyo-date';
import { MAIL_SENDER, type MailMessage, type MailSender } from '../src/mail/mail-sender';
import { deleteAuditLogsForTest } from './audit-maintenance';

/** The only right password of each employee code, known to this test file only. */
const passwordOf = (code: string) => `Right-${code.toUpperCase()}-pw`;

/** Stand-in for Auth0: accepts exactly `passwordOf(code)`; `override` forces another answer. */
class FakePasswordVerifier implements PasswordVerifier {
  calls: PasswordCheckInput[] = [];
  override: PasswordCheckResult | Error | null = null;

  async verify(input: PasswordCheckInput): Promise<PasswordCheckResult> {
    this.calls.push(input);
    if (this.override instanceof Error) throw this.override;
    if (this.override) return this.override;
    return input.password === passwordOf(input.username) ? 'ok' : 'invalid';
  }
}

/** Stand-in for SMTP: keeps every email in memory; `failWith` makes sending fail. */
class FakeMailSender implements MailSender {
  sent: MailMessage[] = [];
  failWith: Error | null = null;

  async send(message: MailMessage): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.sent.push(message);
  }

  /** Code in the latest email to `to` ('' when none). */
  codeFor(to: string): string {
    const mail = this.sent.filter((m) => m.to === to).at(-1);
    return /確認コード: ([0-9]{6})/.exec(mail?.text ?? '')?.[1] ?? '';
  }
}

const SETTING_KEYS_USED = [
  'login_max_attempts',
  'two_factor_admin_required',
  'two_factor_staff_required',
];

/** Seed users whose state the tests change (reset before each test). */
const TARGETS = ['S-00002', 'S-00003', 'S-00004', 'S-00005', 'S-00006', 'S-00007', 'S-00008'];
const ACTORS = ['T-HQ-01', 'T-AREA-01', 'T-FAC-01', 'T-STAFF-01'];
/** Extra users created by this file (the seed has one area admin per region, one manager per facility). */
const extra = { areaAdmin: 'E2E-AUTH-AREA-2', facilityManager: 'E2E-AUTH-FM-2' };

describe('Login, sessions and force logout over HTTP (real test database)', () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  const verifier = new FakePasswordVerifier();
  const mail = new FakeMailSender();
  let app: INestApplication;
  let otherRegionUser: string;

  const http = () => request(app.getHttpServer());
  const login = (employeeCode: string, password = passwordOf(employeeCode), device?: string) =>
    http()
      .post('/auth/login')
      .send({ employeeCode, password, ...(device ? { device } : {}) });
  const me = (token: string) =>
    http().get('/me/permissions').set('Authorization', `Bearer ${token}`);
  const userOf = (code: string) => prisma.user.findUniqueOrThrow({ where: { employeeCode: code } });
  const verify = (body: Record<string, unknown>) => http().post('/auth/mfa/verify').send(body);
  /** Enters the code emailed to `employeeCode` for the challenge of a login response. */
  const enterCode = async (
    employeeCode: string,
    challengeId: string,
    extra: Record<string, unknown> = {},
  ) => {
    const { email } = await userOf(employeeCode);
    return verify({ challengeId, code: mail.codeFor(email ?? ''), ...extra });
  };
  /**
   * A working session token for `code`. Since #22229 admins (and anyone who needs it) get the
   * emailed code first: the helper enters it, so tests about other features keep their intent.
   */
  const tokenOf = async (code: string) => {
    const res = await login(code);
    expect(res.status).toBe(200);
    if (!res.body.mfaRequired) return res.body.token as string;
    const verified = await enterCode(code, res.body.challengeId);
    expect(verified.status).toBe(200);
    return verified.body.token as string;
  };
  const auditFor = async (code: string, action?: string) => {
    const user = await userOf(code);
    return prisma.auditLog.findMany({
      where: { targetUserId: user.id, ...(action ? { action } : {}) },
      orderBy: { occurredAt: 'asc' },
    });
  };

  beforeAll(async () => {
    await seed(prisma);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PASSWORD_VERIFIER)
      .useValue(verifier)
      .overrideProvider(MAIL_SENDER)
      .useValue(mail)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app, app.get<AppConfig>(APP_CONFIG));
    await app.init();

    const other = await prisma.user.findFirstOrThrow({
      where: {
        role: 'staff',
        status: 'active',
        lockDate: null,
        facility: { region: { code: 'R-02' } },
      },
      orderBy: { employeeCode: 'asc' },
    });
    otherRegionUser = other.employeeCode;

    const areaOffice = await prisma.facility.findUniqueOrThrow({ where: { code: 'AO-01' } });
    const testFacility = await prisma.facility.findUniqueOrThrow({ where: { code: 'F-TEST-01' } });
    await prisma.user.deleteMany({ where: { employeeCode: { in: Object.values(extra) } } });
    await prisma.user.createMany({
      data: [
        {
          employeeCode: extra.areaAdmin,
          name: 'E2E area admin 2',
          email: 'e2e-auth-area-2@example.com',
          role: 'area_admin',
          facilityId: areaOffice.id,
        },
        {
          employeeCode: extra.facilityManager,
          name: 'E2E facility manager 2',
          email: 'e2e-auth-fm-2@example.com',
          role: 'facility_manager',
          facilityId: testFacility.id,
        },
      ],
    });
  }, 60_000);

  beforeEach(async () => {
    const codes = [...TARGETS, ...ACTORS, otherRegionUser, ...Object.values(extra)];
    const users = await prisma.user.findMany({ where: { employeeCode: { in: codes } } });
    const ids = users.map((u) => u.id);
    await prisma.user.updateMany({
      where: { id: { in: ids } },
      data: {
        status: 'active',
        failedLoginCount: 0,
        lockedAt: null,
        lockReason: null,
        lockDate: null,
        twoFactorEnabled: false,
      },
    });
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.loginChallenge.deleteMany({ where: { userId: { in: ids } } });
    await prisma.trustedDevice.deleteMany({ where: { userId: { in: ids } } });
    // The database rejects deleting young audit rows: tests clean up through the maintenance bypass.
    await deleteAuditLogsForTest(prisma, {
      OR: [{ targetUserId: { in: ids } }, { actorUserId: { in: ids } }],
    });
    await prisma.appSetting.deleteMany({ where: { key: { in: SETTING_KEYS_USED } } });
    verifier.calls = [];
    verifier.override = null;
    mail.sent = [];
    mail.failWith = null;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { employeeCode: { in: Object.values(extra) } } });
    await prisma.appSetting.deleteMany({ where: { key: { in: SETTING_KEYS_USED } } });
    await app.close();
    await prisma.$disconnect();
  });

  describe('POST /auth/login', () => {
    it('right password → 200 with a token that opens a protected route; login_succeeded audited', async () => {
      const res = await login('S-00002', passwordOf('S-00002'), 'Pixel 9');
      expect(res.status).toBe(200);
      const user = await userOf('S-00002');
      expect(res.body).toEqual({
        token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        expiresAt: expect.any(String),
        user: {
          id: user.id,
          employeeCode: 'S-00002',
          name: user.name,
          displayName: user.displayName,
          role: 'staff',
        },
        passwordChangeRequired: false,
      });
      const days = (Date.parse(res.body.expiresAt) - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(29.9);
      expect(days).toBeLessThanOrEqual(30);
      expect(user.lastLoginAt).toBeInstanceOf(Date);

      const mine = await me(res.body.token);
      expect(mine.status).toBe(200);
      expect(mine.body.role).toBe('staff');

      const session = await prisma.userSession.findFirstOrThrow({ where: { userId: user.id } });
      expect(session.tokenHash).toBe(hashToken(res.body.token));
      expect(session.device).toBe('Pixel 9');

      const rows = await auditFor('S-00002', 'login_succeeded');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actorUserId: user.id,
        facilityId: user.facilityId,
        device: 'Pixel 9',
        ip: expect.stringMatching(/127\.0\.0\.1|::1/),
      });
      expect(verifier.calls).toEqual([
        { username: 'S-00002', password: passwordOf('S-00002'), ip: expect.any(String) },
      ]);
    });

    it('accepts the employee code in lower case', async () => {
      const res = await login('s-00002', passwordOf('S-00002'));
      expect(res.status).toBe(200);
      expect(res.body.user.employeeCode).toBe('S-00002');
    });

    it('wrong password → 401 INVALID_CREDENTIALS, count +1, login_failed with ip', async () => {
      const res = await login('S-00003', 'wrong', 'Galaxy Tab');
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' });
      expect((await userOf('S-00003')).failedLoginCount).toBe(1);
      const rows = await auditFor('S-00003', 'login_failed');
      expect(rows).toHaveLength(1);
      expect(rows[0].ip).toMatch(/127\.0\.0\.1|::1/);
      expect(rows[0].device).toBe('Galaxy Tab');
      expect(rows[0].details).toEqual({ reason: 'invalid_password', failedCount: 1 });
      expect(JSON.stringify(rows)).not.toContain('wrong');
    });

    it('unknown code → the same 401 body; audited with a null actor; verifier not called', async () => {
      const wrong = await login('S-00003', 'wrong');
      verifier.calls = [];
      const code = `NO-SUCH-${Date.now()}`;
      const unknown = await login(code, 'whatever');
      expect(unknown.status).toBe(401);
      expect(unknown.body).toEqual(wrong.body);
      expect(verifier.calls).toEqual([]);
      const rows = await prisma.auditLog.findMany({
        where: { action: 'login_failed', details: { path: ['employeeCode'], equals: code } },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ actorUserId: null, targetUserId: null });
      expect(rows[0].details).toEqual({ employeeCode: code, reason: 'unknown_user' });
    });

    it('5 wrong passwords lock the account; old sessions die; the right password is then refused without asking Auth0', async () => {
      const oldToken = await tokenOf('S-00004');
      expect((await me(oldToken)).status).toBe(200);

      for (let i = 1; i <= 4; i++) {
        const res = await login('S-00004', `wrong-${i}`);
        expect(res.status).toBe(401);
        expect(res.body.code).toBe('INVALID_CREDENTIALS');
      }
      const fifth = await login('S-00004', 'wrong-5', 'Kiosk 3');
      expect(fifth.status).toBe(403);
      expect(fifth.body).toEqual({ code: 'ACCOUNT_LOCKED', message: 'Account locked' });

      const user = await userOf('S-00004');
      expect(user).toMatchObject({
        status: 'locked',
        lockReason: 'too_many_failures',
        failedLoginCount: 5,
      });
      expect(user.lockedAt).toBeInstanceOf(Date);
      const locked = await auditFor('S-00004', 'account_locked');
      expect(locked).toHaveLength(1);
      expect(locked[0]).toMatchObject({
        actorUserId: null,
        device: 'Kiosk 3',
        ip: expect.stringMatching(/127\.0\.0\.1|::1/),
      });
      expect(locked[0].details).toEqual({
        reason: 'too_many_failures',
        failedCount: 5,
        revokedSessions: 1,
        revokedDevices: 0,
      });

      const after = await me(oldToken);
      expect(after.status).toBe(401);
      expect(after.body.code).toBe('UNAUTHORIZED');

      verifier.calls = [];
      const right = await login('S-00004');
      expect(right.status).toBe(403);
      expect(right.body.code).toBe('ACCOUNT_LOCKED');
      expect(verifier.calls).toEqual([]);
      expect(await auditFor('S-00004', 'login_blocked')).toHaveLength(1);
      expect(await auditFor('S-00004', 'account_locked')).toHaveLength(1);
    });

    it('login_max_attempts = 3 in app settings → locks at the 3rd failure', async () => {
      await prisma.appSetting.create({ data: { key: 'login_max_attempts', value: { value: 3 } } });
      expect((await login('S-00005', 'x')).status).toBe(401);
      expect((await login('S-00005', 'x')).status).toBe(401);
      const third = await login('S-00005', 'x');
      expect(third.status).toBe(403);
      expect(third.body.code).toBe('ACCOUNT_LOCKED');
      expect((await userOf('S-00005')).status).toBe('locked');
    });

    it('20 parallel wrong logins → Auth0 asked at most 5 times, exactly one account_locked, status locked', async () => {
      const results = await Promise.all(
        Array.from({ length: 20 }, (_v, i) => login('S-00004', `parallel-${i}`)),
      );
      expect(verifier.calls.length).toBeLessThanOrEqual(5);
      expect(results.every((r) => r.status === 401 || r.status === 403)).toBe(true);
      expect(results.filter((r) => r.status === 401).length).toBeLessThanOrEqual(4);
      const user = await userOf('S-00004');
      expect(user).toMatchObject({
        status: 'locked',
        lockReason: 'too_many_failures',
        failedLoginCount: 5,
      });
      expect(await auditFor('S-00004', 'account_locked')).toHaveLength(1);
      expect(await auditFor('S-00004', 'login_failed')).toHaveLength(verifier.calls.length);
    });

    it('admin lock ends sessions; admin unlock clears the streak so one wrong password is only a 401', async () => {
      const users = app.get(UsersService);
      const hq = await prisma.user.findUniqueOrThrow({ where: { employeeCode: 'T-HQ-01' } });
      const admin = { id: hq.id, role: hq.role, facilityId: hq.facilityId, regionId: null };
      const token = await tokenOf('S-00005');
      for (let i = 0; i < 4; i++) await login('S-00005', 'x');

      await users.setLocked(admin, (await userOf('S-00005')).id, true);
      expect(await userOf('S-00005')).toMatchObject({ status: 'locked', lockReason: 'admin' });
      expect((await userOf('S-00005')).lockedAt).toBeInstanceOf(Date);
      expect((await me(token)).status).toBe(401);
      const session = await prisma.userSession.findUniqueOrThrow({
        where: { tokenHash: hashToken(token) },
      });
      expect(session.revokedAt).toBeInstanceOf(Date);

      await users.setLocked(admin, (await userOf('S-00005')).id, false);
      expect(await userOf('S-00005')).toMatchObject({
        status: 'active',
        failedLoginCount: 0,
        lockedAt: null,
        lockReason: null,
      });
      const res = await login('S-00005', 'wrong');
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_CREDENTIALS');
      expect((await userOf('S-00005')).status).toBe('active');
    });

    it('success after 2 failures resets the count', async () => {
      await login('S-00005', 'x');
      await login('S-00005', 'x');
      expect((await userOf('S-00005')).failedLoginCount).toBe(2);
      expect((await login('S-00005')).status).toBe(200);
      expect((await userOf('S-00005')).failedLoginCount).toBe(0);
    });

    it('retired user → 403 ACCOUNT_LOCKED without asking Auth0', async () => {
      await prisma.user.update({ where: { employeeCode: 'S-00006' }, data: { status: 'retired' } });
      const res = await login('S-00006');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ACCOUNT_LOCKED');
      expect(verifier.calls).toEqual([]);
      const rows = await auditFor('S-00006', 'login_blocked');
      expect(rows.map((r) => r.details)).toEqual([{ reason: 'retired' }]);
    });

    it('existing session of a user who then retires → 401', async () => {
      const token = await tokenOf('S-00006');
      await prisma.user.update({ where: { employeeCode: 'S-00006' }, data: { status: 'retired' } });
      const res = await me(token);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('UNAUTHORIZED');
    });

    it('existing session of a user whose lock date becomes today → 401', async () => {
      const token = await tokenOf('S-00006');
      await prisma.user.update({
        where: { employeeCode: 'S-00006' },
        data: { lockDate: new Date(`${tokyoToday()}T00:00:00Z`) },
      });
      expect((await me(token)).status).toBe(401);
    });

    it('lock date today (Tokyo) → 403 ACCOUNT_LOCKED', async () => {
      await prisma.user.update({
        where: { employeeCode: 'S-00006' },
        data: { lockDate: new Date(`${tokyoToday()}T00:00:00Z`) },
      });
      const res = await login('S-00006');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ACCOUNT_LOCKED');
      expect(verifier.calls).toEqual([]);
    });

    it('Auth0 unavailable → 503 SERVICE_UNAVAILABLE, count unchanged, nothing audited', async () => {
      await login('S-00007', 'x');
      verifier.override = new ServiceUnavailableException('Authentication service unavailable');
      const res = await login('S-00007');
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('SERVICE_UNAVAILABLE');
      expect((await userOf('S-00007')).failedLoginCount).toBe(1);
      expect(await auditFor('S-00007')).toHaveLength(1); // only the earlier login_failed
    });

    it('Auth0 too_many_attempts → 403 ACCOUNT_LOCKED, login_blocked, count unchanged', async () => {
      verifier.override = 'too_many_attempts';
      const res = await login('S-00007');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ACCOUNT_LOCKED');
      expect((await userOf('S-00007')).failedLoginCount).toBe(0);
      const rows = await auditFor('S-00007', 'login_blocked');
      expect(rows.map((r) => r.details)).toEqual([{ reason: 'auth0_blocked' }]);
    });

    it('Auth0 mfa_required → 403 MFA_REQUIRED, no session', async () => {
      verifier.override = 'mfa_required';
      const res = await login('S-00007');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('MFA_REQUIRED');
      const user = await userOf('S-00007');
      expect(await prisma.userSession.count({ where: { userId: user.id } })).toBe(0);
    });

    it.each([
      ['missing password', { employeeCode: 'S-00002' }],
      ['extra field', { employeeCode: 'S-00002', password: 'x', role: 'hq_admin' }],
      ['code too long', { employeeCode: 'A'.repeat(65), password: 'x' }],
    ])('%s → 400 VALIDATION, verifier not called', async (_label, body) => {
      const res = await http().post('/auth/login').send(body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION');
      expect(verifier.calls).toEqual([]);
    });
  });

  describe('session tokens', () => {
    it('logout → 204, that token gets 401 afterwards, logout audited', async () => {
      const token = await tokenOf('S-00008');
      const other = await tokenOf('S-00008');
      const res = await http().post('/auth/logout').set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(204);
      expect((await me(token)).status).toBe(401);
      expect((await me(other)).status).toBe(200);
      expect(await auditFor('S-00008', 'logout')).toHaveLength(1);
      const again = await http().post('/auth/logout').set('Authorization', `Bearer ${token}`);
      expect(again.status).toBe(401);
    });

    it('logout without a token → 401', async () => {
      expect((await http().post('/auth/logout')).status).toBe(401);
    });

    it.each([
      ['garbage token', 'Bearer not-a-real-token'],
      ['wrong scheme', 'Basic abc'],
      ['no scheme', 'abc'],
    ])('%s → 401', async (_label, header) => {
      const res = await http().get('/me/permissions').set('Authorization', header);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('UNAUTHORIZED');
    });

    it('expired session → 401', async () => {
      const token = await tokenOf('S-00008');
      await prisma.userSession.update({
        where: { tokenHash: hashToken(token) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect((await me(token)).status).toBe(401);
    });

    it('revoked session → 401; scheme is case-insensitive', async () => {
      const token = await tokenOf('S-00008');
      const ok = await http().get('/me/permissions').set('Authorization', `bearer ${token}`);
      expect(ok.status).toBe(200);
      await prisma.userSession.update({
        where: { tokenHash: hashToken(token) },
        data: { revokedAt: new Date() },
      });
      expect((await me(token)).status).toBe(401);
    });

    it('a user locked by an admin loses access on the next request', async () => {
      const token = await tokenOf('S-00008');
      await prisma.user.update({ where: { employeeCode: 'S-00008' }, data: { status: 'locked' } });
      expect((await me(token)).status).toBe(401);
    });
  });

  describe('POST /users/:id/force-logout', () => {
    const forceLogout = (token: string | null, id: string) => {
      const r = http().post(`/users/${id}/force-logout`);
      return token ? r.set('Authorization', `Bearer ${token}`) : r;
    };

    it('hq admin → 204; both sessions of the target get 401; force_logout audited', async () => {
      const hq = await tokenOf('T-HQ-01');
      const phone = await tokenOf('S-00002');
      const tablet = await tokenOf('S-00002');
      const target = await userOf('S-00002');

      const res = await forceLogout(hq, target.id);
      expect(res.status).toBe(204);
      expect((await me(phone)).status).toBe(401);
      expect((await me(tablet)).status).toBe(401);
      expect((await me(hq)).status).toBe(200);

      const rows = await auditFor('S-00002', 'force_logout');
      const actor = await userOf('T-HQ-01');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ actorUserId: actor.id, facilityId: target.facilityId });
      expect(rows[0].details).toEqual({ revokedSessions: 2 });

      // The target can log in again afterwards.
      expect((await login('S-00002')).status).toBe(200);
    });

    it('area admin on a user of another region → 404, sessions kept', async () => {
      const area = await tokenOf('T-AREA-01');
      const victim = await tokenOf(otherRegionUser);
      const target = await userOf(otherRegionUser);
      const res = await forceLogout(area, target.id);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect((await me(victim)).status).toBe(200);
      expect(await auditFor(otherRegionUser, 'force_logout')).toHaveLength(0);
    });

    it('area admin on a peer area admin of the same region → 404 (role rank)', async () => {
      const area = await tokenOf('T-AREA-01');
      const peerCode = extra.areaAdmin;
      const victim = await tokenOf(peerCode);
      const res = await forceLogout(area, (await userOf(peerCode)).id);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect((await me(victim)).status).toBe(200);
    });

    it('facility manager on another facility manager of the same facility → 404 (role rank)', async () => {
      const fac = await tokenOf('T-FAC-01');
      const victim = await tokenOf(extra.facilityManager);
      const res = await forceLogout(fac, (await userOf(extra.facilityManager)).id);
      expect(res.status).toBe(404);
      expect((await me(victim)).status).toBe(200);
    });

    it('facility manager on a staff member of their facility → 204', async () => {
      const fac = await tokenOf('T-FAC-01');
      const victim = await tokenOf('T-STAFF-01');
      const res = await forceLogout(fac, (await userOf('T-STAFF-01')).id);
      expect(res.status).toBe(204);
      expect((await me(victim)).status).toBe(401);
    });

    it('area admin on a user of their own region → 204', async () => {
      const area = await tokenOf('T-AREA-01');
      const victim = await tokenOf('T-STAFF-01');
      const res = await forceLogout(area, (await userOf('T-STAFF-01')).id);
      expect(res.status).toBe(204);
      expect((await me(victim)).status).toBe(401);
    });

    it('staff → 403 FORBIDDEN, sessions kept', async () => {
      const staff = await tokenOf('T-STAFF-01');
      const victim = await tokenOf('S-00003');
      const res = await forceLogout(staff, (await userOf('S-00003')).id);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect((await me(victim)).status).toBe(200);
    });

    it.each([
      ['not a uuid', 'abc'],
      ['unknown uuid', '00000000-0000-4000-8000-000000000000'],
    ])('%s → 404', async (_label, id) => {
      const hq = await tokenOf('T-HQ-01');
      const res = await forceLogout(hq, id);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('without a token → 401', async () => {
      const target = await userOf('S-00003');
      expect((await forceLogout(null, target.id)).status).toBe(401);
    });
  });
  describe('two-step verification by email (#22229)', () => {
    const resend = (challengeId: string) => http().post('/auth/mfa/resend').send({ challengeId });
    const setSetting = (key: string, enabled: boolean) =>
      prisma.appSetting.create({ data: { key, value: { enabled } } });
    const challengeRow = (challengeId: string) =>
      prisma.loginChallenge.findUniqueOrThrow({ where: { tokenHash: hashToken(challengeId) } });
    const wrongOf = (code: string) => (code === '000000' ? '000001' : '000000');
    /** Logs in and expects a code to be asked. */
    const startMfa = async (code: string, extraBody: Record<string, unknown> = {}) => {
      const res = await http()
        .post('/auth/login')
        .send({ employeeCode: code, password: passwordOf(code), ...extraBody });
      expect(res.status).toBe(200);
      expect(res.body.mfaRequired).toBe(true);
      return res.body.challengeId as string;
    };

    it.each(['T-HQ-01', 'T-AREA-01', 'T-FAC-01'])(
      '%s: right password → mfaRequired without token, code mailed to their address; the code → working token',
      async (code) => {
        const user = await userOf(code);
        const res = await login(code, passwordOf(code), 'Office PC');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
          mfaRequired: true,
          challengeId: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
          maskedEmail: `${user.email![0]}*****@example.com`,
          expiresAt: expect.any(String),
          resendAvailableAt: expect.any(String),
        });
        expect(res.body).not.toHaveProperty('token');
        const minutes = (Date.parse(res.body.expiresAt) - Date.now()) / 60_000;
        expect(minutes).toBeGreaterThan(9.9);
        expect(minutes).toBeLessThanOrEqual(10);
        expect(await prisma.userSession.count({ where: { userId: user.id } })).toBe(0);
        expect(mail.sent.map((m) => m.to)).toEqual([user.email]);
        expect(mail.sent[0].subject).toContain('確認コード');

        const verified = await enterCode(code, res.body.challengeId, { device: 'Office PC' });
        expect(verified.status).toBe(200);
        expect(verified.body).toMatchObject({ user: { id: user.id, employeeCode: code } });
        expect(verified.body).not.toHaveProperty('trustedDeviceToken');
        expect((await me(verified.body.token)).status).toBe(200);
        expect((await userOf(code)).lastLoginAt).toBeInstanceOf(Date);
        const succeeded = await auditFor(code, 'login_succeeded');
        expect(succeeded.map((r) => r.details)).toEqual([{ mfa: true }]);
      },
    );

    it('the challenge row keeps neither the code nor the challengeId in clear', async () => {
      const challengeId = await startMfa('T-HQ-01');
      const row = await challengeRow(challengeId);
      const code = mail.codeFor('t-hq-01@example.com');
      expect(code).toMatch(/^[0-9]{6}$/);
      const stored = JSON.stringify(row);
      expect(stored).not.toContain(challengeId);
      expect(row.codeHash).not.toContain(code);
      expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('staff without the personal setting → token at once, no email', async () => {
      const res = await login('S-00002');
      expect(res.status).toBe(200);
      expect(res.body.token).toEqual(expect.any(String));
      expect(mail.sent).toEqual([]);
    });

    it('staff with two_factor_enabled → code asked', async () => {
      await prisma.user.update({
        where: { employeeCode: 'S-00002' },
        data: { twoFactorEnabled: true },
      });
      const challengeId = await startMfa('S-00002');
      expect((await enterCode('S-00002', challengeId)).status).toBe(200);
    });

    it('staff switch on → staff need the code', async () => {
      await setSetting('two_factor_staff_required', true);
      const challengeId = await startMfa('S-00004');
      expect((await enterCode('S-00004', challengeId)).status).toBe(200);
    });

    it('admin switch off → admins log in without a code', async () => {
      await setSetting('two_factor_admin_required', false);
      const res = await login('T-HQ-01');
      expect(res.status).toBe(200);
      expect(res.body.token).toEqual(expect.any(String));
      expect(mail.sent).toEqual([]);
    });

    it('staff without email while codes are required → 403 MFA_UNAVAILABLE, login_blocked no_email', async () => {
      await setSetting('two_factor_staff_required', true);
      const user = await userOf('S-00003');
      expect(user.email).toBeNull();
      const res = await login('S-00003');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('MFA_UNAVAILABLE');
      expect(await prisma.userSession.count({ where: { userId: user.id } })).toBe(0);
      expect((await auditFor('S-00003', 'login_blocked')).map((r) => r.details)).toEqual([
        { reason: 'no_email' },
      ]);
    });

    it('wrong code → 401 MFA_CODE_INVALID; the 5th wrong → MFA_CHALLENGE_EXPIRED; the right code then fails', async () => {
      const challengeId = await startMfa('T-HQ-01');
      const right = mail.codeFor('t-hq-01@example.com');
      for (let i = 1; i <= 4; i++) {
        const res = await verify({ challengeId, code: wrongOf(right), device: 'Pixel 9' });
        expect(res.status).toBe(401);
        expect(res.body.code).toBe('MFA_CODE_INVALID');
      }
      const fifth = await verify({ challengeId, code: wrongOf(right) });
      expect(fifth.status).toBe(401);
      expect(fifth.body.code).toBe('MFA_CHALLENGE_EXPIRED');
      const after = await verify({ challengeId, code: right });
      expect(after.status).toBe(401);
      expect(after.body.code).toBe('MFA_CHALLENGE_EXPIRED');
      const failed = await auditFor('T-HQ-01', 'mfa_failed');
      expect(failed.map((r) => r.details)).toEqual(
        [1, 2, 3, 4, 5].map((attempts) => ({ attempts })),
      );
      for (const row of failed.slice(0, 4)) {
        expect(row).toMatchObject({
          device: 'Pixel 9',
          ip: expect.stringMatching(/127\.0\.0\.1|::1/),
        });
      }
    });

    it('expired code (expires_at moved to the past) → MFA_CHALLENGE_EXPIRED', async () => {
      const challengeId = await startMfa('T-AREA-01');
      await prisma.loginChallenge.update({
        where: { tokenHash: hashToken(challengeId) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const res = await enterCode('T-AREA-01', challengeId);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('MFA_CHALLENGE_EXPIRED');
    });

    it('resend before 60 seconds → 429 MFA_RESEND_TOO_SOON with resendAvailableAt', async () => {
      const challengeId = await startMfa('T-FAC-01');
      const res = await resend(challengeId);
      expect(res.status).toBe(429);
      expect(res.body.code).toBe('MFA_RESEND_TOO_SOON');
      expect(res.body.details).toEqual({ resendAvailableAt: expect.any(String) });
      expect(mail.sent).toHaveLength(1);
    });

    it('resend after 60 seconds → new code, the old one refused, mfa_code_sent (resend) audited', async () => {
      const challengeId = await startMfa('T-FAC-01');
      const old = mail.codeFor('t-fac-01@example.com');
      await prisma.loginChallenge.update({
        where: { tokenHash: hashToken(challengeId) },
        data: { lastSentAt: new Date(Date.now() - 61_000) },
      });
      const res = await resend(challengeId);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ mfaRequired: true, challengeId });
      expect(mail.sent).toHaveLength(2);
      const fresh = mail.codeFor('t-fac-01@example.com');
      if (fresh !== old) {
        const refused = await verify({ challengeId, code: old });
        expect(refused.status).toBe(401);
        expect(refused.body.code).toBe('MFA_CODE_INVALID');
      }
      expect((await verify({ challengeId, code: fresh })).status).toBe(200);
      const sent = await auditFor('T-FAC-01', 'mfa_code_sent');
      expect(sent.map((r) => r.details)).toEqual([
        { resend: false },
        { resend: true, resendCount: 1 },
      ]);
    });

    it('the same code twice → the second is refused', async () => {
      const challengeId = await startMfa('T-HQ-01');
      expect((await enterCode('T-HQ-01', challengeId)).status).toBe(200);
      const again = await enterCode('T-HQ-01', challengeId);
      expect(again.status).toBe(401);
      expect(again.body.code).toBe('MFA_CHALLENGE_EXPIRED');
    });

    it('two parallel right verifies → exactly one session', async () => {
      const challengeId = await startMfa('T-HQ-01');
      const code = mail.codeFor('t-hq-01@example.com');
      const results = await Promise.all([
        verify({ challengeId, code }),
        verify({ challengeId, code }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
      const hq = await userOf('T-HQ-01');
      expect(await prisma.userSession.count({ where: { userId: hq.id } })).toBe(1);
    });

    it('10 parallel wrong codes → at most 5 counted; the challenge is then dead', async () => {
      const challengeId = await startMfa('T-AREA-01');
      const right = mail.codeFor('t-area-01@example.com');
      const results = await Promise.all(
        Array.from({ length: 10 }, () => verify({ challengeId, code: wrongOf(right) })),
      );
      expect(results.every((r) => r.status === 401)).toBe(true);
      expect(results.filter((r) => r.body.code === 'MFA_CODE_INVALID')).toHaveLength(4);
      expect((await challengeRow(challengeId)).attempts).toBe(5);
      expect(await auditFor('T-AREA-01', 'mfa_failed')).toHaveLength(5);
      expect((await verify({ challengeId, code: right })).body.code).toBe('MFA_CHALLENGE_EXPIRED');
    });

    it('remember device → the next login with that token gets a session without a code; audit has ip + device', async () => {
      const challengeId = await startMfa('T-HQ-01', { device: 'Pixel 9' });
      const verified = await enterCode('T-HQ-01', challengeId, {
        rememberDevice: true,
        device: 'Pixel 9',
      });
      expect(verified.status).toBe(200);
      const { trustedDeviceToken, trustedDeviceExpiresAt } = verified.body;
      expect(trustedDeviceToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const days = (Date.parse(trustedDeviceExpiresAt) - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(29.9);
      expect(days).toBeLessThanOrEqual(30);

      mail.sent = [];
      const again = await http()
        .post('/auth/login')
        .send({ employeeCode: 'T-HQ-01', password: passwordOf('T-HQ-01'), trustedDeviceToken });
      expect(again.status).toBe(200);
      expect(again.body.token).toEqual(expect.any(String));
      expect(mail.sent).toEqual([]);

      const hq = await userOf('T-HQ-01');
      const device = await prisma.trustedDevice.findFirstOrThrow({ where: { userId: hq.id } });
      expect(device.tokenHash).toBe(hashToken(trustedDeviceToken));
      expect(device.expiresAt.toISOString()).toBe(trustedDeviceExpiresAt);

      for (const action of ['mfa_code_sent', 'device_remembered']) {
        const rows = await auditFor('T-HQ-01', action);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          device: 'Pixel 9',
          ip: expect.stringMatching(/127\.0\.0\.1|::1/),
        });
      }
      const succeeded = await auditFor('T-HQ-01', 'login_succeeded');
      expect(succeeded.map((r) => r.details)).toEqual([{ mfa: true }, { trustedDevice: true }]);
      expect(JSON.stringify(await auditFor('T-HQ-01'))).not.toContain(trustedDeviceToken);
    });

    /** Remembers a device for `code` and returns its token. */
    const rememberedToken = async (code: string) => {
      const challengeId = await startMfa(code);
      const res = await enterCode(code, challengeId, { rememberDevice: true });
      expect(res.status).toBe(200);
      return res.body.trustedDeviceToken as string;
    };

    it("another user's device token → code asked", async () => {
      const token = await rememberedToken('T-AREA-01');
      await startMfa('T-HQ-01', { trustedDeviceToken: token });
    });

    it('device token past its 30 days → code asked', async () => {
      const token = await rememberedToken('T-HQ-01');
      await prisma.trustedDevice.update({
        where: { tokenHash: hashToken(token) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await startMfa('T-HQ-01', { trustedDeviceToken: token });
    });

    it('device token after the account was locked and unlocked → code asked', async () => {
      const users = app.get(UsersService);
      const hq = await userOf('T-HQ-01');
      const actor = { id: hq.id, role: hq.role, facilityId: hq.facilityId, regionId: null };
      const token = await rememberedToken('T-AREA-01');
      const area = await userOf('T-AREA-01');
      await users.setLocked(actor, area.id, true);
      await users.setLocked(actor, area.id, false);
      const device = await prisma.trustedDevice.findUniqueOrThrow({
        where: { tokenHash: hashToken(token) },
      });
      expect(device.revokedAt).toBeInstanceOf(Date);
      await startMfa('T-AREA-01', { trustedDeviceToken: token });
    });

    it('device token after an automatic lock (wrong passwords) and unlock → code asked', async () => {
      const token = await rememberedToken('T-FAC-01');
      for (let i = 0; i < 5; i++) await login('T-FAC-01', `wrong-${i}`);
      expect((await userOf('T-FAC-01')).status).toBe('locked');
      await prisma.user.update({
        where: { employeeCode: 'T-FAC-01' },
        data: { status: 'active', failedLoginCount: 0, lockedAt: null, lockReason: null },
      });
      await startMfa('T-FAC-01', { trustedDeviceToken: token });
    });

    it('force logout keeps remembered devices (the password is still needed)', async () => {
      const token = await rememberedToken('T-FAC-01');
      const hqToken = await tokenOf('T-HQ-01');
      const fac = await userOf('T-FAC-01');
      const forced = await http()
        .post(`/users/${fac.id}/force-logout`)
        .set('Authorization', `Bearer ${hqToken}`);
      expect(forced.status).toBe(204);
      const again = await http()
        .post('/auth/login')
        .send({
          employeeCode: 'T-FAC-01',
          password: passwordOf('T-FAC-01'),
          trustedDeviceToken: token,
        });
      expect(again.status).toBe(200);
      expect(again.body.token).toEqual(expect.any(String));
    });

    it('without remembering → the next login asks for the code again', async () => {
      const challengeId = await startMfa('T-HQ-01');
      expect((await enterCode('T-HQ-01', challengeId)).status).toBe(200);
      await startMfa('T-HQ-01');
    });

    it('locked while waiting for the code → 403 ACCOUNT_LOCKED, no session', async () => {
      const challengeId = await startMfa('T-HQ-01');
      await prisma.user.update({ where: { employeeCode: 'T-HQ-01' }, data: { status: 'locked' } });
      const res = await enterCode('T-HQ-01', challengeId);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ACCOUNT_LOCKED');
      const hq = await userOf('T-HQ-01');
      expect(await prisma.userSession.count({ where: { userId: hq.id } })).toBe(0);
    });

    it('mail server down → 503 SERVICE_UNAVAILABLE, no challenge kept', async () => {
      mail.failWith = new ServiceUnavailableException('Mail service unavailable');
      const res = await login('T-HQ-01');
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('SERVICE_UNAVAILABLE');
      const hq = await userOf('T-HQ-01');
      expect(await prisma.loginChallenge.count({ where: { userId: hq.id } })).toBe(0);
      expect(await auditFor('T-HQ-01', 'mfa_code_sent')).toHaveLength(0);
    });

    it.each([
      ['5-digit code', { challengeId: 'x', code: '12345' }],
      ['unknown field', { challengeId: 'x', code: '123456', userId: 'u' }],
    ])('verify with %s → 400 VALIDATION', async (_label, body) => {
      const res = await verify(body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION');
    });

    it('unknown challenge → 401 MFA_CHALLENGE_EXPIRED on verify and on resend', async () => {
      const v = await verify({ challengeId: 'no-such-challenge', code: '123456' });
      expect(v.status).toBe(401);
      expect(v.body.code).toBe('MFA_CHALLENGE_EXPIRED');
      const r = await resend('no-such-challenge');
      expect(r.status).toBe(401);
      expect(r.body.code).toBe('MFA_CHALLENGE_EXPIRED');
    });
  });
});
