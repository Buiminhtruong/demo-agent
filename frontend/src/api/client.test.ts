import { ERROR_CODES } from '@shisetsu/shared';
import { ApiRequestError, getHealth } from './client';

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('getHealth', () => {
  const originalFetch = global.fetch;
  const originalUrl = process.env.EXPO_PUBLIC_API_URL;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    delete process.env.EXPO_PUBLIC_API_URL;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
    else process.env.EXPO_PUBLIC_API_URL = originalUrl;
  });

  it('200 → trả nguyên body', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { status: 'ok', db: 'up' }));

    await expect(getHealth()).resolves.toEqual({ status: 'ok', db: 'up' });
  });

  it('chưa đặt EXPO_PUBLIC_API_URL → gọi http://localhost:3000/health', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { status: 'ok', db: 'up' }));

    await getHealth();

    expect(fetchMock).toHaveBeenCalledWith('http://localhost:3000/health', expect.any(Object));
  });

  it('có EXPO_PUBLIC_API_URL (kèm / cuối) → gọi đúng địa chỉ đó', async () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://10.0.2.2:3000/';
    fetchMock.mockResolvedValue(jsonResponse(200, { status: 'ok', db: 'up' }));

    await getHealth();

    expect(fetchMock).toHaveBeenCalledWith('http://10.0.2.2:3000/health', expect.any(Object));
  });

  it('503 có {code} → ném ApiRequestError code SERVICE_UNAVAILABLE', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(503, { code: 'SERVICE_UNAVAILABLE', message: 'Database unavailable' }),
    );

    const err = await getHealth().catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ code: ERROR_CODES.SERVICE_UNAVAILABLE, status: 503 });
  });

  it('fetch ném lỗi mạng → code SERVICE_UNAVAILABLE', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));

    const err = await getHealth().catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ code: ERROR_CODES.SERVICE_UNAVAILABLE });
  });

  it('500 body không phải JSON → code INTERNAL', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    } as unknown as Response);

    const err = await getHealth().catch((e: unknown) => e);

    expect(err).toMatchObject({ code: ERROR_CODES.INTERNAL, status: 500 });
  });

  it('lỗi có code lạ → đoán code theo mã HTTP (404 → NOT_FOUND)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(404, { code: 'KHONG_RO', message: 'x' }));

    const err = await getHealth().catch((e: unknown) => e);

    expect(err).toMatchObject({ code: ERROR_CODES.NOT_FOUND, status: 404 });
  });

  it('máy chủ không trả lời quá thời gian chờ → code SERVICE_UNAVAILABLE', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
          }),
      );

      const pending = getHealth().catch((e: unknown) => e);
      jest.advanceTimersByTime(10_000);
      const err = await pending;

      expect(err).toBeInstanceOf(ApiRequestError);
      expect(err).toMatchObject({ code: ERROR_CODES.SERVICE_UNAVAILABLE });
    } finally {
      jest.useRealTimers();
    }
  });

  it('máy chủ trả header rồi treo phần body quá thời gian chờ → code SERVICE_UNAVAILABLE', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        async (_url: string, init: RequestInit) =>
          ({
            ok: true,
            status: 200,
            json: () =>
              new Promise((_resolve, reject) => {
                init.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
              }),
          }) as unknown as Response,
      );

      const pending = getHealth().catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(10_000);
      const err = await pending;

      expect(err).toBeInstanceOf(ApiRequestError);
      expect(err).toMatchObject({ code: ERROR_CODES.SERVICE_UNAVAILABLE });
    } finally {
      jest.useRealTimers();
    }
  });
});
