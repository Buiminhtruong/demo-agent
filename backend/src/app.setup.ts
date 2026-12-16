import { INestApplication } from '@nestjs/common';
import { AppConfig } from './common/config/app-config';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';

/** Cấu hình dùng chung cho main.ts và test e2e. */
export function configureApp(app: INestApplication, config: AppConfig): void {
  app.enableCors({ origin: config.corsOrigins });
  app.useGlobalFilters(new HttpExceptionFilter());
}
