import { z } from 'zod';

/**
 * Server → app realtime events (Socket.IO). Rooms: one per user (`user:{id}`) and one per login
 * session (`session:{id}`); conversation rooms are added with the messages feature.
 */
export const REALTIME_EVENTS = [
  'message:new',
  'message:updated',
  'message:deleted',
  'message:read',
  'reaction:changed',
  'pin:changed',
  'conversation:updated',
  'post:new',
  'session:revoked',
] as const;

export type RealtimeEvent = (typeof REALTIME_EVENTS)[number];

/** Events sent to a user: numbered per user, kept for a while and replayed after a reconnect. */
export type RealtimeLoggedEvent = Exclude<RealtimeEvent, 'session:revoked'>;

export const REALTIME_LOGGED_EVENTS: readonly RealtimeLoggedEvent[] = REALTIME_EVENTS.filter(
  (e): e is RealtimeLoggedEvent => e !== 'session:revoked',
);

/** Connection housekeeping events (not part of the per-user log). */
export const REALTIME_CONTROL_EVENTS = {
  /** After the connection (and any replay): `{ latestEventId }`. */
  SYNC_READY: 'sync:ready',
  /** Missed events are no longer kept: reload data over REST, then continue from `latestEventId`. */
  SYNC_RESET: 'sync:reset',
} as const;

/** Why the server ended a session (payload of `session:revoked`). */
export const SESSION_REVOKED_REASONS = [
  'logout',
  'force_logout',
  'locked',
  'password_changed',
  'password_reset',
  'temporary_password',
  /** The periodic re-check found the session or the account no longer valid. */
  'session_invalid',
] as const;

export type SessionRevokedReason = (typeof SESSION_REVOKED_REASONS)[number];

/** A live connection re-checks its session and account this often. */
export const REALTIME_RECHECK_SECONDS = 60;

/** Payload of each event. Message/post payloads are defined with those features. */
export interface RealtimePayloads {
  'message:new': Record<string, unknown>;
  'message:updated': Record<string, unknown>;
  'message:deleted': Record<string, unknown>;
  'message:read': Record<string, unknown>;
  'reaction:changed': Record<string, unknown>;
  'pin:changed': Record<string, unknown>;
  'conversation:updated': Record<string, unknown>;
  'post:new': Record<string, unknown>;
  'session:revoked': { reason: SessionRevokedReason };
}

/** What a logged event carries on the wire (emitted under the name `event`). */
export interface RealtimeEnvelope<E extends RealtimeLoggedEvent = RealtimeLoggedEvent> {
  /** Per-user number, increasing by 1 for each event sent to that user. */
  id: number;
  event: E;
  data: RealtimePayloads[E];
  /** ISO time the server sent it. */
  at: string;
}

export interface SyncPayload {
  /** Id of the user's latest event (0 = none yet); null when the server could not tell. */
  latestEventId: number | null;
}

/** Socket.IO handshake `auth` of the app. */
export const realtimeHandshakeSchema = z.object({
  /** Session token (the same Bearer token as the REST API). */
  token: z
    .string()
    .min(1)
    .max(256)
    .regex(/^[A-Za-z0-9_-]+$/),
  /** Last event id the app received; the server replays the newer ones. */
  lastEventId: z.preprocess(
    (v) => (v === null ? undefined : v),
    z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  ),
});

export type RealtimeHandshake = z.infer<typeof realtimeHandshakeSchema>;

const LOGGED = new Set<string>(REALTIME_LOGGED_EVENTS);

export function isRealtimeEnvelope(value: unknown): value is RealtimeEnvelope {
  if (value === null || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'number' &&
    Number.isSafeInteger(v.id) &&
    v.id > 0 &&
    typeof v.event === 'string' &&
    LOGGED.has(v.event) &&
    typeof v.at === 'string' &&
    'data' in v
  );
}
