import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Server, ServerOptions } from 'socket.io';
import type { RedisService } from '../common/redis/redis.service';

/** Channel prefix of the Socket.IO adapter in Redis. */
export const REALTIME_ADAPTER_KEY = 'shisetsu-rt';

/**
 * Socket.IO server with the Redis adapter: an emit or disconnect on one server instance reaches
 * the sockets connected to every other instance. CORS = the API's CORS_ORIGINS.
 */
export class RedisIoAdapter extends IoAdapter {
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
    server.adapter(createAdapter(this.redis.pub, this.redis.sub, { key: REALTIME_ADAPTER_KEY }));
    return server;
  }
}
