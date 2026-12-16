import { existsSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULT_TEST_DATABASE_URL = 'postgresql://shisetsu:shisetsu@localhost:5433/shisetsu_test';

/** Từ chối URL mà tên DB không kết thúc bằng `_test` (e2e xoá dữ liệu, không được chạm DB dev). */
export function assertTestDatabaseUrl(url: string): string {
  let dbName = '';
  try {
    dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  } catch {
    // URL không đọc được: coi như không an toàn (không in URL ra vì có thể chứa mật khẩu).
  }
  if (!dbName.endsWith('_test')) {
    throw new Error(
      'e2e từ chối chạy: tên database test phải kết thúc bằng "_test" ' +
        '(kiểm tra TEST_DATABASE_URL hoặc backend/.env.test).',
    );
  }
  return url;
}

/** URL DB test: biến TEST_DATABASE_URL (shell hoặc backend/.env.test) hoặc mặc định. */
export function testDatabaseUrl(): string {
  const envFile = join(__dirname, '..', '.env.test');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  return assertTestDatabaseUrl(process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL);
}
