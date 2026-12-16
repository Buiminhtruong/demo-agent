import { existsSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULT_TEST_DATABASE_URL = 'postgresql://shisetsu:shisetsu@localhost:5433/shisetsu_test';

/** URL DB test: biến TEST_DATABASE_URL (shell hoặc backend/.env.test) hoặc mặc định. */
export function testDatabaseUrl(): string {
  const envFile = join(__dirname, '..', '.env.test');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  return process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL;
}
