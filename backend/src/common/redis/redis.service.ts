import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { APP_CONFIG, type AppConfig } from '../config/app-config';

/** Logs a connection error at most this often per client (Redis down → one error per retry). */
const ERROR_LOG_INTERVAL_MS = 30_000;

/**
 * Redis connections: `client` for commands, `pub` / `sub` for the Socket.IO adapter (a
 * subscribed connection cannot run other commands). All are closed on application shutdown,
 * after the WebSocket server has been closed.
 */
@Injectable()
export class RedisService implements OnApplicationShutdown {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis;
  readonly pub: Redis;
  readonly sub: Redis;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    // lazyConnect: nothing is opened until the first command (a module compiled only for its
    // services, e.g. in tests, leaves no connection behind).
    this.client = this.watch(
      new Redis(config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 }),
      'client',
    );
    this.pub = this.watch(this.client.duplicate(), 'pub');
    this.sub = this.watch(this.client.duplicate(), 'sub');
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled(
      [this.client, this.pub, this.sub].map((c) =>
        // A never-opened (lazy) connection has nothing to quit.
        c.status === 'wait' ? c.disconnect() : c.quit(),
      ),
    );
  }

  /** ioredis retries by itself; without a listener an error would be printed as unhandled. */
  private watch(redis: Redis, name: string): Redis {
    let lastLogged = 0;
    redis.on('error', (err: Error) => {
      const now = Date.now();
      if (now - lastLogged < ERROR_LOG_INTERVAL_MS) return;
      lastLogged = now;
      // Only the error class and code: messages can contain the host.
      const code = (err as Error & { code?: string }).code ?? err.name;
      this.logger.warn(`Redis ${name} connection error (${code})`);
    });
    return redis;
  }
}
