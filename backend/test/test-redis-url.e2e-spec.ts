import { assertTestRedisUrl } from './test-redis-url';

describe('assertTestRedisUrl', () => {
  it.each(['redis://localhost:6379/15', 'redis://u:p@cache:6380/3/'])('accepts %s', (url) => {
    expect(assertTestRedisUrl(url)).toBe(url);
  });

  it.each(['redis://localhost:6379', 'redis://localhost:6379/0', 'redis://localhost:6379/'])(
    'refuses %s (dev database)',
    (url) => {
      expect(() => assertTestRedisUrl(url)).toThrow(/database index/);
    },
  );
});
