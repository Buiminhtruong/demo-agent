import { Logger, type INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Redis } from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';
import type { RedisService } from '../common/redis/redis.service';

/** Channel prefix of the Socket.IO adapter in Redis. */
export const REALTIME_ADAPTER_KEY = 'shisetsu-rt';

/**
 * The Redis adapter never awaits its `publish` calls (emit, disconnectSockets...): with Redis down
 * the rejected promise would be unhandled and could stop the process. This view of the client
 * catches each rejected publish, reports it and resolves to 0 receivers; the rest is unchanged.
 */
export function withSafePublish(redis: Redis, onError: (err: unknown) => void): Redis {
  const publish = (channel: string, message: string): Promise<number> =>
    redis.publish(channel, message).catch((err: unknown) => {
      onError(err);
      return 0;
    });
  return new Proxy(redis, {
    get(target, prop) {
      if (prop === 'publish') return publish;
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** Logs a failed publish at most this often (Redis down → one warning, not one per event). */
const PUBLISH_ERROR_LOG_INTERVAL_MS = 30_000;

/**
 * Socket.IO server with the Redis adapter: an emit or disconnect on one server instance reaches
 * the sockets connected to every other instance. CORS = the API's CORS_ORIGINS.
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly log = new Logger(RedisIoAdapter.name);
  private lastPublishErrorLog = 0;

  constructor(
    app: INestApplicationContext,
    private readonly redis: RedisService,
    private readonly corsOrigins: string[],
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, {
      ...options,
      cors: { origin: this.corsOrigins },
    }) as Server;
    const pub = withSafePublish(this.redis.pub, (err) => this.publishFailed(err));
    server.adapter(createAdapter(pub, this.redis.sub, { key: REALTIME_ADAPTER_KEY }));
    return server;
  }

  /** Local sockets were still served; other instances missed this message. */
  private publishFailed(err: unknown): void {
    const now = Date.now();
    if (now - this.lastPublishErrorLog < PUBLISH_ERROR_LOG_INTERVAL_MS) return;
    this.lastPublishErrorLog = now;
    // Only the error class or code: messages can contain the host.
    const code =
      (err as { code?: string } | null)?.code ?? (err as Error | null)?.name ?? 'unknown';
    this.log.warn(`Realtime publish to Redis failed (${code})`);
  }
}
