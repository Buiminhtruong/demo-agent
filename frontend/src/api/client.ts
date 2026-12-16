import { ERROR_CODES, type ErrorCode } from '@shisetsu/shared';

const DEFAULT_API_URL = 'http://localhost:3000';
const REQUEST_TIMEOUT_MS = 10_000;

/** Lỗi khi gọi API: `code` lấy từ ERROR_CODES (dùng chung với máy chủ). */
export class ApiRequestError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

export interface HealthResponse {
  status: 'ok';
  db: 'up';
}

function apiBaseUrl(): string {
  // Expo chỉ thay giá trị khi viết đúng `process.env.EXPO_PUBLIC_...` (không dùng biến trung gian).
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

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  // Hạn chờ tính đến khi đọc xong body (máy chủ treo giữa chừng cũng phải dừng).
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    let res: Response;
    try {
      res = await fetch(`${apiBaseUrl()}${path}`, {
        ...init,
        headers: { Accept: 'application/json', ...init.headers },
        signal: controller.signal,
      });
    } catch {
      throw new ApiRequestError(ERROR_CODES.SERVICE_UNAVAILABLE, 'Network error or timeout');
    }

    const body = await readJson(res);
    if (controller.signal.aborted) {
      throw new ApiRequestError(ERROR_CODES.SERVICE_UNAVAILABLE, 'Network error or timeout');
    }
    if (!res.ok) {
      const b = body as { code?: unknown; message?: unknown } | undefined;
      const code =
        typeof b?.code === 'string' && KNOWN_CODES.has(b.code)
          ? (b.code as ErrorCode)
          : codeFromStatus(res.status);
      const message = typeof b?.message === 'string' ? b.message : `HTTP ${res.status}`;
      throw new ApiRequestError(code, message, res.status);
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
