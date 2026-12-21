import {
  isRealtimeEnvelope,
  REALTIME_CONTROL_EVENTS,
  REALTIME_EVENTS,
  REALTIME_LOGGED_EVENTS,
  REALTIME_RECHECK_SECONDS,
  realtimeHandshakeSchema,
  SESSION_REVOKED_REASONS,
} from './realtime';

describe('realtime events', () => {
  it('lists the events of the design (C3) in order', () => {
    expect(REALTIME_EVENTS).toEqual([
      'message:new',
      'message:updated',
      'message:deleted',
      'message:read',
      'reaction:changed',
      'pin:changed',
      'conversation:updated',
      'post:new',
      'session:revoked',
    ]);
  });

  it('logs every event for replay except session:revoked (sent to one session, not to the user)', () => {
    expect(REALTIME_LOGGED_EVENTS).toEqual(REALTIME_EVENTS.filter((e) => e !== 'session:revoked'));
  });

  it('control events do not clash with the domain events', () => {
    expect(REALTIME_CONTROL_EVENTS).toEqual({ SYNC_READY: 'sync:ready', SYNC_RESET: 'sync:reset' });
    for (const name of Object.values(REALTIME_CONTROL_EVENTS)) {
      expect(REALTIME_EVENTS as readonly string[]).not.toContain(name);
    }
  });

  it('names every reason a session can be revoked for', () => {
    expect(SESSION_REVOKED_REASONS).toEqual([
      'logout',
      'force_logout',
      'locked',
      'password_changed',
      'password_reset',
      'temporary_password',
      'session_invalid',
    ]);
  });

  it('re-checks a live connection every 60 seconds', () => {
    expect(REALTIME_RECHECK_SECONDS).toBe(60);
  });
});

describe('realtimeHandshakeSchema', () => {
  it('accepts a token alone and a token with lastEventId', () => {
    expect(realtimeHandshakeSchema.parse({ token: 'abc' })).toEqual({ token: 'abc' });
    expect(realtimeHandshakeSchema.parse({ token: 'abc', lastEventId: 0 })).toEqual({
      token: 'abc',
      lastEventId: 0,
    });
    expect(realtimeHandshakeSchema.parse({ token: 'abc', lastEventId: 42 }).lastEventId).toBe(42);
  });

  it('treats a null lastEventId as absent', () => {
    expect(realtimeHandshakeSchema.parse({ token: 'abc', lastEventId: null })).toEqual({
      token: 'abc',
    });
  });

  it.each([
    ['missing token', {}],
    ['empty token', { token: '' }],
    ['oversized token', { token: 'x'.repeat(257) }],
    ['token with characters outside base64url', { token: 'a b' }],
    ['negative lastEventId', { token: 'abc', lastEventId: -1 }],
    ['fractional lastEventId', { token: 'abc', lastEventId: 1.5 }],
    ['string lastEventId', { token: 'abc', lastEventId: '3' }],
    ['unsafe integer lastEventId', { token: 'abc', lastEventId: Number.MAX_SAFE_INTEGER + 1 }],
  ])('rejects %s', (_label, input) => {
    expect(realtimeHandshakeSchema.safeParse(input).success).toBe(false);
  });

  it('accepts a 256-character token (upper bound)', () => {
    expect(realtimeHandshakeSchema.safeParse({ token: 'x'.repeat(256) }).success).toBe(true);
  });
});

describe('isRealtimeEnvelope', () => {
  const valid = { id: 1, event: 'message:new', data: { a: 1 }, at: '2026-12-18T00:00:00.000Z' };

  it('accepts a well-formed envelope', () => {
    expect(isRealtimeEnvelope(valid)).toBe(true);
  });

  it.each([
    ['null', null],
    ['a string', 'x'],
    ['id 0', { ...valid, id: 0 }],
    ['fractional id', { ...valid, id: 1.5 }],
    ['unknown event', { ...valid, event: 'nope' }],
    ['session:revoked (never logged)', { ...valid, event: 'session:revoked' }],
    ['missing at', { ...valid, at: undefined }],
  ])('rejects %s', (_label, value) => {
    expect(isRealtimeEnvelope(value)).toBe(false);
  });
});
