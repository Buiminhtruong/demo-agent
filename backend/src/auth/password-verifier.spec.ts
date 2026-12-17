import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { loadConfig, type AppConfig } from '../common/config/app-config';
import {
  Auth0PasswordVerifier,
  AUTH0_TIMEOUT_MS,
  mapAuth0Error,
  PASSWORD_REALM_GRANT,
} from './password-verifier';

const PASSWORD = 'S3cret-Pa55-word!';
const SECRET = 'client-secret-value';

const config: AppConfig = loadConfig({
  AUTH0_DOMAIN: 'tenant.jp.auth0.com',
  AUTH0_CLIENT_ID: 'client-id',
  AUTH0_CLIENT_SECRET: SECRET,
  AUTH0_CONNECTION: 'shisetsu-users',
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Auth0PasswordVerifier', () => {
  let logSpies: jest.SpyInstance[];

  beforeEach(() => {
    logSpies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined),
    );
  });

  afterEach(() => {
    // No logger call may ever contain the password or the client secret.
    for (const spy of logSpies) {
      for (const call of spy.mock.calls) {
        const text = JSON.stringify(call);
        expect(text).not.toContain(PASSWORD);
        expect(text).not.toContain(SECRET);
      }
    }
    jest.restoreAllMocks();
  });

  function verifierWith(response: Response | Error, cfg: AppConfig = config) {
    const fetchFn = jest.fn(async () => {
      if (response instanceof Error) throw response;
      return response;
    });
    const verifier = new Auth0PasswordVerifier(cfg, fetchFn as unknown as typeof fetch);
    return { verifier, fetchFn };
  }

  const input = { username: 'T-HQ-01', password: PASSWORD, ip: '203.0.113.7' };

  it('posts the password-realm grant with a lowercased username and the forwarded IP', async () => {
    const { verifier, fetchFn } = verifierWith(
      jsonResponse(200, { access_token: 'at', id_token: 'it', token_type: 'Bearer' }),
    );
    await expect(verifier.verify(input)).resolves.toBe('ok');

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://tenant.jp.auth0.com/oauth/token');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'content-type': 'application/json',
      'auth0-forwarded-for': '203.0.113.7',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      grant_type: PASSWORD_REALM_GRANT,
      realm: 'shisetsu-users',
      username: 't-hq-01',
      password: PASSWORD,
      client_id: 'client-id',
      client_secret: SECRET,
      scope: 'openid',
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('omits auth0-forwarded-for when the IP is unknown', async () => {
    const { verifier, fetchFn } = verifierWith(jsonResponse(200, {}));
    await verifier.verify({ ...input, ip: null });
    const init = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.headers).toEqual({ 'content-type': 'application/json' });
  });

  it('uses a 10 second timeout', () => {
    expect(AUTH0_TIMEOUT_MS).toBe(10_000);
  });

  it.each([
    [403, { error: 'invalid_grant', error_description: 'Wrong email or password.' }, 'invalid'],
    [429, { error: 'too_many_attempts', error_description: 'Your account has been blocked' }, 'too_many_attempts'],
    [401, { error: 'too_many_attempts' }, 'too_many_attempts'],
    [403, { error: 'mfa_required', mfa_token: 'tok' }, 'mfa_required'],
    [401, { error: 'unauthorized', error_description: 'user is blocked' }, 'too_many_attempts'],
    [403, { error: 'access_denied', error_description: 'User is blocked' }, 'too_many_attempts'],
    [403, { error: 'unauthorized_client', error_description: 'blocked user' }, 'too_many_attempts'],
  ])('maps HTTP %i %j → %s', async (status, body, expected) => {
    const { verifier } = verifierWith(jsonResponse(status, body));
    await expect(verifier.verify(input)).resolves.toBe(expected);
  });

  it.each([
    ['HTTP 500', jsonResponse(500, { error: 'server_error' })],
    ['HTTP 503 without body', new Response(null, { status: 503 })],
    ['HTTP 429 rate limit (not a brute-force block)', jsonResponse(429, { error: 'too_many_requests' })],
    ['unknown 403 error', jsonResponse(403, { error: 'unauthorized_client', error_description: 'Grant type not allowed' })],
    ['403 with non-JSON body', new Response('<html>', { status: 403 })],
    ['network error', new TypeError('fetch failed')],
    ['timeout', new DOMException('The operation was aborted due to timeout', 'TimeoutError')],
  ])('%s → ServiceUnavailableException', async (_label, response) => {
    const { verifier } = verifierWith(response);
    await expect(verifier.verify(input)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('throws ServiceUnavailableException without calling fetch when Auth0 is not configured', async () => {
    const { verifier, fetchFn } = verifierWith(jsonResponse(200, {}), loadConfig({}));
    await expect(verifier.verify(input)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('never logs the password, even when Auth0 echoes it back', async () => {
    const { verifier } = verifierWith(
      jsonResponse(400, { error: 'weird', error_description: `bad password ${PASSWORD}` }),
    );
    await expect(verifier.verify(input)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(logSpies.some((s) => s.mock.calls.length > 0)).toBe(true);
    // afterEach asserts that no logged text contains the password or the secret.
  });
});

describe('mapAuth0Error', () => {
  it('treats any 5xx as unknown, whatever the error code', () => {
    expect(mapAuth0Error(500, 'invalid_grant', '')).toBeNull();
  });

  it('access_denied without "blocked" is unknown', () => {
    expect(mapAuth0Error(403, 'access_denied', 'Unauthorized')).toBeNull();
  });
});
