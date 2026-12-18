import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { loadConfig, type AppConfig } from '../common/config/app-config';
import {
  Auth0PasswordManager,
  auth0UserQuery,
  isPasswordRejection,
  PasswordTooWeakError,
  TOKEN_REFRESH_MARGIN_MS,
} from './password-manager';
import { AUTH0_TIMEOUT_MS } from './password-verifier';

const PASSWORD = 'N3w-Secret-Pa55!';
const SECRET = 'client-secret-value';
const MGMT_TOKEN = 'mgmt-access-token';

const config: AppConfig = loadConfig({
  AUTH0_DOMAIN: 'tenant.jp.auth0.com',
  AUTH0_CLIENT_ID: 'client-id',
  AUTH0_CLIENT_SECRET: SECRET,
  AUTH0_CONNECTION: 'shisetsu-users',
});

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

type Call = { url: string; init: RequestInit };

/**
 * Fake Auth0: answers /oauth/token, user search and PATCH. Each handler can be replaced to
 * return another response or throw.
 */
function fakeAuth0() {
  const calls: Call[] = [];
  const handlers = {
    token: (): Response | Error => json(200, { access_token: MGMT_TOKEN, expires_in: 86400 }),
    search: (): Response | Error =>
      json(200, [
        {
          user_id: 'auth0|abc/123',
          username: 't-hq-01',
          identities: [{ connection: 'shisetsu-users' }],
        },
      ]),
    patch: (): Response | Error => json(200, { user_id: 'auth0|abc/123' }),
  };
  const fetchFn = jest.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    const u = new URL(url);
    const pick =
      u.pathname === '/oauth/token'
        ? handlers.token
        : u.pathname === '/api/v2/users'
          ? handlers.search
          : handlers.patch;
    const res = pick();
    if (res instanceof Error) throw res;
    return res;
  });
  const manager = new Auth0PasswordManager(config, fetchFn as unknown as typeof fetch);
  return { manager, calls, handlers, fetchFn };
}

const input = { employeeCode: 'T-HQ-01', password: PASSWORD };

describe('Auth0PasswordManager', () => {
  let logSpies: jest.SpyInstance[];

  beforeEach(() => {
    logSpies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined),
    );
  });

  afterEach(() => {
    // No logger call may ever contain the password, the client secret or a token.
    for (const spy of logSpies) {
      for (const call of spy.mock.calls) {
        const text = JSON.stringify(call);
        expect(text).not.toContain(PASSWORD);
        expect(text).not.toContain(SECRET);
        expect(text).not.toContain(MGMT_TOKEN);
      }
    }
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('gets a Management API token by client credentials', async () => {
    const t = fakeAuth0();
    await t.manager.setPassword(input);
    const { url, init } = t.calls[0];
    expect(url).toBe('https://tenant.jp.auth0.com/oauth/token');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      grant_type: 'client_credentials',
      client_id: 'client-id',
      client_secret: SECRET,
      audience: 'https://tenant.jp.auth0.com/api/v2/',
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('finds the user by lowercase username in the configured connection', async () => {
    const t = fakeAuth0();
    await t.manager.setPassword(input);
    const { url, init } = t.calls[1];
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe('https://tenant.jp.auth0.com/api/v2/users');
    expect(u.searchParams.get('q')).toBe(
      'username:"t-hq-01" AND identities.connection:"shisetsu-users"',
    );
    expect(u.searchParams.get('search_engine')).toBe('v3');
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${MGMT_TOKEN}`);
  });

  it('patches the password with the connection on the encoded user id', async () => {
    const t = fakeAuth0();
    await t.manager.setPassword(input);
    const { url, init } = t.calls[2];
    expect(url).toBe('https://tenant.jp.auth0.com/api/v2/users/auth0%7Cabc%2F123');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body as string)).toEqual({
      password: PASSWORD,
      connection: 'shisetsu-users',
    });
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${MGMT_TOKEN}`);
    expect(t.calls).toHaveLength(3);
  });

  it('reuses the token until 60 seconds before it expires', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-18T00:00:00Z') });
    const t = fakeAuth0();
    t.handlers.token = () => json(200, { access_token: MGMT_TOKEN, expires_in: 3600 });
    await t.manager.setPassword(input);
    jest.setSystemTime(new Date(Date.parse('2026-12-18T01:00:00Z') - TOKEN_REFRESH_MARGIN_MS - 1));
    await t.manager.setPassword(input);
    const tokenCalls = () => t.calls.filter((c) => c.url.endsWith('/oauth/token')).length;
    expect(tokenCalls()).toBe(1);
    jest.setSystemTime(new Date(Date.parse('2026-12-18T01:00:00Z') - TOKEN_REFRESH_MARGIN_MS));
    await t.manager.setPassword(input);
    expect(tokenCalls()).toBe(2);
    expect(TOKEN_REFRESH_MARGIN_MS).toBe(60_000);
  });

  it('drops the cached token after a 401 so the next call gets a new one', async () => {
    const t = fakeAuth0();
    t.handlers.patch = () => json(401, { statusCode: 401, error: 'Unauthorized' });
    await expect(t.manager.setPassword(input)).rejects.toBeInstanceOf(ServiceUnavailableException);
    t.handlers.patch = () => json(200, {});
    await t.manager.setPassword(input);
    expect(t.calls.filter((c) => c.url.endsWith('/oauth/token'))).toHaveLength(2);
  });

  it.each([
    'PasswordStrengthError: Password is too weak',
    'PasswordHistoryError: Password has previously been used',
    'PasswordDictionaryError: Password is too common',
    'PasswordNoUserInfoError: Password is based on user information',
  ])('400 "%s" → PasswordTooWeakError', async (message) => {
    const t = fakeAuth0();
    t.handlers.patch = () => json(400, { statusCode: 400, error: 'Bad Request', message });
    await expect(t.manager.setPassword(input)).rejects.toBeInstanceOf(PasswordTooWeakError);
  });

  it.each([
    ['5xx on PATCH', 'patch', () => json(503, { message: 'down' })],
    ['other 400 on PATCH', 'patch', () => json(400, { message: 'Payload validation error' })],
    ['403 (missing scope) on PATCH', 'patch', () => json(403, { message: 'Insufficient scope' })],
    ['network error on PATCH', 'patch', () => new TypeError('fetch failed')],
    ['timeout on search', 'search', () => new DOMException('timeout', 'TimeoutError')],
    ['5xx on search', 'search', () => json(500, {})],
    ['user not found', 'search', () => json(200, [])],
    [
      'user only in another connection',
      'search',
      () => json(200, [{ user_id: 'auth0|x', identities: [{ connection: 'other' }] }]),
    ],
    ['token refused', 'token', () => json(401, { error: 'access_denied' })],
    ['token without access_token', 'token', () => json(200, { expires_in: 10 })],
    ['network error on token', 'token', () => new TypeError('fetch failed')],
  ] as const)('%s → 503', async (_label, step, response) => {
    const t = fakeAuth0();
    t.handlers[step] = response;
    await expect(t.manager.setPassword(input)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('Auth0 not configured → 503 without calling fetch', async () => {
    const fetchFn = jest.fn();
    const manager = new Auth0PasswordManager(loadConfig({}), fetchFn as unknown as typeof fetch);
    await expect(manager.setPassword(input)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('uses the shared 10-second timeout', () => {
    expect(AUTH0_TIMEOUT_MS).toBe(10_000);
  });
});

describe('auth0UserQuery', () => {
  it('escapes double quotes and backslashes', () => {
    expect(auth0UserQuery('a"b\\c', 'con"n')).toBe(
      'username:"a\\"b\\\\c" AND identities.connection:"con\\"n"',
    );
  });

  it('lowercases and trims the employee code', () => {
    expect(auth0UserQuery(' T-STAFF-01 ', 'db')).toBe(
      'username:"t-staff-01" AND identities.connection:"db"',
    );
  });
});

describe('isPasswordRejection', () => {
  it('ignores other 400 messages', () => {
    expect(isPasswordRejection('Payload validation error')).toBe(false);
    expect(isPasswordRejection('')).toBe(false);
  });
});
