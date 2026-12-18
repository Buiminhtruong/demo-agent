import { Redis } from 'ioredis';

const DEFAULT_TEST_REDIS_URL = 'redis://localhost:6379/15';

/** Refuses a URL without an explicit database index other than 0 (0 is the dev default). */
export function assertTestRedisUrl(url: string): string {
  const match = /\/(\d{1,2})\/?$/.exec(url.replace(/^rediss?:\/\/[^/]*/i, ''));
  if (!match || Number(match[1]) === 0) {
    throw new Error(
      'e2e refuses to run: the test Redis URL must name a database index other than 0 ' +
        '(check TEST_REDIS_URL).',
    );
  }
  return url;
}

/** Test Redis URL: TEST_REDIS_URL (shell or backend/.env.test) or the default (db 15). */
export function testRedisUrl(): string {
  return assertTestRedisUrl(process.env.TEST_REDIS_URL ?? DEFAULT_TEST_REDIS_URL);
}

/** Deletes the realtime keys (`rt:*`) of the test Redis database only. */
export async function clearRealtimeKeys(): Promise<void> {
  const redis = new Redis(testRedisUrl(), { lazyConnect: true });
  try {
    await redis.connect();
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', 'rt:*', 'COUNT', 500);
      cursor = next;
      if (keys.length > 0) await redis.del(...keys);
    } while (cursor !== '0');
  } finally {
    redis.disconnect();
  }
}
