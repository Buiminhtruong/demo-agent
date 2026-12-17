import { loadConfig } from './app-config';

const AUTH0_ENV = {
  AUTH0_DOMAIN: 'tenant.jp.auth0.com',
  AUTH0_CLIENT_ID: 'client-id',
  AUTH0_CLIENT_SECRET: 'client-secret',
};

describe('loadConfig', () => {
  it('uses dev defaults when variables are missing', () => {
    expect(loadConfig({})).toEqual({
      port: 3000,
      databaseUrl: 'postgresql://shisetsu:shisetsu@localhost:5433/shisetsu',
      corsOrigins: ['http://localhost:8081'],
      auth0: null,
      sessionTtlDays: 30,
    });
  });

  it('reads PORT, DATABASE_URL, CORS_ORIGINS (comma-separated origins)', () => {
    const config = loadConfig({
      PORT: '4000',
      DATABASE_URL: 'postgresql://u:p@db:5432/x',
      CORS_ORIGINS: 'http://localhost:8081, http://localhost:19006',
    });
    expect(config).toMatchObject({
      port: 4000,
      databaseUrl: 'postgresql://u:p@db:5432/x',
      corsOrigins: ['http://localhost:8081', 'http://localhost:19006'],
    });
  });

  it('rejects an invalid PORT', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ PORT: '70000' })).toThrow(/PORT/);
  });

  it('rejects a DATABASE_URL that is not postgresql://', () => {
    expect(() => loadConfig({ DATABASE_URL: 'mysql://x' })).toThrow(/DATABASE_URL/);
  });

  describe('Auth0', () => {
    it('builds the Auth0 config with the default connection', () => {
      expect(loadConfig(AUTH0_ENV).auth0).toEqual({
        domain: 'tenant.jp.auth0.com',
        clientId: 'client-id',
        clientSecret: 'client-secret',
        connection: 'shisetsu-users',
      });
    });

    it('uses AUTH0_CONNECTION when set', () => {
      expect(loadConfig({ ...AUTH0_ENV, AUTH0_CONNECTION: 'other-db' }).auth0?.connection).toBe(
        'other-db',
      );
    });

    it.each(['AUTH0_DOMAIN', 'AUTH0_CLIENT_ID', 'AUTH0_CLIENT_SECRET'])(
      'is null when %s is missing or empty',
      (key) => {
        expect(loadConfig({ ...AUTH0_ENV, [key]: undefined }).auth0).toBeNull();
        expect(loadConfig({ ...AUTH0_ENV, [key]: '  ' }).auth0).toBeNull();
      },
    );

    it('drops an https:// scheme and trailing slash from AUTH0_DOMAIN', () => {
      expect(
        loadConfig({ ...AUTH0_ENV, AUTH0_DOMAIN: 'https://tenant.jp.auth0.com/' }).auth0?.domain,
      ).toBe('tenant.jp.auth0.com');
    });

    it('rejects an AUTH0_DOMAIN with a path, without echoing values', () => {
      let message = '';
      try {
        loadConfig({ ...AUTH0_ENV, AUTH0_DOMAIN: 'x.auth0.com/path' });
      } catch (err) {
        message = String(err);
      }
      expect(message).toMatch(/AUTH0_DOMAIN/);
      expect(message).not.toContain('x.auth0.com');
      expect(message).not.toContain('client-secret');
    });
  });

  describe('SESSION_TTL_DAYS', () => {
    it('accepts the bounds 1 and 365', () => {
      expect(loadConfig({ SESSION_TTL_DAYS: '1' }).sessionTtlDays).toBe(1);
      expect(loadConfig({ SESSION_TTL_DAYS: '365' }).sessionTtlDays).toBe(365);
    });

    it.each(['0', '366', '1.5', 'abc', '-3'])('rejects %s', (value) => {
      expect(() => loadConfig({ SESSION_TTL_DAYS: value })).toThrow(/SESSION_TTL_DAYS/);
    });
  });
});
