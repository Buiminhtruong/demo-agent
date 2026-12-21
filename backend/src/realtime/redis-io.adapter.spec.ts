import type { Redis } from 'ioredis';
import { withSafePublish } from './redis-io.adapter';

class FakeRedis {
  status = 'ready';
  publish = jest.fn<Promise<number>, [string, string]>(async () => 2);
  numsub(): string {
    return this.status;
  }
}

describe('withSafePublish', () => {
  it('passes a successful publish through', async () => {
    const fake = new FakeRedis();
    const onError = jest.fn();
    const safe = withSafePublish(fake as unknown as Redis, onError);
    await expect(safe.publish('ch', 'msg')).resolves.toBe(2);
    expect(fake.publish).toHaveBeenCalledWith('ch', 'msg');
    expect(onError).not.toHaveBeenCalled();
  });

  it('a rejected publish (Redis down) is caught and reported, never left unhandled', async () => {
    const fake = new FakeRedis();
    const error = new Error('redis down');
    fake.publish.mockRejectedValueOnce(error);
    const onError = jest.fn();
    const unhandled: unknown[] = [];
    const listener = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', listener);
    try {
      const safe = withSafePublish(fake as unknown as Redis, onError);
      // Like the Socket.IO adapter: the returned promise is not awaited.
      void safe.publish('ch', 'msg');
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      process.off('unhandledRejection', listener);
    }
    expect(onError).toHaveBeenCalledWith(error);
    expect(unhandled).toEqual([]);
  });

  it('a rejected publish resolves to 0 receivers', async () => {
    const fake = new FakeRedis();
    fake.publish.mockRejectedValueOnce(new Error('redis down'));
    const safe = withSafePublish(fake as unknown as Redis, jest.fn());
    await expect(safe.publish('ch', 'msg')).resolves.toBe(0);
  });

  it('other members keep working on the real client', () => {
    const fake = new FakeRedis();
    const safe = withSafePublish(fake as unknown as Redis, jest.fn()) as unknown as FakeRedis;
    expect(safe.status).toBe('ready');
    expect(safe.numsub()).toBe('ready');
  });
});
