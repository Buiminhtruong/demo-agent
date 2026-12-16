// Chạy Prisma CLI với DATABASE_URL mặc định cho dev khi chưa có biến môi trường / backend/.env.
// Dùng: node scripts/prisma.mjs migrate dev
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import process from 'node:process';

// Khớp DEFAULT_DATABASE_URL trong src/common/config/app-config.ts
const DEFAULT_DATABASE_URL = 'postgresql://shisetsu:shisetsu@localhost:5433/shisetsu';

if (existsSync('.env')) process.loadEnvFile('.env');
process.env.DATABASE_URL ??= DEFAULT_DATABASE_URL;

const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js');
const result = spawnSync(process.execPath, [prismaCli, ...process.argv.slice(2)], {
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
