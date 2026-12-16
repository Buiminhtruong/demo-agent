import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/** Token DI để lấy cấu hình đã kiểm. */
export const APP_CONFIG = Symbol('APP_CONFIG');

/** Giá trị mặc định cho máy dev (khớp docker-compose.yml). */
export const DEFAULT_DATABASE_URL = 'postgresql://shisetsu:shisetsu@localhost:5433/shisetsu';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, 'must start with postgresql://')
    .default(DEFAULT_DATABASE_URL),
  CORS_ORIGINS: z.string().default('http://localhost:8081'),
});

export interface AppConfig {
  port: number;
  databaseUrl: string;
  corsOrigins: string[];
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment variables — ${issues}`);
  }
  const { PORT, DATABASE_URL, CORS_ORIGINS } = parsed.data;
  return {
    port: PORT,
    databaseUrl: DATABASE_URL,
    corsOrigins: CORS_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  };
}

/** Nạp backend/.env nếu có (không bắt buộc). Biến đã có trong môi trường được giữ nguyên. */
export function loadEnvFileIfPresent(dir: string = process.cwd()): void {
  const file = join(dir, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}
