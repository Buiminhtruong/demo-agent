import type { RealtimeEnvelope } from '@shisetsu/shared';
import { fakeIo, lastFakeSocket, resetFakeSockets } from '../../test-utils/fake-socket';
import { createRealtimeClient, type RealtimeClientOptions } from './client';

const URL = 'http://api.test';

function envelope(id: number, data: Record<string, unknown> = {}): RealtimeEnvelope {
  return { id, event: 'message:new', data, at: '2026-12-21T00:00:00.000Z' };
}

function setup(overrides: Partial<RealtimeClientOptions> = {}) {
  const received: { event: string; payload: unknown }[] = [];
  const onRevoked = jest.fn();
  const onStatus = jest.fn();
  const client = createRealtimeClient({
    url: URL,
    token: 'session-token',
    connect: fakeIo as unknown as RealtimeClientOptions['connect'],
    onEvent: (event, payload) => received.push({ event, payload }),
    onRevoked,
    onStatus,
    ...overrides,
  });
  const socket = lastFakeSocket();
  const ids = () =>
    received
      .filter((r) => r.event === 'message:new')
      .map((r) => (r.payload as RealtimeEnvelope).id);
  return { client, socket, received, ids, onRevoked, onStatus };
}

describe('createRealtimeClient', () => {
  beforeEach(() => {
    resetFakeSockets();
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it('connects to the API URL over websocket with the session token, reconnecting with backoff', () => {
    const { socket } = setup();
    expect(socket.url).toBe(URL);
    expect(socket.opts).toMatchObject({
      transports: ['websocket'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 30_000,
    });
    expect(socket.lastHandshake).toEqual({ token: 'session-token' });
  });

  it('reports the connection state', () => {
    const { socket, onStatus } = setup();
    socket.accept();
    expect(onStatus).toHaveBeenLastCalledWith('connected');
    socket.drop();
    expect(onStatus).toHaveBeenLastCalledWith('reconnecting');
  });

  it('passes events to onEvent and remembers the last id', () => {
    const { client, socket, ids } = setup();
    socket.accept();
    socket.serverEmit('sync:ready', { latestEventId: 4 });
    socket.serverEmit('message:new', envelope(5, { text: 'hi' }));
    expect(ids()).toEqual([5]);
    expect(client.lastEventId).toBe(5);
  });

  it('a reconnect sends lastEventId so the server replays what was missed', () => {
    const { socket } = setup();
    socket.accept();
    socket.serverEmit('sync:ready', { latestEventId: 0 });
    socket.serverEmit('message:new', envelope(1));
    socket.serverEmit('message:new', envelope(2));
    socket.drop();
    expect(socket.lastHandshake).toEqual({ token: 'session-token', lastEventId: 2 });
  });

  it('drops an event id it has already delivered (replay + live overlap)', () => {
    const { socket, ids } = setup();
    socket.accept();
    socket.serverEmit('sync:ready', { latestEventId: 0 });
    socket.serverEmit('message:new', envelope(1));
    socket.serverEmit('message:new', envelope(3)); // live, ahead of the replay
    socket.serverEmit('message:new', envelope(2)); // replayed
    socket.serverEmit('message:new', envelope(3)); // replayed again
    socket.serverEmit('message:new', envelope(1));
    expect(ids()).toEqual([1, 3, 2]);
  });

  it('lastEventId only moves past ids with no gap before them', () => {
    const { client, socket } = setup();
    socket.accept();
    socket.serverEmit('sync:ready', { latestEventId: 0 });
    socket.serverEmit('message:new', envelope(1));
    socket.serverEmit('message:new', envelope(3));
    expect(client.lastEventId).toBe(1);
    socket.serverEmit('message:new', envelope(2));
    expect(client.lastEventId).toBe(3);
  });

  it('events received before sync:ready are kept and counted once the sync arrives', () => {
    const { client, socket, ids } = setup();
    socket.accept();
    socket.serverEmit('message:new', envelope(8)); // live, before the end of the replay
    socket.serverEmit('sync:ready', { latestEventId: 7 });
    socket.serverEmit('message:new', envelope(8));
    expect(ids()).toEqual([8]);
    expect(client.lastEventId).toBe(8);
  });

  it('ignores malformed payloads and unknown events', () => {
    const { socket, received } = setup();
    socket.accept();
    socket.serverEmit('message:new', { id: 'x', event: 'message:new' });
    socket.serverEmit('message:new', { ...envelope(1), event: 'post:new' });
    socket.serverEmit('something:else', envelope(2));
    expect(received).toEqual([]);
  });

  it('sync:reset → onEvent("sync:reset") and the count restarts from the server id', () => {
    const { client, socket, received } = setup();
    socket.accept();
    socket.serverEmit('sync:reset', { latestEventId: 40 });
    expect(received).toEqual([{ event: 'sync:reset', payload: { latestEventId: 40 } }]);
    expect(client.lastEventId).toBe(40);
    socket.drop();
    expect(socket.lastHandshake).toEqual({ token: 'session-token', lastEventId: 40 });
  });

  it('session:revoked → onRevoked(reason) and the connection is closed for good', () => {
    const { socket, onRevoked } = setup();
    socket.accept();
    socket.serverEmit('session:revoked', { reason: 'force_logout' });
    expect(onRevoked).toHaveBeenCalledWith('force_logout');
    expect(socket.active).toBe(false);
  });

  it('session:revoked with an unknown reason still signs out (as session_invalid)', () => {
    const { socket, onRevoked } = setup();
    socket.accept();
    socket.serverEmit('session:revoked', { reason: 'something new' });
    expect(onRevoked).toHaveBeenCalledWith('session_invalid');
  });

  it('handshake refused as UNAUTHORIZED → treated as a revoked session', () => {
    const { socket, onRevoked } = setup();
    socket.connectError('UNAUTHORIZED');
    expect(onRevoked).toHaveBeenCalledWith('session_invalid');
  });

  it('handshake refused as PASSWORD_CHANGE_REQUIRED → stops quietly, no sign-out', () => {
    const { socket, onRevoked } = setup();
    socket.connectError('PASSWORD_CHANGE_REQUIRED');
    jest.advanceTimersByTime(60_000);
    expect(onRevoked).not.toHaveBeenCalled();
    expect(socket.handshakes).toHaveLength(1);
  });

  it('handshake refused as VALIDATION → retries without lastEventId', () => {
    const { socket } = setup();
    socket.accept();
    socket.serverEmit('sync:ready', { latestEventId: 3 });
    socket.drop();
    socket.connectError('VALIDATION');
    jest.advanceTimersByTime(5000);
    expect(socket.lastHandshake).toEqual({ token: 'session-token' });
  });

  it('server error on the handshake (SERVICE_UNAVAILABLE) → tries again after a delay', () => {
    const { socket, onRevoked } = setup({ retryMs: 5000 });
    socket.connectError('SERVICE_UNAVAILABLE');
    jest.advanceTimersByTime(4999);
    expect(socket.handshakes).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(socket.handshakes).toHaveLength(2);
    expect(onRevoked).not.toHaveBeenCalled();
  });

  it('network error while socket.io still retries by itself → no extra retry', () => {
    const { socket } = setup();
    socket.connectError(undefined, true);
    jest.advanceTimersByTime(60_000);
    expect(socket.handshakes).toHaveLength(1);
  });

  it('a server disconnect without session:revoked → reconnects once to learn why', () => {
    const { socket } = setup();
    socket.accept();
    socket.serverDisconnect();
    expect(socket.handshakes).toHaveLength(2);
  });

  it('close() disconnects, cancels a pending retry and ignores later events', () => {
    const { client, socket, received, onRevoked } = setup();
    socket.connectError('SERVICE_UNAVAILABLE');
    client.close();
    jest.advanceTimersByTime(60_000);
    expect(socket.handshakes).toHaveLength(1);
    socket.serverEmit('message:new', envelope(1));
    socket.serverEmit('session:revoked', { reason: 'logout' });
    expect(received).toEqual([]);
    expect(onRevoked).not.toHaveBeenCalled();
  });
  describe('server counter restarted while connected (key expired, Redis data lost)', () => {
    it('a live id at or below lastEventId that was never delivered → sync:reset, then the event', () => {
      const { client, socket, received } = setup();
      socket.accept();
      socket.serverEmit('sync:ready', { latestEventId: 0 });
      for (let id = 1; id <= 5; id++) socket.serverEmit('message:new', envelope(id));
      received.splice(0);

      socket.serverEmit('message:new', {
        ...envelope(1, { text: 'after restart' }),
        at: '2026-12-21T01:00:00.000Z',
      });
      expect(received.map((r) => r.event)).toEqual(['sync:reset', 'message:new']);
      expect(received[0].payload).toEqual({ latestEventId: null });
      expect((received[1].payload as RealtimeEnvelope).data).toEqual({ text: 'after restart' });
      expect(client.lastEventId).toBe(1);

      socket.serverEmit('message:new', envelope(2));
      expect(client.lastEventId).toBe(2);
      expect(received).toHaveLength(3);
    });

    it('ids only known from sync:ready (never delivered) count as a restart too', () => {
      const { client, socket, received } = setup();
      socket.accept();
      socket.serverEmit('sync:ready', { latestEventId: 40 });
      socket.serverEmit('message:new', envelope(1));
      expect(received.map((r) => r.event)).toEqual(['sync:reset', 'message:new']);
      expect(client.lastEventId).toBe(1);
    });

    it('a recently delivered id coming again is a duplicate: dropped, no reset', () => {
      const { socket, received } = setup();
      socket.accept();
      socket.serverEmit('sync:ready', { latestEventId: 0 });
      socket.serverEmit('message:new', envelope(1));
      socket.serverEmit('message:new', envelope(2));
      socket.serverEmit('message:new', envelope(1));
      socket.serverEmit('message:new', envelope(2));
      expect(received.map((r) => r.event)).toEqual(['message:new', 'message:new']);
    });

    it('the reconnect after a restart sends the new lastEventId', () => {
      const { socket } = setup();
      socket.accept();
      socket.serverEmit('sync:ready', { latestEventId: 9 });
      socket.serverEmit('message:new', envelope(1));
      socket.drop();
      expect(socket.lastHandshake).toEqual({ token: 'session-token', lastEventId: 1 });
    });
  });
});
