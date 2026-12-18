import { z } from 'zod';

/** Upper bound of opaque tokens sent back by the app (ours are 43 characters). */
export const MAX_CLIENT_TOKEN_LENGTH = 128;

/**
 * Body of POST /auth/login.
 * The code is NOT checked against the employee-code format: unknown codes must reach the server
 * so that they get the same generic error as a wrong password.
 * The password is never trimmed.
 * `trustedDeviceToken`: returned by POST /auth/mfa/verify with `rememberDevice`; skips the code.
 */
export const loginRequestSchema = z
  .object({
    employeeCode: z.string().trim().min(1).max(64),
    password: z.string().min(1).max(256),
    device: z.string().trim().max(100).optional(),
    trustedDeviceToken: z.string().max(MAX_CLIENT_TOKEN_LENGTH).optional(),
  })
  .strict();

export type LoginRequest = z.output<typeof loginRequestSchema>;

/** A backend session: returned when no code is needed, or after the code was verified. */
export interface LoginSuccessResponse {
  token: string;
  expiresAt: string;
  user: {
    id: string;
    employeeCode: string;
    name: string;
    displayName: string | null;
    role: string;
  };
  /** true after a login with a temporary password: only the password change works until then. */
  passwordChangeRequired: boolean;
}

/** Password was right but a code was emailed: no token yet (POST /auth/mfa/verify next). */
export interface MfaChallengeResponse {
  mfaRequired: true;
  /** Opaque; send back to /auth/mfa/verify and /auth/mfa/resend. */
  challengeId: string;
  /** e.g. `t*****@example.com`. */
  maskedEmail: string;
  /** ISO time the current code stops working. */
  expiresAt: string;
  /** ISO time a resend is allowed. */
  resendAvailableAt: string;
}

/** Body of a 200 from POST /auth/login. */
export type LoginResponse = LoginSuccessResponse | MfaChallengeResponse;

/** Body of a 200 from POST /auth/mfa/verify; device fields only with `rememberDevice: true`. */
export interface MfaVerifyResponse extends LoginSuccessResponse {
  trustedDeviceToken?: string;
  trustedDeviceExpiresAt?: string;
}
