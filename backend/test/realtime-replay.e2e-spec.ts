import { PrismaClient } from '@prisma/client';
import type { RealtimeEnvelope, SyncPayload } from '@shisetsu/shared';
import { Redis } from 'ioredis';
import { io, type Socket } from 'socket.io-client';
import { seed } from '../prisma/seed';
import { REALTIME_LOG_MAX_EVENTS } from '../src/realtime/event-log';
import { RealtimeService } from '../src/realtime/realtime.service';
import {
  collect,
  connect,
  freeStaffCodes,
  nextEvent,
  type RunningApp,
  sessionTokenOf,
  sleep,
  startApp,
} from './realtime-helpers';
import { clearRealtimeKeys, testRedisUrl } from './test-redis-url';

describe('Realtime events: delivery and replay after reconnect (real Redis)', () => {
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  const redis = new Redis(testRedisUrl());
  let running: RunningApp;
  let realtime: RealtimeService;
  let alice: string;
  let aliceId: string;
  let bob: string;
  const sockets: Socket[] = [];

  const open = async (code: string, extra: Record<string, unknown> = {}) => {
    const token = await sessionTokenOf(running.app, prisma, code);
    const socket = await connect(running.url, { token, ...extra });
    sockets.push(socket);
    return socket;
  };
  /** Connects and waits for the end of the replay (`sync:ready` or `sync:reset`). */
  const openSynced = async (code: string, extra: Record<string, unknown> = {}) => {
    const token = await sessionTokenOf(running.app, prisma, code);
    const socket = await new Promise<Socket>((resolve, reject) => {
      // Listeners must exist before the connection: the replay is sent right after it.
      const s = io(running.url, {
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
        auth: { token, ...extra },
      });
      sockets.push(s);
      const received: RealtimeEnvelope[] = [];
      s.onAny((event: string, payload: RealtimeEnvelope) => {
        if (event !== 'sync:ready' && event !== 'sync:reset') received.push(payload);
      });
      s.once('sync:ready', (p: SyncPayload) =>
        resolve(Object.assign(s, { received, sync: { kind: 'ready', ...p } })),
      );
      s.once('sync:reset', (p: SyncPayload) =>
        resolve(Object.assign(s, { received, sync: { kind: 'reset', ...p } })),
      );
      s.once('connect_error', reject);
    });
    return socket as Socket & {
      received: RealtimeEnvelope[];
      sync: { kind: 'ready' | 'reset'; latestEventId: number | null };
    };
  };

  beforeAll(async () => {
    await seed(prisma);
    [alice, bob] = await freeStaffCodes(prisma, 2);
    aliceId = (await prisma.user.findUniqueOrThrow({ where: { employeeCode: alice } })).id;
    running = await startApp();
    realtime = running.app.get(RealtimeService);
  });

  beforeEach(async () => {
    await clearRealtimeKeys();
  });

  afterEach(() => {
    sockets.splice(0).forEach((s) => s.close());
  });

  afterAll(async () => {
    await running.app.close();
    await clearRealtimeKeys();
    redis.disconnect();
    await prisma.$disconnect();
  });

  it('first connection gets sync:ready with the latest id (0 when nothing was sent yet)', async () => {
    const socket = await openSynced(alice);
    expect(socket.sync).toEqual({ kind: 'ready', latestEventId: 0 });
  });

  it('an event to a user reaches every connected device of that user within 2 s, and nobody else', async () => {
    const phone = await open(alice);
    const pc = await open(alice);
    const other = await open(bob);
    const otherGot = collect(other, 'message:new');

    const started = Date.now();
    const [a, b, sent] = await Promise.all([
      nextEvent<RealtimeEnvelope>(phone, 'message:new'),
      nextEvent<RealtimeEnvelope>(pc, 'message:new'),
      realtime.emitToUser(aliceId, 'message:new', { text: 'hello' }),
    ]);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(sent).toMatchObject({ id: 1, event: 'message:new', data: { text: 'hello' } });
    expect(a).toEqual(sent);
    expect(b).toEqual(sent);
    await sleep(200);
    expect(otherGot).toEqual([]);
  });

  it('ids increase by 1 per user', async () => {
    const ids = [];
    for (let i = 0; i < 3; i++)
      ids.push((await realtime.emitToUser(aliceId, 'post:new', { i }))!.id);
    expect(ids).toEqual([1, 2, 3]);
  });

  it('reconnecting with lastEventId replays the missed events in order, without the ones already seen', async () => {
    for (let i = 1; i <= 5; i++) await realtime.emitToUser(aliceId, 'message:new', { n: i });

    const socket = await openSynced(alice, { lastEventId: 2 });
    expect(socket.received.map((e) => e.id)).toEqual([3, 4, 5]);
    expect(socket.received.map((e) => e.data)).toEqual([{ n: 3 }, { n: 4 }, { n: 5 }]);
    expect(socket.sync).toEqual({ kind: 'ready', latestEventId: 5 });
  });

  it('reconnecting up to date replays nothing', async () => {
    for (let i = 1; i <= 2; i++) await realtime.emitToUser(aliceId, 'message:new', { n: i });
    const socket = await openSynced(alice, { lastEventId: 2 });
    expect(socket.received).toEqual([]);
    expect(socket.sync).toEqual({ kind: 'ready', latestEventId: 2 });
  });

  it('live events keep arriving after the replay', async () => {
    await realtime.emitToUser(aliceId, 'message:new', { n: 1 });
    const socket = await openSynced(alice, { lastEventId: 0 });
    expect(socket.received.map((e) => e.id)).toEqual([1]);
    const [live] = await Promise.all([
      nextEvent<RealtimeEnvelope>(socket, 'message:new'),
      realtime.emitToUser(aliceId, 'message:new', { n: 2 }),
    ]);
    expect(live.id).toBe(2);
  });

  it('missed events no longer kept (trimmed) → sync:reset with the latest id, no partial replay', async () => {
    for (let i = 1; i <= 5; i++) await realtime.emitToUser(aliceId, 'message:new', { n: i });
    await redis.xtrim(`rt:{${aliceId}}:log`, 'MAXLEN', 2); // keeps 4 and 5
    const socket = await openSynced(alice, { lastEventId: 2 });
    expect(socket.sync).toEqual({ kind: 'reset', latestEventId: 5 });
    expect(socket.received).toEqual([]);
  });

  it('lastEventId ahead of the server (log expired) → sync:reset', async () => {
    const socket = await openSynced(alice, { lastEventId: 50 });
    expect(socket.sync).toEqual({ kind: 'reset', latestEventId: 0 });
  });

  it(`keeps at most ${REALTIME_LOG_MAX_EVENTS} events per user`, async () => {
    const pipeline = [];
    for (let i = 0; i < REALTIME_LOG_MAX_EVENTS + 5; i++) {
      pipeline.push(realtime.emitToUser(aliceId, 'post:new', { i }));
    }
    await Promise.all(pipeline);
    expect(await redis.xlen(`rt:{${aliceId}}:log`)).toBe(REALTIME_LOG_MAX_EVENTS);
    expect(await redis.ttl(`rt:{${aliceId}}:log`)).toBeGreaterThan(0);
  });
});
