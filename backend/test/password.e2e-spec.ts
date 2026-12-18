import { INestApplication, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { seed } from '../prisma/seed';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import {
  PASSWORD_MANAGER,
  PasswordTooWeakError,
  type PasswordManager,
  type SetPasswordInput,
} from '../src/auth/password-manager';
import {
  PASSWORD_VERIFIER,
  type PasswordCheckInput,
  type PasswordCheckResult,
  type PasswordVerifier,
} from '../src/auth/password-verifier';
import { hashToken } from '../src/auth/sessions.service';
import { APP_CONFIG, AppConfig } from '../src/common/config/app-config';
import { MAIL_SENDER, type MailMessage, type MailSender } from '../src/mail/mail-sender';
import { deleteAuditLogsForTest } from './audit-maintenance';

/** Initial password of each employee code, known to this test file only. */
const initialPasswordOf = (code: string) => `Initial-${code.toUpperCase()}-pw1`;
const NEW_PASSWORD = 'Brand-New-Pass-42';
/** A password that passes our policy but that the fake Auth0 refuses (like its dictionary). */
const AUTH0_REFUSED = 'Passw0rd-Common!';
const UA = 'E2E-Agent/1.0';

/** In-memory Auth0 users: the verifier and the manager share it. */
class PasswordStore {
  private readonly passwords = new Map<string, string>();
  get(code: string): string {
    return this.passwords.get(code.toLowerCase()) ?? initialPasswordOf(code);
  }
  set(code: string, password: string): void {
    this.passwords.set(code.toLowerCase(), password);
  }
  clear(): void {
    this.passwords.clear();
  }
}

class FakePasswordVerifier implements PasswordVerifier {
  calls: PasswordCheckInput[] = [];
  constructor(private readonly store: PasswordStore) {}
  async verify(input: PasswordCheckInput): Promise<PasswordCheckResult> {
    this.calls.push(input);
    return input.password === this.store.get(input.username) ? 'ok' : 'invalid';
  }
}

class FakePasswordManager implements PasswordManager {
  calls: SetPasswordInput[] = [];
  failWith: Error | null = null;
  constructor(private readonly store: PasswordStore) {}
  async setPassword(input: SetPasswordInput): Promise<void> {
    this.calls.push(input);
    if (this.failWith) throw this.failWith;
    if (input.password === AUTH0_REFUSED) throw new PasswordTooWeakError();
    this.store.set(input.employeeCode, input.password);
  }
}

class FakeMailSender implements MailSender {
  sent: MailMessage[] = [];
  failWith: Error | null = null;
  async send(message: MailMessage): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.sent.push(message);
  }
  /** Two-step code in the latest email to `to` ('' when none). */
  codeFor(to: string): string {
    const mail = this.sent.filter((m) => m.to === to).at(-1);
    return /確認コード: ([0-9]{6})/.exec(mail?.text ?? '')?.[1] ?? '';
  }
  /** Reset token in the latest email to `to` ('' when none). */
  resetTokenFor(to: string): string {
    const mail = this.sent.filter((m) => m.to === to).at(-1);
    return /\/reset-password\?token=([A-Za-z0-9_-]+)/.exec(mail?.text ?? '')?.[1] ?? '';
  }
}

const SETTING_KEYS_USED = ['login_max_attempts', 'two_factor_admin_required'];
/**
 * Seed users of this file (other e2e files use other codes):
 * S-00012 / S-00014 staff with email (care facilities of region R-01, not F-TEST-01),
 * S-00011 staff without email, S-00231 / S-00461 staff of F-TEST-01 (T-FAC-01's facility).
 */
const TARGETS = ['S-00011', 'S-00012', 'S-00014', 'S-00231', 'S-00461'];
const ACTORS = ['T-HQ-01', 'T-AREA-01', 'T-FAC-01', 'T-STAFF-01'];
/** A second facility manager of F-TEST-01 (same role as T-FAC-01). */
const PEER_FM = 'E2E-PW-FM-2';

describe('Password reset, change and temporary passwords over HTTP (real test database)', () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  const store = new PasswordStore();
  const verifier = new FakePasswordVerifier(store);
  const manager = new FakePasswordManager(store);
  const mail = new FakeMailSender();
  let app: INestApplication;
  let appWebUrl: string;
  let otherRegionStaff: string;

  const http = () => request(app.getHttpServer());
  const post = (path: string, token?: string) => {
    const r = http().post(path).set('User-Agent', UA);
    return token ? r.set('Authorization', `Bearer ${token}`) : r;
  };
  const login = (employeeCode: string, password = store.get(employeeCode)) =>
    post('/auth/login').send({ employeeCode, password });
  const me = (token: string) =>
    http().get('/me/permissions').set('Authorization', `Bearer ${token}`);
  const userOf = (code: string) => prisma.user.findUniqueOrThrow({ where: { employeeCode: code } });
  const emailOf = async (code: string) => (await userOf(code)).email ?? '';
  /** A working session token (enters the emailed code when one is asked). */
  const tokenOf = async (code: string) => {
    const res = await login(code);
    expect(res.status).toBe(200);
    if (!res.body.mfaRequired) return res.body.token as string;
    const verified = await post('/auth/mfa/verify').send({
      challengeId: res.body.challengeId,
      code: mail.codeFor(await emailOf(code)),
    });
    expect(verified.status).toBe(200);
    return verified.body.token as string;
  };
  const requestReset = (employeeCode: string, device?: string) =>
    post('/auth/password-reset/request').send({ employeeCode, ...(device ? { device } : {}) });
  const confirm = (token: string, newPassword = NEW_PASSWORD, device?: string) =>
    post('/auth/password-reset/confirm').send({
      token,
      newPassword,
      ...(device ? { device } : {}),
    });
  /** Requests a reset for `code` and returns the token of the emailed link. */
  const resetTokenOf = async (code: string) => {
    expect((await requestReset(code)).status).toBe(202);
    const token = mail.resetTokenFor(await emailOf(code));
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    return token;
  };
  /** Stores a valid reset link for `code` directly (works for users without email too). */
  const plantResetLink = async (code: string) => {
    const token = `planted-${code}-${Date.now()}`;
    const now = Date.now();
    await prisma.passwordResetToken.create({
      data: {
        userId: (await userOf(code)).id,
        tokenHash: hashToken(token),
        expiresAt: new Date(now + 30 * 60_000),
      },
    });
    return token;
  };
  const issueTemp = (token: string, userId: string) =>
    post(`/users/${userId}/temporary-password`, token);
  const change = (token: string, body: Record<string, unknown>) =>
    post('/auth/password/change', token).send(body);
  const auditFor = async (code: string, action: string) =>
    prisma.auditLog.findMany({
      where: { targetUserId: (await userOf(code)).id, action },
      orderBy: { occurredAt: 'asc' },
    });

  beforeAll(async () => {
    await seed(prisma);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PASSWORD_VERIFIER)
      .useValue(verifier)
      .overrideProvider(PASSWORD_MANAGER)
      .useValue(manager)
      .overrideProvider(MAIL_SENDER)
      .useValue(mail)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    const config = app.get<AppConfig>(APP_CONFIG);
    appWebUrl = config.appWebUrl;
    configureApp(app, config);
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
    otherRegionStaff = other.employeeCode;
    const testFacility = await prisma.facility.findUniqueOrThrow({ where: { code: 'F-TEST-01' } });
    await prisma.user.deleteMany({ where: { employeeCode: PEER_FM } });
    await prisma.user.create({
      data: {
        employeeCode: PEER_FM,
        name: 'E2E password facility manager 2',
        email: 'e2e-pw-fm-2@example.com',
        role: 'facility_manager',
        facilityId: testFacility.id,
      },
    });
  }, 60_000);

  beforeEach(async () => {
    const codes = [...TARGETS, ...ACTORS, PEER_FM, otherRegionStaff];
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
        passwordChangeRequired: false,
        tempPasswordExpiresAt: null,
      },
    });
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.loginChallenge.deleteMany({ where: { userId: { in: ids } } });
    await prisma.trustedDevice.deleteMany({ where: { userId: { in: ids } } });
    await prisma.passwordResetToken.deleteMany({ where: { userId: { in: ids } } });
    await deleteAuditLogsForTest(prisma, {
      OR: [{ targetUserId: { in: ids } }, { actorUserId: { in: ids } }],
    });
    await prisma.appSetting.deleteMany({ where: { key: { in: SETTING_KEYS_USED } } });
    store.clear();
    verifier.calls = [];
    manager.calls = [];
    manager.failWith = null;
    mail.sent = [];
    mail.failWith = null;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { employeeCode: PEER_FM } });
    await prisma.appSetting.deleteMany({ where: { key: { in: SETTING_KEYS_USED } } });
    await app.close();
    await prisma.$disconnect();
  });

  describe('forgotten password (emailed link)', () => {
    it('link mailed to the address; confirm → new password works, old one not, every old session 401', async () => {
      const phone = await tokenOf('S-00012');
      const tablet = await tokenOf('S-00012');
      const res = await requestReset('S-00012', 'Pixel 9');
      expect(res.status).toBe(202);
      expect(res.body).toEqual({ accepted: true });

      expect(mail.sent.map((m) => m.to)).toEqual(['s-00012@example.com']);
      expect(mail.sent[0].subject).toContain('パスワード再設定');
      expect(mail.sent[0].text).toContain(`${appWebUrl}/reset-password?token=`);
      expect(mail.sent[0].text).toContain('60分');
      const token = mail.resetTokenFor('s-00012@example.com');
      const row = await prisma.passwordResetToken.findFirstOrThrow({
        where: { userId: (await userOf('S-00012')).id },
      });
      expect(row.tokenHash).toBe(hashToken(token));
      expect(JSON.stringify(row)).not.toContain(token);
      const minutes = (row.expiresAt.getTime() - row.createdAt.getTime()) / 60_000;
      expect(minutes).toBe(60);

      const done = await confirm(token, NEW_PASSWORD, 'Pixel 9');
      expect(done.status).toBe(204);
      expect(manager.calls).toEqual([{ employeeCode: 'S-00012', password: NEW_PASSWORD }]);
      expect((await me(phone)).status).toBe(401);
      expect((await me(tablet)).status).toBe(401);
      expect((await login('S-00012', initialPasswordOf('S-00012'))).status).toBe(401);
      const fresh = await login('S-00012', NEW_PASSWORD);
      expect(fresh.status).toBe(200);
      expect(fresh.body.passwordChangeRequired).toBe(false);

      const completed = await auditFor('S-00012', 'password_reset_completed');
      expect(completed).toHaveLength(1);
      expect(completed[0].details).toEqual({ revokedSessions: 2 });
    });

    it('the same link twice → 400 RESET_TOKEN_INVALID', async () => {
      const token = await resetTokenOf('S-00012');
      expect((await confirm(token)).status).toBe(204);
      const again = await confirm(token, 'Another-Pass-77');
      expect(again.status).toBe(400);
      expect(again.body.code).toBe('RESET_TOKEN_INVALID');
    });

    it('expired link (expires_at moved to the past) → 400 RESET_TOKEN_INVALID, password unchanged', async () => {
      const token = await resetTokenOf('S-00012');
      await prisma.passwordResetToken.update({
        where: { tokenHash: hashToken(token) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const res = await confirm(token);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('RESET_TOKEN_INVALID');
      expect(manager.calls).toEqual([]);
    });

    it('unknown token → 400 RESET_TOKEN_INVALID', async () => {
      const res = await confirm('x'.repeat(43));
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('RESET_TOKEN_INVALID');
    });

    it('a new link makes the older one invalid', async () => {
      const first = await resetTokenOf('S-00012');
      await prisma.passwordResetToken.update({
        where: { tokenHash: hashToken(first) },
        data: { createdAt: new Date(Date.now() - 61_000) },
      });
      const second = await resetTokenOf('S-00012');
      expect(second).not.toBe(first);
      expect(mail.sent).toHaveLength(2);
      expect((await confirm(first)).body.code).toBe('RESET_TOKEN_INVALID');
      expect((await confirm(second)).status).toBe(204);
    });

    it('two requests within 60 seconds → one email only (too_soon audited)', async () => {
      expect((await requestReset('S-00012')).status).toBe(202);
      const second = await requestReset('S-00012');
      expect(second.status).toBe(202);
      expect(second.body).toEqual({ accepted: true });
      expect(mail.sent).toHaveLength(1);
      const rows = await auditFor('S-00012', 'password_reset_requested');
      expect(rows.map((r) => (r.details as { reason?: string }).reason ?? 'sent')).toEqual([
        'sent',
        'too_soon',
      ]);
    });

    it('5 parallel requests → one email', async () => {
      const results = await Promise.all(Array.from({ length: 5 }, () => requestReset('S-00014')));
      expect(results.every((r) => r.status === 202)).toBe(true);
      expect(mail.sent).toHaveLength(1);
    });

    it('unknown code, no email and locked account → the same 202 body and no email', async () => {
      await prisma.user.update({ where: { employeeCode: 'S-00014' }, data: { status: 'locked' } });
      const unknownCode = `NO-SUCH-${Date.now()}`;
      const ok = await requestReset('S-00012');
      mail.sent = [];
      const answers = await Promise.all([
        requestReset(unknownCode),
        requestReset('S-00011'),
        requestReset('S-00014'),
      ]);
      for (const res of answers) {
        expect(res.status).toBe(202);
        expect(res.body).toEqual(ok.body);
      }
      expect(mail.sent).toEqual([]);

      const unknown = await prisma.auditLog.findMany({
        where: {
          action: 'password_reset_requested',
          details: { path: ['employeeCode'], equals: unknownCode },
        },
      });
      expect(unknown).toHaveLength(1);
      expect(unknown[0].actorUserId).toBeNull();
      expect((await auditFor('S-00011', 'password_reset_requested'))[0].details).toEqual({
        sent: false,
        reason: 'no_email',
      });
      expect((await auditFor('S-00014', 'password_reset_requested'))[0].details).toEqual({
        sent: false,
        reason: 'inactive',
      });
    });

    it('account locked after the link was sent → 400 RESET_TOKEN_INVALID; a reset never unlocks', async () => {
      const token = await resetTokenOf('S-00012');
      await prisma.user.update({ where: { employeeCode: 'S-00012' }, data: { status: 'locked' } });
      const res = await confirm(token);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('RESET_TOKEN_INVALID');
      expect((await userOf('S-00012')).status).toBe('locked');
      expect(manager.calls).toEqual([]);
    });

    it('weak password (policy) → 400 PASSWORD_TOO_WEAK and the link still works', async () => {
      const token = await resetTokenOf('S-00012');
      const weak = await confirm(token, 'abcdefgh');
      expect(weak.status).toBe(400);
      expect(weak.body.code).toBe('PASSWORD_TOO_WEAK');
      expect((await confirm(token)).status).toBe(204);
    });

    it('password refused by Auth0 → 400 PASSWORD_TOO_WEAK and the link still works', async () => {
      const token = await resetTokenOf('S-00012');
      const refused = await confirm(token, AUTH0_REFUSED);
      expect(refused.status).toBe(400);
      expect(refused.body.code).toBe('PASSWORD_TOO_WEAK');
      const row = await prisma.passwordResetToken.findUniqueOrThrow({
        where: { tokenHash: hashToken(token) },
      });
      expect(row.consumedAt).toBeNull();
      expect((await confirm(token)).status).toBe(204);
    });

    it('Auth0 down → 503 and the link still works afterwards', async () => {
      const token = await resetTokenOf('S-00012');
      manager.failWith = new ServiceUnavailableException('Authentication service unavailable');
      const down = await confirm(token);
      expect(down.status).toBe(503);
      expect(down.body.code).toBe('SERVICE_UNAVAILABLE');
      manager.failWith = null;
      expect((await confirm(token)).status).toBe(204);
    });

    it('two parallel confirms → exactly one succeeds', async () => {
      const token = await resetTokenOf('S-00012');
      const results = await Promise.all([confirm(token), confirm(token, 'Other-Pass-2024')]);
      expect(results.map((r) => r.status).sort()).toEqual([204, 400]);
      expect(manager.calls).toHaveLength(1);
    });

    it('mail server down → still 202, the link is dropped, mail_failed audited', async () => {
      mail.failWith = new ServiceUnavailableException('Mail service unavailable');
      const res = await requestReset('S-00012');
      expect(res.status).toBe(202);
      expect(res.body).toEqual({ accepted: true });
      const user = await userOf('S-00012');
      expect(await prisma.passwordResetToken.count({ where: { userId: user.id } })).toBe(0);
      expect((await auditFor('S-00012', 'password_reset_requested'))[0].details).toEqual({
        sent: false,
        reason: 'mail_failed',
      });
      // No cooldown is left behind: the next request sends at once.
      mail.failWith = null;
      expect((await requestReset('S-00012')).status).toBe(202);
      expect(mail.sent).toHaveLength(1);
    });

    it.each([
      ['missing code', {}],
      ['unknown field', { employeeCode: 'S-00012', email: 'x@example.com' }],
    ])('request with %s → 400 VALIDATION', async (_label, body) => {
      const res = await post('/auth/password-reset/request').send(body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION');
    });
  });

  describe('POST /users/:id/temporary-password', () => {
    const idOf = async (code: string) => (await userOf(code)).id;

    it('facility manager → own staff: 200, no-store, 12 characters, 7 days; target sessions end', async () => {
      const fac = await tokenOf('T-FAC-01');
      const victim = await tokenOf('S-00231');
      const res = await issueTemp(fac, await idOf('S-00231'));
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        temporaryPassword: expect.stringMatching(/^[A-HJ-NP-Za-km-np-z2-9]{12}$/),
        expiresAt: expect.any(String),
      });
      const days = (Date.parse(res.body.expiresAt) - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(6.99);
      expect(days).toBeLessThanOrEqual(7);
      expect(manager.calls).toEqual([
        { employeeCode: 'S-00231', password: res.body.temporaryPassword },
      ]);
      expect((await me(victim)).status).toBe(401);
      expect(await userOf('S-00231')).toMatchObject({
        passwordChangeRequired: true,
        tempPasswordExpiresAt: new Date(res.body.expiresAt),
        failedLoginCount: 0,
      });

      const rows = await auditFor('S-00231', 'temporary_password_issued');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actorUserId: await idOf('T-FAC-01'),
        facilityId: (await userOf('S-00231')).facilityId,
        device: UA,
        ip: expect.stringMatching(/127\.0\.0\.1|::1/),
      });
      expect(rows[0].details).toEqual({ expiresAt: res.body.expiresAt, revokedSessions: 1 });
      expect(JSON.stringify(rows)).not.toContain(res.body.temporaryPassword);
    });

    it('an earlier reset link stops working once a temporary password is issued', async () => {
      const link = await plantResetLink('S-00231');
      const fac = await tokenOf('T-FAC-01');
      expect((await issueTemp(fac, await idOf('S-00231'))).status).toBe(200);
      const res = await confirm(link, 'Another-Pass-77');
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('RESET_TOKEN_INVALID');
    });

    it('facility manager → staff of another facility → 404', async () => {
      const fac = await tokenOf('T-FAC-01');
      const res = await issueTemp(fac, await idOf('S-00012'));
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect(manager.calls).toEqual([]);
    });

    it.each([
      ['another facility manager of the same facility', PEER_FM],
      ['an area admin (higher role)', 'T-AREA-01'],
    ])('facility manager → %s → 404', async (_label, code) => {
      const fac = await tokenOf('T-FAC-01');
      const res = await issueTemp(fac, await idOf(code));
      expect(res.status).toBe(404);
      expect(manager.calls).toEqual([]);
    });

    it('oneself → 400 SELF_TEMP_PASSWORD', async () => {
      const fac = await tokenOf('T-FAC-01');
      const res = await issueTemp(fac, await idOf('T-FAC-01'));
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ code: 'VALIDATION', message: 'SELF_TEMP_PASSWORD' });
    });

    it('staff → 403 FORBIDDEN', async () => {
      const staff = await tokenOf('T-STAFF-01');
      const res = await issueTemp(staff, await idOf('S-00231'));
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(manager.calls).toEqual([]);
    });

    it('retired employee → 400 RETIRED', async () => {
      await prisma.user.update({ where: { employeeCode: 'S-00461' }, data: { status: 'retired' } });
      const fac = await tokenOf('T-FAC-01');
      const res = await issueTemp(fac, await idOf('S-00461'));
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ code: 'VALIDATION', message: 'RETIRED' });
    });

    it('area admin → staff of their region 200; of another region 404', async () => {
      const area = await tokenOf('T-AREA-01');
      expect((await issueTemp(area, await idOf('S-00012'))).status).toBe(200);
      const res = await issueTemp(area, await idOf(otherRegionStaff));
      expect(res.status).toBe(404);
    });

    it('hq admin → 200', async () => {
      const hq = await tokenOf('T-HQ-01');
      expect((await issueTemp(hq, await idOf('S-00014'))).status).toBe(200);
    });

    it.each([
      ['not a uuid', 'abc'],
      ['unknown uuid', '00000000-0000-4000-8000-000000000000'],
    ])('%s → 404', async (_label, id) => {
      const hq = await tokenOf('T-HQ-01');
      expect((await issueTemp(hq, id)).status).toBe(404);
    });

    it('without a token → 401', async () => {
      expect((await issueTemp('', await idOf('S-00231'))).status).toBe(401);
    });
  });

  describe('login with a temporary password', () => {
    /** Issues a temporary password to S-00231 by T-FAC-01 and returns it. */
    const tempFor = async () => {
      const fac = await tokenOf('T-FAC-01');
      const res = await issueTemp(fac, (await userOf('S-00231')).id);
      expect(res.status).toBe(200);
      return res.body.temporaryPassword as string;
    };

    it('old password stops working; the temporary one logs in with passwordChangeRequired: true', async () => {
      const temp = await tempFor();
      expect((await login('S-00231', initialPasswordOf('S-00231'))).status).toBe(401);
      const res = await login('S-00231', temp);
      expect(res.status).toBe(200);
      expect(res.body.passwordChangeRequired).toBe(true);
    });

    it('other APIs → 403 PASSWORD_CHANGE_REQUIRED; logout works', async () => {
      const temp = await tempFor();
      const token = (await login('S-00231', temp)).body.token as string;
      const other = await me(token);
      expect(other.status).toBe(403);
      expect(other.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
      expect((await post('/auth/logout', token)).status).toBe(204);
      expect((await me(token)).status).toBe(401);
    });

    it('change the password → other APIs work with the same session; next login is normal', async () => {
      const temp = await tempFor();
      const token = (await login('S-00231', temp)).body.token as string;
      const res = await change(token, { currentPassword: temp, newPassword: NEW_PASSWORD });
      expect(res.status).toBe(204);
      expect((await me(token)).status).toBe(200);
      expect(await userOf('S-00231')).toMatchObject({
        passwordChangeRequired: false,
        tempPasswordExpiresAt: null,
      });
      const again = await login('S-00231', NEW_PASSWORD);
      expect(again.status).toBe(200);
      expect(again.body.passwordChangeRequired).toBe(false);
      expect((await login('S-00231', temp)).status).toBe(401);
    });

    it('after 7 days (moved in the database) → 403 TEMP_PASSWORD_EXPIRED, failure count unchanged', async () => {
      const temp = await tempFor();
      await prisma.user.update({
        where: { employeeCode: 'S-00231' },
        data: { tempPasswordExpiresAt: new Date(Date.now() - 1000), failedLoginCount: 2 },
      });
      const res = await login('S-00231', temp);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('TEMP_PASSWORD_EXPIRED');
      expect((await userOf('S-00231')).failedLoginCount).toBe(2);
      const blocked = await auditFor('S-00231', 'login_blocked');
      expect(blocked.map((r) => r.details)).toEqual([{ reason: 'temp_password_expired' }]);
    });

    it('a manager with a temporary password still gets the emailed code first', async () => {
      const hq = await tokenOf('T-HQ-01');
      const res = await issueTemp(hq, (await userOf('T-FAC-01')).id);
      expect(res.status).toBe(200);
      mail.sent = [];
      const first = await login('T-FAC-01', res.body.temporaryPassword);
      expect(first.status).toBe(200);
      expect(first.body.mfaRequired).toBe(true);
      const verified = await post('/auth/mfa/verify').send({
        challengeId: first.body.challengeId,
        code: mail.codeFor('t-fac-01@example.com'),
      });
      expect(verified.status).toBe(200);
      expect(verified.body.passwordChangeRequired).toBe(true);
      expect((await me(verified.body.token)).body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    });
  });

  describe('POST /auth/password/change', () => {
    it('success → 204; other sessions 401, this one keeps working; new password logs in', async () => {
      const current = await tokenOf('S-00014');
      const other = await tokenOf('S-00014');
      const res = await change(current, {
        currentPassword: initialPasswordOf('S-00014'),
        newPassword: NEW_PASSWORD,
        device: 'Pixel 9',
      });
      expect(res.status).toBe(204);
      expect((await me(current)).status).toBe(200);
      expect((await me(other)).status).toBe(401);
      expect((await login('S-00014', NEW_PASSWORD)).status).toBe(200);
      const rows = await auditFor('S-00014', 'password_changed');
      expect(rows.map((r) => r.details)).toEqual([{ revokedSessions: 1 }]);
      expect(rows[0]).toMatchObject({ device: 'Pixel 9' });
    });

    it('an earlier reset link stops working after the password is changed', async () => {
      const link = await plantResetLink('S-00014');
      const token = await tokenOf('S-00014');
      const res = await change(token, {
        currentPassword: initialPasswordOf('S-00014'),
        newPassword: NEW_PASSWORD,
      });
      expect(res.status).toBe(204);
      const reuse = await confirm(link, 'Another-Pass-77');
      expect(reuse.status).toBe(400);
      expect(reuse.body.code).toBe('RESET_TOKEN_INVALID');
      expect((await login('S-00014', NEW_PASSWORD)).status).toBe(200);
    });

    it('wrong current password → 400 CURRENT_PASSWORD_INVALID and counted', async () => {
      const token = await tokenOf('S-00014');
      const res = await change(token, { currentPassword: 'wrong', newPassword: NEW_PASSWORD });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('CURRENT_PASSWORD_INVALID');
      expect((await userOf('S-00014')).failedLoginCount).toBe(1);
      expect(manager.calls).toEqual([]);
    });

    it('the 5th wrong current password locks the account; the session ends', async () => {
      const token = await tokenOf('S-00014');
      for (let i = 1; i <= 4; i++) {
        const res = await change(token, {
          currentPassword: `wrong-${i}`,
          newPassword: NEW_PASSWORD,
        });
        expect(res.body.code).toBe('CURRENT_PASSWORD_INVALID');
      }
      const fifth = await change(token, { currentPassword: 'wrong-5', newPassword: NEW_PASSWORD });
      expect(fifth.status).toBe(403);
      expect(fifth.body.code).toBe('ACCOUNT_LOCKED');
      expect(await userOf('S-00014')).toMatchObject({
        status: 'locked',
        lockReason: 'too_many_failures',
      });
      expect((await me(token)).status).toBe(401);
    });

    it('new password equal to the current one → 400 PASSWORD_SAME_AS_CURRENT', async () => {
      const token = await tokenOf('S-00014');
      const pw = initialPasswordOf('S-00014');
      const res = await change(token, { currentPassword: pw, newPassword: pw });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('PASSWORD_SAME_AS_CURRENT');
      expect(manager.calls).toEqual([]);
    });

    it.each([
      ['breaks the policy', 'abcdefgh'],
      ['refused by Auth0', AUTH0_REFUSED],
    ])(
      'weak new password (%s) → 400 PASSWORD_TOO_WEAK, old password still works',
      async (_l, pw) => {
        const token = await tokenOf('S-00014');
        const res = await change(token, {
          currentPassword: initialPasswordOf('S-00014'),
          newPassword: pw,
        });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('PASSWORD_TOO_WEAK');
        expect((await login('S-00014', initialPasswordOf('S-00014'))).status).toBe(200);
      },
    );

    it('without a token → 401', async () => {
      const res = await post('/auth/password/change').send({
        currentPassword: 'x',
        newPassword: NEW_PASSWORD,
      });
      expect(res.status).toBe(401);
    });
  });

  it('audit: the 4 password actions carry ip + device and never a password or token', async () => {
    const token = await resetTokenOf('S-00012');
    expect((await confirm(token, NEW_PASSWORD, 'Pixel 9')).status).toBe(204);
    const session = await tokenOf('S-00012');
    expect(
      (await change(session, { currentPassword: NEW_PASSWORD, newPassword: 'Second-Pass-99' }))
        .status,
    ).toBe(204);
    const fac = await tokenOf('T-FAC-01');
    const temp = await issueTemp(fac, (await userOf('S-00231')).id);
    expect(temp.status).toBe(200);

    const actions = [
      'password_reset_requested',
      'password_reset_completed',
      'temporary_password_issued',
      'password_changed',
    ];
    const rows = await prisma.auditLog.findMany({ where: { action: { in: actions } } });
    for (const action of actions) {
      const row = rows.find((r) => r.action === action);
      expect(row).toBeDefined();
      expect(row?.ip).toMatch(/127\.0\.0\.1|::1/);
      expect(row?.device).toEqual(expect.any(String));
    }
    const text = JSON.stringify(rows);
    for (const secret of [token, NEW_PASSWORD, 'Second-Pass-99', temp.body.temporaryPassword]) {
      expect(text).not.toContain(secret);
    }
  });
});
