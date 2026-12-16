import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { testDatabaseUrl } from './test-database-url';

/** Áp migration vào DB test trước khi chạy e2e (không bao giờ đụng DB dev). */
export default function globalSetup(): void {
  const url = testDatabaseUrl();
  const prismaCli = require.resolve('prisma/build/index.js');
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: join(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'inherit',
  });
}
