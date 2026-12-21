import { PrismaClient } from '@prisma/client';
import type { Socket } from 'socket.io-client';
import { seed } from '../prisma/seed';
import { SessionsService } from '../src/auth/sessions.service';
import { RealtimeService } from '../src/realtime/realtime.service';
import {
  connect,
  type ConnectError,
  freeStaffCodes,
  type RunningApp,
  sessionTokenOf,
  startApp,
} from './realtime-helpers';
import { clearRealtimeKeys } from './test-redis-url';

describe('Realtime connection: handshake and rooms (real database + Redis)', () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  let running: RunningApp;
  let alice: string;
  let bob: string;
  const sockets: Socket[] = [];

  const open = async (auth: Record<string, unknown> | undefined) => {
    const socket = await connect(running.url, auth);
    sockets.push(socket);
    return socket;
  };
  const refusal = (auth: Record<string, unknown> | undefined) =>
    open(auth).then(
      () => {
        throw new Error('connected but should have been refused');
      },
      (err: ConnectError) => err,
    );
  const userId = async (code: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { employeeCode: code } })).id;

  beforeAll(async () => {
    await seed(prisma);
    await clearRealtimeKeys();
    [alice, bob] = await freeStaffCodes(prisma, 2);
    running = await startApp();
  });

  afterEach(async () => {
    sockets.splice(0).forEach((s) => s.close());
    await prisma.user.updateMany({
      where: { employeeCode: { in: [alice, bob] } },
      data: { status: 'active', passwordChangeRequired: false, lockedAt: null, lockReason: null },
    });
  });

  afterAll(async () => {
    await running.app.close();
    await clearRealtimeKeys();
    await prisma.$disconnect();
  });

  it('a live session connects and joins its user room and session room', async () => {
    const token = await sessionTokenOf(running.app, prisma, alice);
    const socket = await open({ token });
    expect(socket.connected).toBe(true);

    const io = running.app.get(RealtimeService).io!;
    const inUserRoom = await io.in(`user:${await userId(alice)}`).fetchSockets();
    expect(inUserRoom.map((s) => s.id)).toEqual([socket.id]);
    const session = await running.app.get(SessionsService).findLiveSession(token);
    const inSessionRoom = await io.in(`session:${session!.id}`).fetchSockets();
    expect(inSessionRoom.map((s) => s.id)).toEqual([socket.id]);
    // The token is never part of the socket data shared with other instances.
    expect(JSON.stringify(inUserRoom[0].data)).not.toContain(token);
  });

  it.each([
    ['no auth', undefined],
    ['no token', {}],
    ['malformed token', { token: 'not a token' }],
    ['unknown token', { token: 'A'.repeat(43) }],
  ])('%s → connect_error UNAUTHORIZED', async (_label, auth) => {
    const err = await refusal(auth);
    expect(err.data?.code).toBe('UNAUTHORIZED');
  });

  it('a revoked session is refused', async () => {
    const token = await sessionTokenOf(running.app, prisma, alice);
    await running.app.get(SessionsService).revoke(token);
    expect((await refusal({ token })).data?.code).toBe('UNAUTHORIZED');
  });

  it('a live session of a locked user is refused (same rule as the HTTP guard)', async () => {
    const token = await sessionTokenOf(running.app, prisma, alice);
    await prisma.user.update({ where: { employeeCode: alice }, data: { status: 'locked' } });
    expect((await refusal({ token })).data?.code).toBe('UNAUTHORIZED');
  });

  it('a user who must change a temporary password is refused with PASSWORD_CHANGE_REQUIRED', async () => {
    const token = await sessionTokenOf(running.app, prisma, alice);
    await prisma.user.update({
      where: { employeeCode: alice },
      data: { passwordChangeRequired: true },
    });
    expect((await refusal({ token })).data?.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });

  it('an invalid lastEventId is refused with VALIDATION', async () => {
    const token = await sessionTokenOf(running.app, prisma, alice);
    expect((await refusal({ token, lastEventId: -5 })).data?.code).toBe('VALIDATION');
  });

  it("another user's socket is not in the user's room", async () => {
    await open({ token: await sessionTokenOf(running.app, prisma, alice) });
    const bobSocket = await open({ token: await sessionTokenOf(running.app, prisma, bob) });
    const io = running.app.get(RealtimeService).io!;
    const inAliceRoom = await io.in(`user:${await userId(alice)}`).fetchSockets();
    expect(inAliceRoom.map((s) => s.id)).not.toContain(bobSocket.id);
    expect(inAliceRoom).toHaveLength(1);
  });
});
