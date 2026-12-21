import type { Server, Socket } from 'socket.io';
import type { AuthUser } from '../permissions/current-user';
import type { RealtimeEventLog } from './event-log';
import type { RealtimeAuthenticator } from './realtime-auth';
import { RealtimeAuthError } from './realtime-auth';
import { RealtimeGateway } from './realtime.gateway';
import type { RealtimeService } from './realtime.service';

const USER: AuthUser = { id: 'u1', role: 'staff', facilityId: 'f1', regionId: 'r1' };
const RECHECK_MS = 60_000;

type Middleware = (socket: unknown, next: (err?: Error) => void) => void;
type PacketMiddleware = (packet: unknown[], next: (err?: Error) => void) => void;

function fakeSocket() {
  const emitted: [string, unknown][] = [];
  const socket = {
    id: 'sock-1',
    connected: true,
    handshake: { auth: { token: 'tok', lastEventId: 3 } },
    data: {} as Record<string, unknown>,
    join: jest.fn(async () => undefined),
    emit: jest.fn((event: string, payload: unknown) => emitted.push([event, payload])),
    disconnect: jest.fn((close: boolean) => {
      socket.connected = false;
      return close;
    }),
    packetMiddleware: null as PacketMiddleware | null,
    use: jest.fn((fn: PacketMiddleware) => {
      socket.packetMiddleware = fn;
    }),
  };
  return { socket, emitted };
}

function setup(opts: { recheck?: () => Promise<AuthUser | null> } = {}) {
  const auth = {
    authenticate: jest.fn(async () => ({
      user: USER,
      sessionId: 's1',
      token: 'tok',
      lastEventId: 3,
    })),
    recheck: jest.fn(opts.recheck ?? (async () => USER)),
  };
  const realtime = { attach: jest.fn() };
  const log = {
    since: jest.fn(async () => ({ kind: 'events', events: [], latestEventId: 3 })),
  };
  const gateway = new RealtimeGateway(
    auth as unknown as RealtimeAuthenticator,
    realtime as unknown as RealtimeService,
    log as unknown as RealtimeEventLog,
    RECHECK_MS,
  );
  let middleware: Middleware | null = null;
  const server = { use: jest.fn((fn: Middleware) => (middleware = fn)) };
  gateway.afterInit(server as unknown as Server);

  /** Runs the handshake middleware then the connection handler. */
  const connectSocket = async () => {
    const f = fakeSocket();
    await new Promise<void>((resolve, reject) =>
      middleware!(f.socket, (err) => (err ? reject(err) : resolve())),
    );
    await gateway.handleConnection(f.socket as unknown as Socket as never);
    return f;
  };
  return { gateway, auth, realtime, log, server, connectSocket, middleware: () => middleware! };
}

describe('RealtimeGateway', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('attaches the server to RealtimeService at start-up', () => {
    const t = setup();
    expect(t.realtime.attach).toHaveBeenCalled();
  });

  it('handshake stores user and session in socket.data, never the token', async () => {
    const t = setup();
    const { socket } = await t.connectSocket();
    expect(socket.data).toEqual({ user: USER, sessionId: 's1', lastEventId: 3 });
    expect(JSON.stringify(socket.data)).not.toContain('tok');
  });

  it('a refused handshake passes the coded error to Socket.IO', async () => {
    const t = setup();
    t.auth.authenticate.mockRejectedValueOnce(new RealtimeAuthError('UNAUTHORIZED'));
    const err = await new Promise<Error | undefined>((resolve) =>
      t.middleware()(fakeSocket().socket, resolve),
    );
    expect((err as RealtimeAuthError).data).toEqual({ code: 'UNAUTHORIZED' });
  });

  it('an unexpected handshake error becomes INTERNAL (no details leak)', async () => {
    const t = setup();
    t.auth.authenticate.mockRejectedValueOnce(new Error('db password wrong'));
    const err = await new Promise<Error | undefined>((resolve) =>
      t.middleware()(fakeSocket().socket, resolve),
    );
    expect((err as RealtimeAuthError).data).toEqual({ code: 'INTERNAL' });
    expect(err?.message).not.toContain('password');
  });

  it('joins the user room and the session room, then replays from lastEventId', async () => {
    const t = setup();
    const { socket, emitted } = await t.connectSocket();
    expect(socket.join).toHaveBeenCalledWith(['user:u1', 'session:s1']);
    expect(t.log.since).toHaveBeenCalledWith('u1', 3);
    expect(emitted).toEqual([['sync:ready', { latestEventId: 3 }]]);
  });

  it('replay failure → sync:reset with an unknown latest id', async () => {
    const t = setup();
    t.log.since.mockRejectedValueOnce(new Error('redis down'));
    const { emitted } = await t.connectSocket();
    expect(emitted).toEqual([['sync:reset', { latestEventId: null }]]);
  });

  it('re-checks every 60 s: still valid → stays connected with the fresh user', async () => {
    const fresh = { ...USER, role: 'facility_manager' as const };
    const t = setup({ recheck: async () => fresh });
    const { socket } = await t.connectSocket();
    await jest.advanceTimersByTimeAsync(RECHECK_MS - 1);
    expect(t.auth.recheck).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(t.auth.recheck).toHaveBeenCalledWith('tok', 's1');
    expect(socket.disconnect).not.toHaveBeenCalled();
    expect(socket.data.user).toEqual(fresh);
  });

  it('re-check finds the session dead → session:revoked (session_invalid) and disconnect', async () => {
    const t = setup({ recheck: async () => null });
    const { socket, emitted } = await t.connectSocket();
    await jest.advanceTimersByTimeAsync(RECHECK_MS);
    expect(emitted).toContainEqual(['session:revoked', { reason: 'session_invalid' }]);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it('re-check cannot reach the database → keeps the connection', async () => {
    const t = setup({
      recheck: async () => {
        throw new Error('db down');
      },
    });
    const { socket } = await t.connectSocket();
    await jest.advanceTimersByTimeAsync(RECHECK_MS);
    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  it('a client → server event is let through only after a successful re-check', async () => {
    const t = setup();
    const { socket } = await t.connectSocket();
    const next = jest.fn();
    socket.packetMiddleware!(['ping'], next);
    await jest.advanceTimersByTimeAsync(0);
    expect(next).toHaveBeenCalledTimes(1);

    t.auth.recheck.mockResolvedValueOnce(null);
    const blocked = jest.fn();
    socket.packetMiddleware!(['ping'], blocked);
    await jest.advanceTimersByTimeAsync(0);
    expect(blocked).not.toHaveBeenCalled();
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it('after disconnect the periodic re-check stops', async () => {
    const t = setup();
    const { socket } = await t.connectSocket();
    t.gateway.handleDisconnect(socket as unknown as Socket as never);
    await jest.advanceTimersByTimeAsync(RECHECK_MS * 3);
    expect(t.auth.recheck).not.toHaveBeenCalled();
  });
});
