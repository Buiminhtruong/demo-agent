import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { APP_CONFIG, type AppConfig, type Auth0Config } from '../common/config/app-config';
import { AUTH0_TIMEOUT_MS, FETCH } from './password-verifier';

export interface SetPasswordInput {
  employeeCode: string;
  password: string;
}

/**
 * Sets a user's password at the identity provider (the backend never stores passwords).
 * Throws PasswordTooWeakError when the provider refuses the password itself, and
 * ServiceUnavailableException when it cannot do it (not configured, network, 5xx, user missing).
 */
export interface PasswordManager {
  setPassword(input: SetPasswordInput): Promise<void>;
}

export const PASSWORD_MANAGER = Symbol('PASSWORD_MANAGER');

/** The provider refused the password (strength, history, dictionary, user info). */
export class PasswordTooWeakError extends Error {
  constructor() {
    super('Password refused by the password policy');
    this.name = 'PasswordTooWeakError';
  }
}

/** A cached Management API token is renewed this long before it expires. */
export const TOKEN_REFRESH_MARGIN_MS = 60_000;

const UNAVAILABLE_MESSAGE = 'Authentication service unavailable';

/** Auth0 password policy errors (Management API 400 messages). */
const REJECTION = /Password(Strength|History|Dictionary|NoUserInfo)Error|password is too weak/i;

export function isPasswordRejection(message: string): boolean {
  return REJECTION.test(message);
}

const quote = (value: string): string => `"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`;

/** Lucene query of the user search: lowercase username inside one connection. */
export function auth0UserQuery(employeeCode: string, connection: string): string {
  const username = employeeCode.trim().toLowerCase();
  return `username:${quote(username)} AND identities.connection:${quote(connection)}`;
}

interface CachedToken {
  value: string;
  /** Epoch ms after which the token is fetched again. */
  renewAt: number;
}

interface Auth0User {
  user_id?: unknown;
  identities?: { connection?: unknown }[];
}

/**
 * Auth0 Management API: token by client credentials (same application as the login, which needs
 * a client grant with `read:users update:users`, see scripts/auth0-setup), then user search and
 * PATCH of the password. Never logs passwords, secrets or tokens.
 */
@Injectable()
export class Auth0PasswordManager implements PasswordManager {
  private readonly logger = new Logger(Auth0PasswordManager.name);
  private token: CachedToken | null = null;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(FETCH) private readonly fetchFn: typeof fetch,
  ) {}

  async setPassword({ employeeCode, password }: SetPasswordInput): Promise<void> {
    const auth0 = this.config.auth0;
    if (!auth0) {
      this.logger.warn(
        'Auth0 is not configured (AUTH0_DOMAIN / AUTH0_CLIENT_ID / AUTH0_CLIENT_SECRET)',
      );
      throw new ServiceUnavailableException(UNAVAILABLE_MESSAGE);
    }
    const token = await this.managementToken(auth0);
    const userId = await this.findUserId(auth0, token, employeeCode);

    const res = await this.call(
      `https://${auth0.domain}/api/v2/users/${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ password, connection: auth0.connection }),
      },
      'password update',
    );
    if (res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return;
    }
    const message = await this.errorMessageOf(res);
    if (res.status === 400 && isPasswordRejection(message)) throw new PasswordTooWeakError();
    this.fail(res, 'password update');
  }

  private async managementToken(auth0: Auth0Config): Promise<string> {
    if (this.token && Date.now() < this.token.renewAt) return this.token.value;
    const res = await this.call(
      `https://${auth0.domain}/oauth/token`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'client_credentials',
          client_id: auth0.clientId,
          client_secret: auth0.clientSecret,
          audience: `https://${auth0.domain}/api/v2/`,
        }),
      },
      'management token',
    );
    if (!res.ok) this.fail(res, 'management token');
    const body = (await this.readJson(res)) as { access_token?: unknown; expires_in?: unknown };
    if (typeof body?.access_token !== 'string' || !body.access_token) {
      this.logger.warn('Auth0 management token response without access_token');
      throw new ServiceUnavailableException(UNAVAILABLE_MESSAGE);
    }
    const seconds = typeof body.expires_in === 'number' ? body.expires_in : 0;
    this.token = {
      value: body.access_token,
      renewAt: Date.now() + seconds * 1000 - TOKEN_REFRESH_MARGIN_MS,
    };
    return body.access_token;
  }

  private async findUserId(auth0: Auth0Config, token: string, employeeCode: string) {
    const url = new URL(`https://${auth0.domain}/api/v2/users`);
    url.searchParams.set('q', auth0UserQuery(employeeCode, auth0.connection));
    url.searchParams.set('search_engine', 'v3');
    const res = await this.call(
      url.toString(),
      { method: 'GET', headers: { authorization: `Bearer ${token}` } },
      'user search',
    );
    if (!res.ok) this.fail(res, 'user search');
    const users = await this.readJson(res);
    const user = Array.isArray(users)
      ? (users as Auth0User[]).find(
          (u) =>
            typeof u?.user_id === 'string' &&
            u.identities?.some((i) => i?.connection === auth0.connection),
        )
      : undefined;
    if (!user) {
      this.logger.warn('Auth0 user not found for a password update');
      throw new ServiceUnavailableException(UNAVAILABLE_MESSAGE);
    }
    return user.user_id as string;
  }

  private async call(url: string, init: RequestInit, step: string): Promise<Response> {
    try {
      return await this.fetchFn(url, { ...init, signal: AbortSignal.timeout(AUTH0_TIMEOUT_MS) });
    } catch (err) {
      const kind = err instanceof Error ? err.name : 'unknown';
      this.logger.warn(`Auth0 ${step} request failed (${kind})`);
      throw new ServiceUnavailableException(UNAVAILABLE_MESSAGE);
    }
  }

  /** Logs the status only and answers 503; a 401 also drops the cached token. */
  private fail(res: Response, step: string): never {
    if (res.status === 401) this.token = null;
    this.logger.warn(`Unexpected Auth0 ${step} response: HTTP ${res.status}`);
    throw new ServiceUnavailableException(UNAVAILABLE_MESSAGE);
  }

  private async readJson(res: Response): Promise<unknown> {
    try {
      return await res.json();
    } catch {
      return null;
    }
  }

  private async errorMessageOf(res: Response): Promise<string> {
    const body = (await this.readJson(res)) as { message?: unknown } | null;
    return typeof body?.message === 'string' ? body.message : '';
  }
}
