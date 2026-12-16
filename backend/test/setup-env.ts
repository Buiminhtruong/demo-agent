import { testDatabaseUrl } from './test-database-url';

// App và PrismaClient trong e2e luôn trỏ vào DB test.
process.env.DATABASE_URL = testDatabaseUrl();
