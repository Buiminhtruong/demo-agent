import type { INestApplication } from '@nestjs/common';
import type { TestingModuleBuilder } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import type { Socket } from 'socket.io-client';
import { seed } from '../prisma/seed';
import { PASSWORD_MANAGER, type PasswordManager } from '../src/auth/password-manager';
import {
  PASSWORD_VERIFIER,
  type PasswordCheckInput,
  type PasswordVerifier,
} from '../src/auth/password-verifier';
import { hashToken } from '../src/auth/sessions.service';
import { RedisService } from '../src/common/redis/redis.service';
import { MAIL_SENDER, type MailSender } from '../src/mail/mail-sender';
import { RealtimeService } from '../src/realtime/realtime.service';
import { PermissionsService } from '../src/permissions/permissions.service';
import { UsersService } from '../src/users/users.service';
import { deleteAuditLogsForTest } from './audit-maintenance';
import {
  connect,
  disconnected,
  freeStaffCodes,
  nextEvent,
  type RunningApp,
  sessionTokenOf,
  sleep,
  startApp,
} from './realtime-helpers';
import { clearRealtimeKeys } from './test-redis-url';

const RIGHT_PASSWORD = 'Right-Pass-123';
const NEW_PASSWORD = 'Brand-New-Pass-42';
const ACTOR = 'T-HQ-01';

/** Accepts only RIGHT_PASSWORD (enough for password change and the lock-out path). */
class FakeVerifier implements PasswordVerifier {
  async verify(input: PasswordCheckInput) {
    return input.password === RIGHT_PASSWORD ? ('ok' as const) : ('invalid' as const);
  }
}
const fakeManager: PasswordManager = { setPassword: async () => undefined };
const fakeMail: MailSender = { send: async () => undefined };

const overrides = (b: TestingModuleBuilder) => {
  b.overrideProvider(PASSWORD_VERIFIER).useValue(new FakeVerifier());
  b.overrideProvider(PASSWORD_MANAGER).useValue(fakeManager);
  b.overrideProvider(MAIL_SENDER).useValue(fakeMail);
};

describe('Realtime: revoked sessions are cut off at once (real database + Redis)', () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  let running: RunningApp;
  /** Second app whose sockets re-check their session every 200 ms. */
  let quick: RunningApp;
  let target: string;
  let targetId: string;
  let actorToken: string;
  const sockets: Socket[] = [];

  const open = async (app: RunningApp, token: string) => {
    const socket = await connect(app.url, { token });
    sockets.push(socket);
    return socket;
  };
  /** A session of the target and its connected socket. */
  const device = async (app: RunningApp = running) => {
    const token = await sessionTokenOf(app.app, prisma, target);
    return { token, socket: await open(app, token) };
  };
  const http = (app: INestApplication = running.app) => request(app.getHttpServer());
  const post = (path: string, token?: string) => {
    const r = http().post(path);
    return token ? r.set('Authorization', `Bearer ${token}`) : r;
  };
  /** Waits for `session:revoked` and the disconnect, both within 1 s. */
  const expectCut = (socket: Socket) =>
    Promise.all([nextEvent(socket, 'session:revoked', 1000), disconnected(socket, 1000)]);
  const expectStillConnected = async (socket: Socket) => {
    await sleep(300);
    expect(socket.connected).toBe(true);
  };

  beforeAll(async () => {
    await seed(prisma);
    await clearRealtimeKeys();
    // Skip the accounts the other realtime files use: this file locks and changes passwords.
    [target] = await freeStaffCodes(prisma, 1, 4);
    targetId = (await prisma.user.findUniqueOrThrow({ where: { employeeCode: target } })).id;
    running = await startApp({ override: overrides });
    quick = await startApp({ recheckMs: 200, override: overrides });
  }, 60_000);

  beforeEach(async () => {
    actorToken = await sessionTokenOf(running.app, prisma, ACTOR);
  });

  afterEach(async () => {
    sockets.splice(0).forEach((s) => s.close());
    await prisma.user.update({
      where: { id: targetId },
      data: {
        status: 'active',
        failedLoginCount: 0,
        lockedAt: null,
        lockReason: null,
        passwordChangeRequired: false,
        tempPasswordExpiresAt: null,
      },
    });
    await prisma.userSession.deleteMany({ where: { userId: targetId } });
    await prisma.trustedDevice.deleteMany({ where: { userId: targetId } });
    await prisma.passwordResetToken.deleteMany({ where: { userId: targetId } });
  });

  afterAll(async () => {
    await deleteAuditLogsForTest(prisma, { targetUserId: targetId });
    await running.app.close();
    await quick.app.close();
    await clearRealtimeKeys();
    await prisma.$disconnect();
  });

  it('logout → only that session gets session:revoked (logout) and is disconnected', async () => {
    const phone = await device();
    const pc = await device();
    const cut = expectCut(phone.socket);
    expect((await post('/auth/logout', phone.token)).status).toBe(204);
    const [payload] = await cut;
    expect(payload).toEqual({ reason: 'logout' });
    await expectStillConnected(pc.socket);
  });

  it('force logout → every session of the person is cut within 1 s', async () => {
    const phone = await device();
    const pc = await device();
    const cuts = [expectCut(phone.socket), expectCut(pc.socket)];
    expect((await post(`/users/${targetId}/force-logout`, actorToken)).status).toBe(204);
    const results = await Promise.all(cuts);
    expect(results.map(([p]) => p)).toEqual([
      { reason: 'force_logout' },
      { reason: 'force_logout' },
    ]);
  });

  it('force logout of someone else leaves the connection alone', async () => {
    const phone = await device();
    const other = await prisma.user.findUniqueOrThrow({ where: { employeeCode: 'T-STAFF-01' } });
    expect((await post(`/users/${other.id}/force-logout`, actorToken)).status).toBe(204);
    await expectStillConnected(phone.socket);
  });

  it('admin lock → the locked person is cut (reason locked)', async () => {
    const phone = await device();
    const cut = expectCut(phone.socket);
    const actorId = (await prisma.user.findUniqueOrThrow({ where: { employeeCode: ACTOR } })).id;
    const actor = await running.app.get(PermissionsService).loadAuthUser(actorId);
    await running.app.get(UsersService).setLocked(actor!, targetId, true);
    const [payload] = await cut;
    expect(payload).toEqual({ reason: 'locked' });
  });

  it('too many wrong passwords lock the account → open connections are cut', async () => {
    const phone = await device();
    const cut = expectCut(phone.socket);
    for (let i = 0; i < 5; i++) {
      await post('/auth/login').send({ employeeCode: target, password: 'Wrong-Pass-1' });
    }
    const [payload] = await cut;
    expect(payload).toEqual({ reason: 'locked' });
  });

  it('password change → other devices are cut, the current one stays connected', async () => {
    const current = await device();
    const other = await device();
    const cut = expectCut(other.socket);
    const res = await post('/auth/password/change', current.token).send({
      currentPassword: RIGHT_PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(204);
    const [payload] = await cut;
    expect(payload).toEqual({ reason: 'password_changed' });
    await expectStillConnected(current.socket);
  });

  it('password reset by emailed link → every session is cut', async () => {
    const phone = await device();
    const cut = expectCut(phone.socket);
    const link = `planted-${Date.now()}`;
    await prisma.passwordResetToken.create({
      data: {
        userId: targetId,
        tokenHash: hashToken(link),
        expiresAt: new Date(Date.now() + 30 * 60_000),
      },
    });
    const res = await post('/auth/password-reset/confirm').send({
      token: link,
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(204);
    const [payload] = await cut;
    expect(payload).toEqual({ reason: 'password_reset' });
  });

  it('temporary password issued by an admin → every session is cut', async () => {
    const phone = await device();
    const cut = expectCut(phone.socket);
    expect((await post(`/users/${targetId}/temporary-password`, actorToken)).status).toBe(200);
    const [payload] = await cut;
    expect(payload).toEqual({ reason: 'temporary_password' });
  });

  it('a refused admin action (no permission) cuts nothing', async () => {
    const phone = await device();
    const staffToken = await sessionTokenOf(running.app, prisma, 'T-STAFF-01');
    expect((await post(`/users/${targetId}/force-logout`, staffToken)).status).toBe(403);
    await expectStillConnected(phone.socket);
  });

  describe('Redis publish failing (Redis down)', () => {
    /** Runs `fn` with every adapter publish rejecting; returns the unhandled rejections seen. */
    const withFailingPublish = async (fn: () => Promise<void>) => {
      const unhandled: unknown[] = [];
      const listener = (reason: unknown) => unhandled.push(reason);
      process.on('unhandledRejection', listener);
      const publish = jest
        .spyOn(running.app.get(RedisService).pub, 'publish')
        .mockRejectedValue(new Error('redis down'));
      try {
        await fn();
        await sleep(300);
        expect(publish).toHaveBeenCalled();
      } finally {
        publish.mockRestore();
        process.off('unhandledRejection', listener);
      }
      return unhandled;
    };

    it('force logout still answers 204, cuts the local socket, leaves nothing unhandled', async () => {
      const phone = await device();
      const unhandled = await withFailingPublish(async () => {
        const cut = expectCut(phone.socket);
        expect((await post(`/users/${targetId}/force-logout`, actorToken)).status).toBe(204);
        await cut;
      });
      expect(unhandled).toEqual([]);
    });

    it('password change still answers 204 and leaves nothing unhandled', async () => {
      const current = await device();
      await device();
      const unhandled = await withFailingPublish(async () => {
        const res = await post('/auth/password/change', current.token).send({
          currentPassword: RIGHT_PASSWORD,
          newPassword: NEW_PASSWORD,
        });
        expect(res.status).toBe(204);
      });
      expect(unhandled).toEqual([]);
    });

    it('emitToUser still returns the envelope and leaves nothing unhandled', async () => {
      const phone = await device();
      let envelope: unknown = null;
      const unhandled = await withFailingPublish(async () => {
        const received = nextEvent(phone.socket, 'message:new', 1000);
        envelope = await running.app
          .get(RealtimeService)
          .emitToUser(targetId, 'message:new', { text: 'hi' });
        await received;
      });
      expect(envelope).toMatchObject({ event: 'message:new', data: { text: 'hi' } });
      expect(unhandled).toEqual([]);
    });
  });

  describe('safety net: the socket re-checks its session', () => {
    it('periodic re-check: a session ended behind the server’s back is cut (session_invalid)', async () => {
      const phone = await device(quick);
      const cut = expectCut(phone.socket);
      await prisma.userSession.updateMany({
        where: { tokenHash: hashToken(phone.token) },
        data: { revokedAt: new Date() },
      });
      const [payload] = await cut;
      expect(payload).toEqual({ reason: 'session_invalid' });
    });

    it('periodic re-check: an account locked directly in the database is cut', async () => {
      const phone = await device(quick);
      const cut = expectCut(phone.socket);
      await prisma.user.update({ where: { id: targetId }, data: { status: 'locked' } });
      const [payload] = await cut;
      expect(payload).toEqual({ reason: 'session_invalid' });
    });

    it('a client → server event re-checks first: dead session → cut before the next timer', async () => {
      const phone = await device();
      const cut = expectCut(phone.socket);
      await prisma.userSession.updateMany({
        where: { tokenHash: hashToken(phone.token) },
        data: { revokedAt: new Date() },
      });
      phone.socket.emit('ping:check');
      const [payload] = await cut;
      expect(payload).toEqual({ reason: 'session_invalid' });
    });

    it('a live session stays connected through several re-checks', async () => {
      const phone = await device(quick);
      await sleep(700);
      expect(phone.socket.connected).toBe(true);
    });
  });
});
