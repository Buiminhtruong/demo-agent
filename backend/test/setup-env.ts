import { testDatabaseUrl } from './test-database-url';
import { testRedisUrl } from './test-redis-url';

// App và PrismaClient trong e2e luôn trỏ vào DB test.
process.env.DATABASE_URL = testDatabaseUrl();
// Realtime uses a Redis database index of its own (default 15), never the dev one.
process.env.REDIS_URL = testRedisUrl();
