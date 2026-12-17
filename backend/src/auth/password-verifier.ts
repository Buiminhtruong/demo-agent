import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../common/config/app-config';

export type PasswordCheckResult = 'ok' | 'invalid' | 'too_many_attempts' | 'mfa_required';

export interface PasswordCheckInput {
  username: string;
  password: string;
  /** End-user IP, forwarded to Auth0 so its brute-force protection sees the real client. */
  ip: string | null;
}

/**
 * Checks a password against the identity provider.
 * Throws ServiceUnavailableException when the provider cannot give an answer (not configured,
 * network error, timeout, 5xx, unexpected response): that must never count as a failed attempt.
 */
export interface PasswordVerifier {
  verify(input: PasswordCheckInput): Promise<PasswordCheckResult>;
}

export const PASSWORD_VERIFIER = Symbol('PASSWORD_VERIFIER');

/** Injectable `fetch` so tests never hit the network. */
export const FETCH = Symbol('FETCH');

export const AUTH0_TIMEOUT_MS = 10_000;
export const PASSWORD_REALM_GRANT = 'http://auth0.com/oauth/grant-type/password-realm';

const UNAVAILABLE_MESSAGE = 'Authentication service unavailable';

interface Auth0ErrorBody {
  error?: unknown;
  error_description?: unknown;
}

/**
 * Resource Owner Password (password-realm grant) against Auth0 `/oauth/token`.
 * Auth0 tokens are discarded: the backend only needs the yes/no answer and issues its own session.
 * Never logs the password, the client secret or tokens.
 */
@Injectable()
export class Auth0PasswordVerifier implements PasswordVerifier {
  private readonly logger = new Logger(Auth0PasswordVerifier.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(FETCH) private readonly fetchFn: typeof fetch,
  ) {}

  async verify({ username, password, ip }: PasswordCheckInput): Promise<PasswordCheckResult> {
    const auth0 = this.config.auth0;
    if (!auth0) {
      this.logger.warn('Auth0 is not configured (AUTH0_DOMAIN / AUTH0_CLIENT_ID / AUTH0_CLIENT_SECRET)');
      throw new ServiceUnavailableException(UNAVAILABLE_MESSAGE);
    }

    const headers: Record<string, string> = { 'content-type': 'application/json' };
    // Requires "Trust Token Endpoint IP Header" on the Auth0 application.
    if (ip) headers['auth0-forwarded-for'] = ip;

    let res: Response;
    try {
      res = await this.fetchFn(`https://${auth0.domain}/oauth/token`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          grant_type: PASSWORD_REALM_GRANT,
          realm: auth0.connection,
          // Auth0 usernames are case-insensitive and stored lowercase.
          username: username.toLowerCase(),
          password,
          client_id: auth0.clientId,
          client_secret: auth0.clientSecret,
          scope: 'openid',
        }),
        signal: AbortSignal.timeout(AUTH0_TIMEOUT_MS),
      });
    } catch (err) {
      const kind = err instanceof Error ? err.name : 'unknown';
      this.logger.warn(`Auth0 request failed (${kind})`);
      throw new ServiceUnavailableException(UNAVAILABLE_MESSAGE);
    }

    if (res.ok) {
      // Drain the body without keeping the tokens.
      await res.body?.cancel().catch(() => undefined);
      return 'ok';
    }

    const body = await this.readErrorBody(res);
    const error = typeof body.error === 'string' ? body.error : '';
    const description = typeof body.error_description === 'string' ? body.error_description : '';
    const result = mapAuth0Error(res.status, error, description);
    if (result) return result;

    // Status and error code only: descriptions may echo the username.
    this.logger.warn(`Unexpected Auth0 response: HTTP ${res.status} error=${error || '(none)'}`);
    throw new ServiceUnavailableException(UNAVAILABLE_MESSAGE);
  }

  private async readErrorBody(res: Response): Promise<Auth0ErrorBody> {
    try {
      const parsed: unknown = await res.json();
      return parsed && typeof parsed === 'object' ? (parsed as Auth0ErrorBody) : {};
    } catch {
      return {};
    }
  }
}

/**
 * Maps an Auth0 `/oauth/token` error to a result; null = not a known answer about the password
 * (the caller treats it as "service unavailable").
 */
export function mapAuth0Error(
  status: number,
  error: string,
  description: string,
): PasswordCheckResult | null {
  if (status >= 500) return null;
  switch (error) {
    case 'invalid_grant':
      // Wrong username or password. Auth0 also uses invalid_grant for a few other cases
      // (e.g. "user is blocked"), which we detect by description.
      return /blocked/i.test(description) ? 'too_many_attempts' : 'invalid';
    case 'too_many_attempts':
      return 'too_many_attempts';
    case 'mfa_required':
      return 'mfa_required';
    case 'unauthorized': // e.g. 401 "user is blocked" (blocked in the Auth0 dashboard)
    case 'unauthorized_client':
    case 'access_denied':
      return /blocked/i.test(description) ? 'too_many_attempts' : null;
    default:
      return null;
  }
}
