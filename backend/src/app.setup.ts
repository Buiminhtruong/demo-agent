import { INestApplication } from '@nestjs/common';
import { AppConfig } from './common/config/app-config';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { RedisService } from './common/redis/redis.service';
import { RedisIoAdapter } from './realtime/redis-io.adapter';

/** Cấu hình dùng chung cho main.ts và test e2e. */
export function configureApp(app: INestApplication, config: AppConfig): void {
  app.enableCors({ origin: config.corsOrigins });
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useWebSocketAdapter(new RedisIoAdapter(app, app.get(RedisService), config.corsOrigins));
}
