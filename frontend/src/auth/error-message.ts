import type { ErrorCode } from '@shisetsu/shared';
import { ApiRequestError } from '../api/client';

/**
 * i18n key of the message for a failed call: a screen-specific key when given for the code,
 * else `errors.<code>`; `errors.network` when the server was not reached.
 */
export function errorMessageKey(
  err: unknown,
  overrides: Partial<Record<ErrorCode, string>> = {},
): string {
  if (!(err instanceof ApiRequestError)) return 'errors.INTERNAL';
  const override = overrides[err.code];
  if (override) return override;
  if (err.status === undefined) return 'errors.network';
  return `errors.${err.code}`;
}
