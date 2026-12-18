import { HttpException, HttpStatus } from '@nestjs/common';
import { ApiError, ERROR_CODES, ErrorCode } from '@shisetsu/shared';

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
    /** Sent as `details` in the error body; never put secrets here. */
    readonly details?: ApiError['details'],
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
  new AppException(
    HttpStatus.FORBIDDEN,
    ERROR_CODES.MFA_REQUIRED,
    'Multi-factor authentication required',
  );

/** Wrong two-step code; attempts are left. */
export const mfaCodeInvalid = (): AppException =>
  new AppException(
    HttpStatus.UNAUTHORIZED,
    ERROR_CODES.MFA_CODE_INVALID,
    'Invalid verification code',
  );

/** Unknown, used, expired or exhausted challenge: the user must log in again. */
export const mfaChallengeExpired = (): AppException =>
  new AppException(
    HttpStatus.UNAUTHORIZED,
    ERROR_CODES.MFA_CHALLENGE_EXPIRED,
    'Verification expired, log in again',
  );

/** Resend asked during the cooldown. */
export const mfaResendTooSoon = (resendAvailableAt: Date): AppException =>
  new AppException(
    HttpStatus.TOO_MANY_REQUESTS,
    ERROR_CODES.MFA_RESEND_TOO_SOON,
    `Resend available at ${resendAvailableAt.toISOString()}`,
    { resendAvailableAt: resendAvailableAt.toISOString() },
  );

/** A code is required but the account has no email address. */
export const mfaUnavailable = (): AppException =>
  new AppException(
    HttpStatus.FORBIDDEN,
    ERROR_CODES.MFA_UNAVAILABLE,
    'Two-step verification unavailable: no email address',
  );

/** New password breaks the policy or Auth0 refused it. */
export const passwordTooWeak = (): AppException =>
  new AppException(HttpStatus.BAD_REQUEST, ERROR_CODES.PASSWORD_TOO_WEAK, 'Password too weak');

/** New password equals the current one. */
export const passwordSameAsCurrent = (): AppException =>
  new AppException(
    HttpStatus.BAD_REQUEST,
    ERROR_CODES.PASSWORD_SAME_AS_CURRENT,
    'New password equals the current password',
  );

/** Wrong current password on a password change. */
export const currentPasswordInvalid = (): AppException =>
  new AppException(
    HttpStatus.BAD_REQUEST,
    ERROR_CODES.CURRENT_PASSWORD_INVALID,
    'Current password is invalid',
  );

/** Reset link unknown, used, expired, or the account is no longer active. */
export const resetTokenInvalid = (): AppException =>
  new AppException(
    HttpStatus.BAD_REQUEST,
    ERROR_CODES.RESET_TOKEN_INVALID,
    'Reset link is invalid or expired',
  );

/** Right temporary password, but past its validity. */
export const tempPasswordExpired = (): AppException =>
  new AppException(
    HttpStatus.FORBIDDEN,
    ERROR_CODES.TEMP_PASSWORD_EXPIRED,
    'Temporary password expired',
  );

/** Logged in with a temporary password: change it first. */
export const passwordChangeRequired = (): AppException =>
  new AppException(
    HttpStatus.FORBIDDEN,
    ERROR_CODES.PASSWORD_CHANGE_REQUIRED,
    'Password change required',
  );
