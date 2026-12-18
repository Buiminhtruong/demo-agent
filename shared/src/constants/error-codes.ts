export const ERROR_CODES = {
  INTERNAL: 'INTERNAL',
  VALIDATION: 'VALIDATION',
  NOT_FOUND: 'NOT_FOUND',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
  MFA_REQUIRED: 'MFA_REQUIRED',
  /** Wrong two-step code; attempts are left. */
  MFA_CODE_INVALID: 'MFA_CODE_INVALID',
  /** Challenge unknown, used, expired or out of attempts/resends: log in again. */
  MFA_CHALLENGE_EXPIRED: 'MFA_CHALLENGE_EXPIRED',
  /** Resend asked before the cooldown ended (details.resendAvailableAt). */
  MFA_RESEND_TOO_SOON: 'MFA_RESEND_TOO_SOON',
  /** A code is required but the account has no email address. */
  MFA_UNAVAILABLE: 'MFA_UNAVAILABLE',
  /** New password breaks the policy, or Auth0 refused it (history, dictionary...). */
  PASSWORD_TOO_WEAK: 'PASSWORD_TOO_WEAK',
  /** New password equals the current one. */
  PASSWORD_SAME_AS_CURRENT: 'PASSWORD_SAME_AS_CURRENT',
  /** Wrong current password on a password change (counted like a failed login). */
  CURRENT_PASSWORD_INVALID: 'CURRENT_PASSWORD_INVALID',
  /** Reset link unknown, used, expired, or the account is no longer active. */
  RESET_TOKEN_INVALID: 'RESET_TOKEN_INVALID',
  /** Right temporary password but past its validity: ask the manager for a new one. */
  TEMP_PASSWORD_EXPIRED: 'TEMP_PASSWORD_EXPIRED',
  /** Logged in with a temporary password: change it before using other APIs. */
  PASSWORD_CHANGE_REQUIRED: 'PASSWORD_CHANGE_REQUIRED',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export interface ApiError {
  code: ErrorCode;
  message: string;
  /** Machine-readable extras for some codes (e.g. MFA_RESEND_TOO_SOON → resendAvailableAt). */
  details?: Record<string, string | number | boolean>;
}
