import { z } from 'zod';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../constants/password';
import { MAX_CLIENT_TOKEN_LENGTH } from './login';

const KINDS = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/];

/** Number of character kinds used: lower case, upper case, digit, other (symbol). */
export function passwordKindCount(value: string): number {
  return KINDS.filter((re) => re.test(value)).length;
}

/**
 * A new password (Auth0 "good" policy): 8..128 characters with at least 3 of the 4 kinds.
 * Never trimmed. Auth0 may still refuse it (history, dictionary) → PASSWORD_TOO_WEAK.
 */
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH)
  .max(PASSWORD_MAX_LENGTH)
  .refine((v) => passwordKindCount(v) >= 3, { message: 'too_few_kinds' });

/** Body of POST /auth/password-reset/request. Unknown codes must reach the server. */
export const passwordResetRequestSchema = z
  .object({
    employeeCode: z.string().trim().min(1).max(64),
    device: z.string().trim().max(100).optional(),
  })
  .strict();

export type PasswordResetRequest = z.output<typeof passwordResetRequestSchema>;

/** Body of a 202 from POST /auth/password-reset/request (always the same). */
export interface PasswordResetRequestResponse {
  accepted: true;
}

/** Body of POST /auth/password-reset/confirm: the token from the emailed link. */
export const passwordResetConfirmSchema = z
  .object({
    token: z.string().min(1).max(MAX_CLIENT_TOKEN_LENGTH),
    newPassword: newPasswordSchema,
    device: z.string().trim().max(100).optional(),
  })
  .strict();

export type PasswordResetConfirmRequest = z.output<typeof passwordResetConfirmSchema>;

/** Body of POST /auth/password/change (logged in). */
export const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(1).max(256),
    newPassword: newPasswordSchema,
    device: z.string().trim().max(100).optional(),
  })
  .strict();

export type PasswordChangeRequest = z.output<typeof passwordChangeSchema>;

/** Body of a 200 from POST /users/:id/temporary-password. Shown once; never stored. */
export interface TemporaryPasswordResponse {
  temporaryPassword: string;
  /** ISO time after which the temporary password no longer logs in. */
  expiresAt: string;
}
