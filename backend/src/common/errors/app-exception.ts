import { HttpException, HttpStatus } from '@nestjs/common';
import { ERROR_CODES, ErrorCode } from '@shisetsu/shared';

/**
 * HttpException that carries an explicit API error code, for cases where the HTTP status alone
 * does not tell the client what happened (e.g. 401 INVALID_CREDENTIALS vs 401 UNAUTHORIZED).
 * HttpExceptionFilter uses `code` instead of the status-based default.
 */
export class AppException extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message, status);
  }
}

/** Unknown employee code or wrong password: same response so codes cannot be enumerated. */
export const invalidCredentials = (): AppException =>
  new AppException(HttpStatus.UNAUTHORIZED, ERROR_CODES.INVALID_CREDENTIALS, 'Invalid credentials');

/** Account locked, retired, past its lock date, or blocked by Auth0. */
export const accountLocked = (): AppException =>
  new AppException(HttpStatus.FORBIDDEN, ERROR_CODES.ACCOUNT_LOCKED, 'Account locked');

/** Password is right but a second factor is required. */
export const mfaRequired = (): AppException =>
  new AppException(HttpStatus.FORBIDDEN, ERROR_CODES.MFA_REQUIRED, 'Multi-factor authentication required');
