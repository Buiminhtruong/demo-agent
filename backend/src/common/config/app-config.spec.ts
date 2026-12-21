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
      mail: {
        host: 'localhost',
        port: 1025,
        secure: false,
        auth: null,
        from: 'no-reply@shisetsu.local',
      },
      appWebUrl: 'http://localhost:8081',
      redisUrl: 'redis://localhost:6379',
    });
  });

  describe('REDIS_URL', () => {
    it.each([
      'redis://localhost:6379',
      'redis://cache:6380/15',
      'rediss://user:pass@cache.example.com:6380/0',
    ])('accepts %s', (value) => {
      expect(loadConfig({ REDIS_URL: value }).redisUrl).toBe(value);
    });

    it('empty → the dev default', () => {
      expect(loadConfig({ REDIS_URL: ' ' }).redisUrl).toBe('redis://localhost:6379');
    });

    it.each(['localhost:6379', 'http://cache:6379', 'redis://', 'redis://cache:6379/16'])(
      'rejects %s without echoing the value',
      (value) => {
        let message = '';
        try {
          loadConfig({ REDIS_URL: value });
        } catch (err) {
          message = String(err);
        }
        expect(message).toMatch(/REDIS_URL/);
        expect(message).not.toContain(value);
      },
    );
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

  describe('APP_WEB_URL', () => {
    it('drops a trailing slash', () => {
      expect(loadConfig({ APP_WEB_URL: 'https://app.example.co.jp/' }).appWebUrl).toBe(
        'https://app.example.co.jp',
      );
    });

    it('keeps a path prefix', () => {
      expect(loadConfig({ APP_WEB_URL: 'https://example.co.jp/talk' }).appWebUrl).toBe(
        'https://example.co.jp/talk',
      );
    });

    it('empty → the dev default', () => {
      expect(loadConfig({ APP_WEB_URL: ' ' }).appWebUrl).toBe('http://localhost:8081');
    });

    it.each([
      'app.example.co.jp',
      'ftp://app.example.co.jp',
      'https://x.jp/?a=1',
      'https://x.jp/#a',
    ])('rejects %s', (value) => {
      expect(() => loadConfig({ APP_WEB_URL: value })).toThrow(/APP_WEB_URL/);
    });
  });

  describe('mail (SMTP)', () => {
    const SES = {
      MAIL_SMTP_HOST: 'email-smtp.ap-northeast-1.amazonaws.com',
      MAIL_SMTP_PORT: '465',
      MAIL_SMTP_SECURE: 'true',
      MAIL_SMTP_USER: 'smtp-user',
      MAIL_SMTP_PASS: 'smtp-pass',
      MAIL_FROM: 'no-reply@example.co.jp',
    };

    it('reads every SMTP variable (SES style)', () => {
      expect(loadConfig(SES).mail).toEqual({
        host: 'email-smtp.ap-northeast-1.amazonaws.com',
        port: 465,
        secure: true,
        auth: { user: 'smtp-user', pass: 'smtp-pass' },
        from: 'no-reply@example.co.jp',
      });
    });

    it.each([
      ['true', true],
      ['TRUE', true],
      ['1', true],
      ['false', false],
      ['0', false],
      ['', false],
    ])('MAIL_SMTP_SECURE=%s → %s', (value, expected) => {
      expect(loadConfig({ MAIL_SMTP_SECURE: value }).mail.secure).toBe(expected);
    });

    it('empty values fall back to the defaults', () => {
      expect(
        loadConfig({ MAIL_SMTP_HOST: ' ', MAIL_SMTP_PORT: '', MAIL_FROM: '' }).mail,
      ).toMatchObject({
        host: 'localhost',
        port: 1025,
        from: 'no-reply@shisetsu.local',
      });
    });

    it.each([
      ['MAIL_SMTP_PORT', { MAIL_SMTP_PORT: '0' }],
      ['MAIL_SMTP_PORT', { MAIL_SMTP_PORT: '65536' }],
      ['MAIL_SMTP_PORT', { MAIL_SMTP_PORT: 'abc' }],
      ['MAIL_SMTP_SECURE', { MAIL_SMTP_SECURE: 'yes-please' }],
      ['MAIL_FROM', { MAIL_FROM: 'not-an-address' }],
    ])('rejects an invalid %s', (name, env) => {
      expect(() => loadConfig(env)).toThrow(new RegExp(name));
    });

    it.each([
      ['only the user', { MAIL_SMTP_USER: 'smtp-user' }],
      ['only the password', { MAIL_SMTP_PASS: 'smtp-pass' }],
    ])('rejects %s, naming both variables without echoing values', (_label, env) => {
      let message = '';
      try {
        loadConfig(env);
      } catch (err) {
        message = String(err);
      }
      expect(message).toMatch(/MAIL_SMTP_USER/);
      expect(message).toMatch(/MAIL_SMTP_PASS/);
      expect(message).not.toContain('smtp-user');
      expect(message).not.toContain('smtp-pass');
    });
  });
});
