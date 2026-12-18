import { ERROR_CODES } from '@shisetsu/shared';
import {
  ApiRequestError,
  changePassword,
  confirmPasswordReset,
  getHealth,
  login,
  logout,
  requestPasswordReset,
  resendMfa,
  verifyMfa,
} from './client';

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

  it('200 returns the body as is', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { status: 'ok', db: 'up' }));

    await expect(getHealth()).resolves.toEqual({ status: 'ok', db: 'up' });
  });

  it('calls http://localhost:3000/health when EXPO_PUBLIC_API_URL is not set', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { status: 'ok', db: 'up' }));

    await getHealth();

    expect(fetchMock).toHaveBeenCalledWith('http://localhost:3000/health', expect.any(Object));
  });

  it('calls EXPO_PUBLIC_API_URL (trailing slash removed) when set', async () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://10.0.2.2:3000/';
    fetchMock.mockResolvedValue(jsonResponse(200, { status: 'ok', db: 'up' }));

    await getHealth();

    expect(fetchMock).toHaveBeenCalledWith('http://10.0.2.2:3000/health', expect.any(Object));
  });

  it('503 with {code} throws ApiRequestError SERVICE_UNAVAILABLE', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(503, { code: 'SERVICE_UNAVAILABLE', message: 'Database unavailable' }),
    );

    const err = await getHealth().catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ code: ERROR_CODES.SERVICE_UNAVAILABLE, status: 503 });
  });

  it('network failure throws SERVICE_UNAVAILABLE without status', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));

    const err = await getHealth().catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ code: ERROR_CODES.SERVICE_UNAVAILABLE });
  });

  it('500 with a non-JSON body throws INTERNAL', async () => {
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

  it('unknown error code falls back to the HTTP status (404 → NOT_FOUND)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(404, { code: 'KHONG_RO', message: 'x' }));

    const err = await getHealth().catch((e: unknown) => e);

    expect(err).toMatchObject({ code: ERROR_CODES.NOT_FOUND, status: 404 });
  });

  it('no response within the timeout throws SERVICE_UNAVAILABLE', async () => {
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

  it('body stalled past the timeout throws SERVICE_UNAVAILABLE', async () => {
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

describe('auth API', () => {
  const originalFetch = global.fetch;
  const originalUrl = process.env.EXPO_PUBLIC_API_URL;
  let fetchMock: jest.Mock;

  const session = {
    token: 'session-token',
    expiresAt: '2026-12-19T00:00:00.000Z',
    user: { id: 'u1', employeeCode: 'T-STAFF-01', name: 'Staff', displayName: null, role: 'staff' },
    passwordChangeRequired: false,
  };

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

  /** The only fetch call, with the JSON body parsed. */
  function sent(): {
    url: string;
    method?: string;
    headers: Record<string, string>;
    body: unknown;
  } {
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    return {
      url,
      method: init.method,
      headers: init.headers as Record<string, string>,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
    };
  }

  it('login posts the body as JSON to /auth/login and returns the session', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, session));

    const res = await login({
      employeeCode: 'T-STAFF-01',
      password: 'secret',
      device: 'Web',
      trustedDeviceToken: 'device-token',
    });

    expect(res).toEqual(session);
    const req = sent();
    expect(req.url).toBe('http://localhost:3000/auth/login');
    expect(req.method).toBe('POST');
    expect(req.headers['Content-Type']).toBe('application/json');
    expect(req.headers.Authorization).toBeUndefined();
    expect(req.body).toEqual({
      employeeCode: 'T-STAFF-01',
      password: 'secret',
      device: 'Web',
      trustedDeviceToken: 'device-token',
    });
  });

  it('login returns a two-step challenge as is', async () => {
    const challenge = {
      mfaRequired: true,
      challengeId: 'ch-1',
      maskedEmail: 'k***@example.com',
      expiresAt: '2026-12-18T01:10:00.000Z',
      resendAvailableAt: '2026-12-18T01:01:00.000Z',
    };
    fetchMock.mockResolvedValue(jsonResponse(200, challenge));

    await expect(login({ employeeCode: 'T-FAC-01', password: 'secret' })).resolves.toEqual(
      challenge,
    );
  });

  it('login 401 INVALID_CREDENTIALS throws ApiRequestError with that code', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(401, { code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' }),
    );

    const err = await login({ employeeCode: 'x', password: 'y' }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ code: ERROR_CODES.INVALID_CREDENTIALS, status: 401 });
  });

  it('login 403 ACCOUNT_LOCKED throws ApiRequestError with that code', async () => {
    fetchMock.mockResolvedValue(jsonResponse(403, { code: 'ACCOUNT_LOCKED', message: 'Locked' }));

    const err = await login({ employeeCode: 'x', password: 'y' }).catch((e: unknown) => e);

    expect(err).toMatchObject({ code: ERROR_CODES.ACCOUNT_LOCKED, status: 403 });
  });

  it('verifyMfa posts challengeId, code, rememberDevice and device to /auth/mfa/verify', async () => {
    const verified = { ...session, trustedDeviceToken: 'td', trustedDeviceExpiresAt: 'x' };
    fetchMock.mockResolvedValue(jsonResponse(200, verified));

    const res = await verifyMfa({
      challengeId: 'ch-1',
      code: '012345',
      rememberDevice: true,
      device: 'Web',
    });

    expect(res).toEqual(verified);
    const req = sent();
    expect(req.url).toBe('http://localhost:3000/auth/mfa/verify');
    expect(req.method).toBe('POST');
    expect(req.body).toEqual({
      challengeId: 'ch-1',
      code: '012345',
      rememberDevice: true,
      device: 'Web',
    });
  });

  it('verifyMfa 401 MFA_CODE_INVALID throws that code', async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { code: 'MFA_CODE_INVALID', message: 'x' }));

    const err = await verifyMfa({ challengeId: 'c', code: '000000' }).catch((e: unknown) => e);

    expect(err).toMatchObject({ code: ERROR_CODES.MFA_CODE_INVALID, status: 401 });
  });

  it('resendMfa posts the challengeId to /auth/mfa/resend', async () => {
    const challenge = {
      mfaRequired: true,
      challengeId: 'ch-1',
      maskedEmail: 'k***@example.com',
      expiresAt: '2026-12-18T01:11:00.000Z',
      resendAvailableAt: '2026-12-18T01:02:00.000Z',
    };
    fetchMock.mockResolvedValue(jsonResponse(200, challenge));

    await expect(resendMfa({ challengeId: 'ch-1' })).resolves.toEqual(challenge);
    const req = sent();
    expect(req.url).toBe('http://localhost:3000/auth/mfa/resend');
    expect(req.method).toBe('POST');
    expect(req.body).toEqual({ challengeId: 'ch-1' });
  });

  it('resendMfa 429 keeps the details (resendAvailableAt) on the error', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(429, {
        code: 'MFA_RESEND_TOO_SOON',
        message: 'x',
        details: { resendAvailableAt: '2026-12-18T01:01:00.000Z' },
      }),
    );

    const err = await resendMfa({ challengeId: 'c' }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({
      code: ERROR_CODES.MFA_RESEND_TOO_SOON,
      status: 429,
      details: { resendAvailableAt: '2026-12-18T01:01:00.000Z' },
    });
  });

  it('logout posts to /auth/logout with the Bearer token and accepts 204 without a body', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 204,
      json: async () => {
        throw new SyntaxError('Unexpected end of JSON input');
      },
    } as unknown as Response);

    await expect(logout('session-token')).resolves.toBeUndefined();
    const req = sent();
    expect(req.url).toBe('http://localhost:3000/auth/logout');
    expect(req.method).toBe('POST');
    expect(req.headers.Authorization).toBe('Bearer session-token');
  });

  it('logout 401 throws ApiRequestError UNAUTHORIZED', async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { code: 'UNAUTHORIZED', message: 'x' }));

    const err = await logout('old').catch((e: unknown) => e);

    expect(err).toMatchObject({ code: ERROR_CODES.UNAUTHORIZED, status: 401 });
  });
  const noContent = () =>
    ({
      ok: true,
      status: 204,
      json: async () => {
        throw new SyntaxError('Unexpected end of JSON input');
      },
    }) as unknown as Response;

  it('requestPasswordReset posts the employee code and device to /auth/password-reset/request', async () => {
    fetchMock.mockResolvedValue(jsonResponse(202, { accepted: true }));

    await expect(
      requestPasswordReset({ employeeCode: 'T-STAFF-01', device: 'Web' }),
    ).resolves.toEqual({ accepted: true });
    const req = sent();
    expect(req.url).toBe('http://localhost:3000/auth/password-reset/request');
    expect(req.method).toBe('POST');
    expect(req.headers.Authorization).toBeUndefined();
    expect(req.body).toEqual({ employeeCode: 'T-STAFF-01', device: 'Web' });
  });

  it('confirmPasswordReset posts token and new password, accepts 204 without a body', async () => {
    fetchMock.mockResolvedValue(noContent());

    await expect(
      confirmPasswordReset({ token: 'reset-token', newPassword: 'NewPass#1', device: 'Web' }),
    ).resolves.toBeUndefined();
    const req = sent();
    expect(req.url).toBe('http://localhost:3000/auth/password-reset/confirm');
    expect(req.method).toBe('POST');
    expect(req.headers.Authorization).toBeUndefined();
    expect(req.body).toEqual({ token: 'reset-token', newPassword: 'NewPass#1', device: 'Web' });
  });

  it('confirmPasswordReset 400 RESET_TOKEN_INVALID throws that code', async () => {
    fetchMock.mockResolvedValue(jsonResponse(400, { code: 'RESET_TOKEN_INVALID', message: 'x' }));

    const err = await confirmPasswordReset({ token: 't', newPassword: 'NewPass#1' }).catch(
      (e: unknown) => e,
    );

    expect(err).toMatchObject({ code: ERROR_CODES.RESET_TOKEN_INVALID, status: 400 });
  });

  it('changePassword posts both passwords with the Bearer token, accepts 204 without a body', async () => {
    fetchMock.mockResolvedValue(noContent());

    await expect(
      changePassword('session-token', {
        currentPassword: 'Temp#1234',
        newPassword: 'NewPass#1',
        device: 'Web',
      }),
    ).resolves.toBeUndefined();
    const req = sent();
    expect(req.url).toBe('http://localhost:3000/auth/password/change');
    expect(req.method).toBe('POST');
    expect(req.headers.Authorization).toBe('Bearer session-token');
    expect(req.body).toEqual({
      currentPassword: 'Temp#1234',
      newPassword: 'NewPass#1',
      device: 'Web',
    });
  });

  it('changePassword 400 CURRENT_PASSWORD_INVALID throws that code', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(400, { code: 'CURRENT_PASSWORD_INVALID', message: 'x' }),
    );

    const err = await changePassword('t', { currentPassword: 'a', newPassword: 'NewPass#1' }).catch(
      (e: unknown) => e,
    );

    expect(err).toMatchObject({ code: ERROR_CODES.CURRENT_PASSWORD_INVALID, status: 400 });
  });
});
