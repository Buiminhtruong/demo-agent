import {
  ERROR_CODES,
  type ApiError,
  type ErrorCode,
  type LoginRequest,
  type LoginResponse,
  type MfaChallengeResponse,
  type MfaResendRequest,
  type MfaVerifyRequest,
  type MfaVerifyResponse,
  type PasswordChangeRequest,
  type PasswordResetConfirmRequest,
  type PasswordResetRequest,
  type PasswordResetRequestResponse,
} from '@shisetsu/shared';

const DEFAULT_API_URL = 'http://localhost:3000';
const REQUEST_TIMEOUT_MS = 10_000;

/** API call failure: `code` comes from ERROR_CODES (shared with the server). */
export class ApiRequestError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    /** HTTP status; undefined when the server could not be reached (network error, timeout). */
    public readonly status?: number,
    /** `details` of the error body (e.g. `resendAvailableAt` of MFA_RESEND_TOO_SOON). */
    public readonly details?: ApiError['details'],
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

export interface HealthResponse {
  status: 'ok';
  db: 'up';
}

/** API base URL without a trailing slash (also the realtime server). */
export function apiBaseUrl(): string {
  // Expo only inlines the value when written exactly as `process.env.EXPO_PUBLIC_...` (no alias).
  const url = process.env.EXPO_PUBLIC_API_URL || DEFAULT_API_URL;
  return url.replace(/\/+$/, '');
}

const KNOWN_CODES = new Set<string>(Object.values(ERROR_CODES));

function codeFromStatus(status: number): ErrorCode {
  if (status === 400 || status === 422) return ERROR_CODES.VALIDATION;
  if (status === 401) return ERROR_CODES.UNAUTHORIZED;
  if (status === 403) return ERROR_CODES.FORBIDDEN;
  if (status === 404) return ERROR_CODES.NOT_FOUND;
  if (status === 502 || status === 503 || status === 504) return ERROR_CODES.SERVICE_UNAVAILABLE;
  return ERROR_CODES.INTERNAL;
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  /** Sent as JSON. */
  body?: unknown;
  /** Session token, sent as `Authorization: Bearer`. */
  token?: string;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  // The timeout covers reading the body too (a server stalling mid-response must also stop).
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  try {
    let res: Response;
    try {
      res = await fetch(`${apiBaseUrl()}${path}`, {
        method: options.method ?? 'GET',
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        signal: controller.signal,
      });
    } catch {
      throw new ApiRequestError(ERROR_CODES.SERVICE_UNAVAILABLE, 'Network error or timeout');
    }

    if (res.status === 204) return undefined as T;
    const body = await readJson(res);
    if (controller.signal.aborted) {
      throw new ApiRequestError(ERROR_CODES.SERVICE_UNAVAILABLE, 'Network error or timeout');
    }
    if (!res.ok) {
      const b = body as { code?: unknown; message?: unknown; details?: unknown } | undefined;
      const code =
        typeof b?.code === 'string' && KNOWN_CODES.has(b.code)
          ? (b.code as ErrorCode)
          : codeFromStatus(res.status);
      const message = typeof b?.message === 'string' ? b.message : `HTTP ${res.status}`;
      const details =
        b?.details !== null && typeof b?.details === 'object'
          ? (b.details as ApiError['details'])
          : undefined;
      throw new ApiRequestError(code, message, res.status, details);
    }
    if (body === undefined) {
      throw new ApiRequestError(ERROR_CODES.INTERNAL, 'Invalid JSON response', res.status);
    }
    return body as T;
  } finally {
    clearTimeout(timer);
  }
}

export function getHealth(): Promise<HealthResponse> {
  return request<HealthResponse>('/health');
}

/** Step 1: employee code + password. Returns a session, or a two-step challenge. */
export function login(body: LoginRequest): Promise<LoginResponse> {
  return request<LoginResponse>('/auth/login', { method: 'POST', body });
}

/** Step 2: the 6-digit emailed code. */
export function verifyMfa(body: MfaVerifyRequest): Promise<MfaVerifyResponse> {
  return request<MfaVerifyResponse>('/auth/mfa/verify', { method: 'POST', body });
}

/** Emails a new code for the challenge; returns the updated challenge. */
export function resendMfa(body: MfaResendRequest): Promise<MfaChallengeResponse> {
  return request<MfaChallengeResponse>('/auth/mfa/resend', { method: 'POST', body });
}

/** Ends the current session on the server (204). */
export function logout(token: string): Promise<void> {
  return request<void>('/auth/logout', { method: 'POST', token });
}

/** Emails a reset link. Always the same 202, whether or not the employee code exists. */
export function requestPasswordReset(
  body: PasswordResetRequest,
): Promise<PasswordResetRequestResponse> {
  return request<PasswordResetRequestResponse>('/auth/password-reset/request', {
    method: 'POST',
    body,
  });
}

/** Sets a new password with the token of the emailed link (204). */
export function confirmPasswordReset(body: PasswordResetConfirmRequest): Promise<void> {
  return request<void>('/auth/password-reset/confirm', { method: 'POST', body });
}

/** Changes the signed-in user's password (204); the current session stays valid. */
export function changePassword(token: string, body: PasswordChangeRequest): Promise<void> {
  return request<void>('/auth/password/change', { method: 'POST', body, token });
}
