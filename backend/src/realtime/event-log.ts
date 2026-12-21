import { Injectable } from '@nestjs/common';
import {
  REALTIME_LOGGED_EVENTS,
  type RealtimeEnvelope,
  type RealtimeLoggedEvent,
  type RealtimePayloads,
} from '@shisetsu/shared';
import { RedisService } from '../common/redis/redis.service';

/** Events kept per user for replay (older ones are trimmed → the app reloads over REST). */
export const REALTIME_LOG_MAX_EVENTS = 1000;
/** A user's log and counter expire after this long without a new event. */
export const REALTIME_LOG_TTL_SECONDS = 7 * 24 * 60 * 60;

const seqKey = (userId: string) => `rt:{${userId}}:seq`;
const logKey = (userId: string) => `rt:{${userId}}:log`;

/**
 * Atomic append: next per-user id, stream entry with that id, both keys' TTL refreshed.
 * When the counter has expired its stale log is dropped first, so ids always increase.
 */
const APPEND_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 0 then redis.call('DEL', KEYS[2]) end
local id = redis.call('INCR', KEYS[1])
redis.call('XADD', KEYS[2], 'MAXLEN', ARGV[4], id .. '-0', 'e', ARGV[1], 'd', ARGV[2], 't', ARGV[3])
redis.call('EXPIRE', KEYS[1], ARGV[5])
redis.call('EXPIRE', KEYS[2], ARGV[5])
return id
`;

export type ReplayPlan = { kind: 'none' } | { kind: 'replay'; from: number } | { kind: 'reset' };

/**
 * What a (re)connecting app needs. `latest` = the user's last id (0 = none), `oldest` = the
 * first id still kept (null = log empty or gone).
 */
export function planReplay(input: {
  lastEventId: number | undefined;
  latest: number;
  oldest: number | null;
}): ReplayPlan {
  const { lastEventId, latest, oldest } = input;
  if (lastEventId === undefined) return { kind: 'none' };
  if (lastEventId > latest) return { kind: 'reset' };
  if (lastEventId === latest) return { kind: 'none' };
  if (oldest === null || oldest > lastEventId + 1) return { kind: 'reset' };
  return { kind: 'replay', from: lastEventId + 1 };
}

type StreamEntry = [id: string, fields: string[]];

const LOGGED = new Set<string>(REALTIME_LOGGED_EVENTS);

/** Stream entries → envelopes; an unreadable entry is skipped. */
export function decodeEntries(entries: StreamEntry[]): RealtimeEnvelope[] {
  const out: RealtimeEnvelope[] = [];
  for (const [id, fields] of entries) {
    const f: Record<string, string> = {};
    for (let i = 0; i + 1 < fields.length; i += 2) f[fields[i]] = fields[i + 1];
    if (!LOGGED.has(f.e)) continue;
    let data: unknown;
    try {
      data = JSON.parse(f.d);
    } catch {
      continue;
    }
    out.push({
      id: Number(id.split('-')[0]),
      event: f.e as RealtimeLoggedEvent,
      data: data as RealtimePayloads[RealtimeLoggedEvent],
      at: f.t,
    });
  }
  return out;
}

export type ReplayResult =
  | { kind: 'events'; events: RealtimeEnvelope[]; latestEventId: number }
  | { kind: 'reset'; latestEventId: number };

/** Per-user event log in Redis streams (`rt:{userId}:log`) with a per-user counter. */
@Injectable()
export class RealtimeEventLog {
  constructor(private readonly redis: RedisService) {}

  /** Numbers and stores one event for a user; returns its envelope. */
  async append<E extends RealtimeLoggedEvent>(
    userId: string,
    event: E,
    data: RealtimePayloads[E],
    at: Date = new Date(),
  ): Promise<RealtimeEnvelope<E>> {
    const iso = at.toISOString();
    const id = await this.redis.client.eval(
      APPEND_SCRIPT,
      2,
      seqKey(userId),
      logKey(userId),
      event,
      JSON.stringify(data),
      iso,
      REALTIME_LOG_MAX_EVENTS,
      REALTIME_LOG_TTL_SECONDS,
    );
    return { id: Number(id), event, data, at: iso };
  }

  /** Events after `lastEventId`, in order; `reset` when some of them are no longer kept. */
  async since(userId: string, lastEventId: number | undefined): Promise<ReplayResult> {
    const [[, seq], [, first]] = (await this.redis.client
      .multi()
      .get(seqKey(userId))
      .xrange(logKey(userId), '-', '+', 'COUNT', 1)
      .exec()) as [[Error | null, string | null], [Error | null, StreamEntry[]]];
    const latest = seq === null ? 0 : Number(seq);
    const oldest = first.length > 0 ? Number(first[0][0].split('-')[0]) : null;

    const plan = planReplay({ lastEventId, latest, oldest });
    if (plan.kind === 'reset') return { kind: 'reset', latestEventId: latest };
    if (plan.kind === 'none') return { kind: 'events', events: [], latestEventId: latest };
    const entries = (await this.redis.client.xrange(
      logKey(userId),
      `${plan.from}-0`,
      '+',
    )) as StreamEntry[];
    const events = decodeEntries(entries);
    // Trimmed between the two reads: the next event is gone.
    if (events[0]?.id !== plan.from) return { kind: 'reset', latestEventId: latest };
    return {
      kind: 'events',
      events,
      latestEventId: Math.max(latest, events.at(-1)?.id ?? 0),
    };
  }
}
