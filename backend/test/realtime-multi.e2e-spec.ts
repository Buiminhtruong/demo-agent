import { PrismaClient } from '@prisma/client';
import type { RealtimeEnvelope, SyncPayload } from '@shisetsu/shared';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { seed } from '../prisma/seed';
import { RealtimeService } from '../src/realtime/realtime.service';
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

/** Two server instances (A and B) sharing one database and one Redis, like two containers. */
describe('Realtime across several server instances (real Redis)', () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  let a: RunningApp;
  let b: RunningApp;
  let alice: string;
  let aliceId: string;
  let bob: string;
  const sockets: Socket[] = [];

  const open = async (server: RunningApp, code: string, extra: Record<string, unknown> = {}) => {
    const token = await sessionTokenOf(server.app, prisma, code);
    const socket = await connect(server.url, { token, ...extra });
    sockets.push(socket);
    return Object.assign(socket, { token });
  };
  const emitOnA = (data: Record<string, unknown>) =>
    a.app.get(RealtimeService).emitToUser(aliceId, 'message:new', data);

  beforeAll(async () => {
    await seed(prisma);
    await clearRealtimeKeys();
    [alice, bob] = await freeStaffCodes(prisma, 2, 6);
    aliceId = (await prisma.user.findUniqueOrThrow({ where: { employeeCode: alice } })).id;
    a = await startApp();
    b = await startApp();
  }, 60_000);

  afterEach(async () => {
    sockets.splice(0).forEach((s) => s.close());
    await clearRealtimeKeys();
  });

  afterAll(async () => {
    await a.app.close();
    await b.app.close();
    const ids = (await prisma.user.findMany({ where: { employeeCode: { in: [alice, bob] } } })).map(
      (u) => u.id,
    );
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    await clearRealtimeKeys();
    await prisma.$disconnect();
  });

  it('an event emitted on A reaches a device connected to B within 2 s', async () => {
    const onB = await open(b, alice);
    const started = Date.now();
    const received = nextEvent<RealtimeEnvelope>(onB, 'message:new', 2000);
    const sent = await emitOnA({ text: 'hello' });
    const envelope = await received;
    expect(Date.now() - started).toBeLessThan(2000);
    expect(envelope).toEqual(sent);
    expect(envelope).toMatchObject({ id: 1, event: 'message:new', data: { text: 'hello' } });
  });

  it('devices of one user on A and on B both get the event, another user on B does not', async () => {
    const onA = await open(a, alice);
    const onB = await open(b, alice);
    const bobOnB = await open(b, bob);
    const bobGot: unknown[] = [];
    bobOnB.on('message:new', (p) => bobGot.push(p));
    const both = Promise.all([
      nextEvent<RealtimeEnvelope>(onA, 'message:new'),
      nextEvent<RealtimeEnvelope>(onB, 'message:new'),
    ]);
    await emitOnA({ n: 1 });
    const [fromA, fromB] = await both;
    expect(fromA.id).toBe(fromB.id);
    await sleep(300);
    expect(bobGot).toEqual([]);
  });

  it('event ids are shared by the instances: emits on A then B continue the same sequence', async () => {
    const onB = await open(b, alice);
    const got: number[] = [];
    onB.on('message:new', (p: RealtimeEnvelope) => got.push(p.id));
    await emitOnA({ n: 1 });
    await b.app.get(RealtimeService).emitToUser(aliceId, 'message:new', { n: 2 });
    await emitOnA({ n: 3 });
    await sleep(500);
    // Arrival order may differ (B's own emit is local, A's goes through Redis); the ids do not.
    expect([...got].sort((x, y) => x - y)).toEqual([1, 2, 3]);
  });

  it('events missed while offline are replayed by B even when A sent them', async () => {
    await emitOnA({ n: 1 });
    await emitOnA({ n: 2 });
    await emitOnA({ n: 3 });
    const token = await sessionTokenOf(b.app, prisma, alice);
    const socket = io(b.url, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      auth: { token, lastEventId: 1 },
    });
    sockets.push(socket);
    const replayed: number[] = [];
    socket.on('message:new', (p: RealtimeEnvelope) => replayed.push(p.id));
    const ready = await nextEvent<SyncPayload>(socket, 'sync:ready', 2000);
    expect(replayed).toEqual([2, 3]);
    expect(ready).toEqual({ latestEventId: 3 });
  });

  it('force logout handled by A cuts the session connected to B within 1 s', async () => {
    const onB = await open(b, alice);
    const actorToken = await sessionTokenOf(a.app, prisma, 'T-HQ-01');
    const cut = Promise.all([nextEvent(onB, 'session:revoked', 1000), disconnected(onB, 1000)]);
    const res = await request(a.app.getHttpServer())
      .post(`/users/${aliceId}/force-logout`)
      .set('Authorization', `Bearer ${actorToken}`);
    expect(res.status).toBe(204);
    const [payload] = await cut;
    expect(payload).toEqual({ reason: 'force_logout' });
  });

  it('A sees the sockets connected to B in the user room (rooms are shared)', async () => {
    const onB = await open(b, alice);
    const found = await a.app.get(RealtimeService).io!.in(`user:${aliceId}`).fetchSockets();
    expect(found.map((s) => s.id)).toEqual([onB.id]);
  });

  it('one instance stopping does not cut the devices on the other', async () => {
    const c = await startApp();
    const onC = await open(c, alice);
    const onB = await open(b, alice);
    await c.app.close();
    await disconnected(onC, 2000);
    const received = nextEvent<RealtimeEnvelope>(onB, 'message:new', 2000);
    await emitOnA({ after: 'stop' });
    expect((await received).data).toEqual({ after: 'stop' });
  });
});
