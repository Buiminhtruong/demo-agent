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
import { APP_CONFIG, AppConfig } from '../src/common/config/app-config';
import { tokyoToday } from '../src/common/time/tokyo-date';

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

/** Seed users whose state the tests change (reset before each test). */
const TARGETS = ['S-00002', 'S-00003', 'S-00004', 'S-00005', 'S-00006', 'S-00007', 'S-00008'];
const ACTORS = ['T-HQ-01', 'T-AREA-01', 'T-STAFF-01'];

describe('Login, sessions and force logout over HTTP (real test database)', () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  const verifier = new FakePasswordVerifier();
  let app: INestApplication;
  let otherRegionUser: string;

  const http = () => request(app.getHttpServer());
  const login = (employeeCode: string, password = passwordOf(employeeCode), device?: string) =>
    http()
      .post('/auth/login')
      .send({ employeeCode, password, ...(device ? { device } : {}) });
  const me = (token: string) => http().get('/me/permissions').set('Authorization', `Bearer ${token}`);
  const tokenOf = async (code: string) => {
    const res = await login(code);
    expect(res.status).toBe(200);
    return res.body.token as string;
  };
  const userOf = (code: string) => prisma.user.findUniqueOrThrow({ where: { employeeCode: code } });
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
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app, app.get<AppConfig>(APP_CONFIG));
    await app.init();

    const other = await prisma.user.findFirstOrThrow({
      where: { role: 'staff', status: 'active', lockDate: null, facility: { region: { code: 'R-02' } } },
      orderBy: { employeeCode: 'asc' },
    });
    otherRegionUser = other.employeeCode;
  }, 60_000);

  beforeEach(async () => {
    const codes = [...TARGETS, ...ACTORS, otherRegionUser];
    const users = await prisma.user.findMany({ where: { employeeCode: { in: codes } } });
    const ids = users.map((u) => u.id);
    await prisma.user.updateMany({
      where: { id: { in: ids } },
      data: { status: 'active', failedLoginCount: 0, lockedAt: null, lockReason: null, lockDate: null },
    });
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    // DELETE is allowed on audit_logs (only UPDATE is blocked).
    await prisma.auditLog.deleteMany({
      where: { OR: [{ targetUserId: { in: ids } }, { actorUserId: { in: ids } }] },
    });
    await prisma.appSetting.deleteMany({ where: { key: 'login_max_attempts' } });
    verifier.calls = [];
    verifier.override = null;
  });

  afterAll(async () => {
    await prisma.appSetting.deleteMany({ where: { key: 'login_max_attempts' } });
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
      const res = await login('S-00003', 'wrong');
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' });
      expect((await userOf('S-00003')).failedLoginCount).toBe(1);
      const rows = await auditFor('S-00003', 'login_failed');
      expect(rows).toHaveLength(1);
      expect(rows[0].ip).toEqual(expect.any(String));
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
      const fifth = await login('S-00004', 'wrong-5');
      expect(fifth.status).toBe(403);
      expect(fifth.body).toEqual({ code: 'ACCOUNT_LOCKED', message: 'Account locked' });

      const user = await userOf('S-00004');
      expect(user).toMatchObject({ status: 'locked', lockReason: 'too_many_failures', failedLoginCount: 5 });
      expect(user.lockedAt).toBeInstanceOf(Date);
      const locked = await auditFor('S-00004', 'account_locked');
      expect(locked).toHaveLength(1);
      expect(locked[0]).toMatchObject({ actorUserId: null });
      expect(locked[0].details).toEqual({
        reason: 'too_many_failures',
        failedCount: 5,
        revokedSessions: 1,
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
});
