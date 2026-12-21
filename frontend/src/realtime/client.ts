import {
  ERROR_CODES,
  isRealtimeEnvelope,
  REALTIME_CONTROL_EVENTS,
  REALTIME_LOGGED_EVENTS,
  SESSION_REVOKED_REASONS,
  type RealtimeEnvelope,
  type RealtimeLoggedEvent,
  type SessionRevokedReason,
  type SyncPayload,
} from '@shisetsu/shared';
import { io } from 'socket.io-client';

/** What the app can listen to: each logged event, plus `sync:reset` (reload over REST). */
export type RealtimeListenable = RealtimeLoggedEvent | 'sync:reset';
export type RealtimePayloadOf<E extends RealtimeListenable> = E extends RealtimeLoggedEvent
  ? RealtimeEnvelope<E>
  : SyncPayload;

export type RealtimeStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed';

export type ConnectFn = typeof io;

export interface RealtimeClientOptions {
  /** API base URL (the Socket.IO server is on the same host). */
  url: string;
  /** Session token (sent in the handshake, never in the URL). */
  token: string;
  /** Each new event (deduplicated) and `sync:reset`. */
  onEvent(event: RealtimeListenable, payload: unknown): void;
  /** The server ended this session: sign out locally. Called at most once. */
  onRevoked(reason: SessionRevokedReason): void;
  onStatus?(status: RealtimeStatus): void;
  /** socket.io-client `io` (tests pass a fake). */
  connect?: ConnectFn;
  /** Delay before trying again after a server-side handshake error. */
  retryMs?: number;
}

export interface RealtimeClient {
  /** Highest event id up to which everything was received (null before the first sync). */
  readonly lastEventId: number | null;
  close(): void;
}

const LOGGED = new Set<string>(REALTIME_LOGGED_EVENTS);
const REASONS = new Set<string>(SESSION_REVOKED_REASONS);
const DEFAULT_RETRY_MS = 5000;
/** How many delivered ids are remembered to tell a duplicate from a restarted counter. */
const RECENT_IDS = 1000;

/**
 * Realtime connection of a signed-in app. socket.io reconnects by itself (backoff 1 s → 30 s);
 * each handshake carries `lastEventId` so the server replays what was missed. Events already
 * delivered are dropped by id. An id at or below `lastEventId` that is not a recently delivered envelope means
 * the server's counter restarted (key expired, Redis data lost): subscribers get `sync:reset`.
 */
export function createRealtimeClient(options: RealtimeClientOptions): RealtimeClient {
  const connect = options.connect ?? io;
  const retryMs = options.retryMs ?? DEFAULT_RETRY_MS;
  /** Every id ≤ watermark was delivered. */
  let watermark: number | null = null;
  /** Ids delivered above the watermark (arrived out of order). */
  const ahead = new Set<number>();
  /**
   * Recently delivered id → its `at` (insertion order = age). A duplicate is the same envelope
   * (same id and time); the same id with another time comes from a restarted counter.
   */
  const recent = new Map<number, string>();
  let closed = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const socket = connect(options.url, {
    transports: ['websocket'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 30_000,
    randomizationFactor: 0.5,
    // Called before every (re)connection: the latest lastEventId is sent each time.
    auth: (cb) =>
      cb(
        watermark === null
          ? { token: options.token }
          : { token: options.token, lastEventId: watermark },
      ),
  });

  const status = (s: RealtimeStatus) => options.onStatus?.(s);

  const advance = () => {
    if (watermark === null) return;
    for (const id of ahead) if (id <= watermark) ahead.delete(id);
    while (ahead.delete(watermark + 1)) watermark += 1;
  };

  const remember = (id: number, at: string) => {
    recent.set(id, at);
    if (recent.size > RECENT_IDS) recent.delete(recent.keys().next().value as number);
  };

  const settle = (latest: number) => {
    watermark = Math.max(watermark ?? 0, latest);
    advance();
  };

  const close = () => {
    if (closed) return;
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    socket.disconnect();
    status('closed');
  };

  const revoked = (reason: SessionRevokedReason) => {
    if (closed) return;
    close();
    options.onRevoked(reason);
  };

  socket.on('connect', () => {
    if (!closed) status('connected');
  });

  socket.on('disconnect', (reason: string) => {
    if (closed) return;
    status('reconnecting');
    // The server closed it (normally after session:revoked). Reconnect once: a dead session is
    // then refused with UNAUTHORIZED, a live one simply continues.
    if (reason === 'io server disconnect') socket.connect();
  });

  socket.on('connect_error', (err: Error & { data?: { code?: string } }) => {
    if (closed || socket.active) return; // socket.io retries network errors by itself
    const code = err.data?.code;
    if (code === ERROR_CODES.UNAUTHORIZED) return revoked('session_invalid');
    if (code === ERROR_CODES.PASSWORD_CHANGE_REQUIRED) return close();
    if (code === ERROR_CODES.VALIDATION) {
      watermark = null;
      ahead.clear();
    }
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!closed) socket.connect();
    }, retryMs);
  });

  socket.on(REALTIME_CONTROL_EVENTS.SYNC_READY, (p: SyncPayload) => {
    if (closed) return;
    if (typeof p?.latestEventId === 'number') settle(p.latestEventId);
  });

  socket.on(REALTIME_CONTROL_EVENTS.SYNC_RESET, (p: SyncPayload) => {
    if (closed) return;
    if (typeof p?.latestEventId === 'number') {
      watermark = p.latestEventId;
      advance();
    }
    options.onEvent('sync:reset', p);
  });

  socket.on('session:revoked', (p: { reason?: unknown } | undefined) => {
    const reason = typeof p?.reason === 'string' && REASONS.has(p.reason) ? p.reason : null;
    revoked((reason as SessionRevokedReason | null) ?? 'session_invalid');
  });

  socket.onAny((event: string, payload: unknown) => {
    if (closed || !LOGGED.has(event)) return;
    if (!isRealtimeEnvelope(payload) || payload.event !== event) return;
    const { id, at } = payload;
    if (recent.get(id) === at) return; // replay + live overlap
    if ((watermark !== null && id <= watermark) || recent.has(id) || ahead.has(id)) {
      // Never delivered yet already "behind": the server counter restarted. Start over from it.
      watermark = id - 1;
      ahead.clear();
      recent.clear();
      options.onEvent('sync:reset', { latestEventId: null });
    }
    ahead.add(id);
    advance();
    remember(id, at);
    options.onEvent(payload.event, payload);
  });

  status('connecting');

  return {
    get lastEventId() {
      return watermark;
    },
    close,
  };
}
