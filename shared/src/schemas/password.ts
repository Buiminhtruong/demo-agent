import { z } from 'zod';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_KINDS,
  PASSWORD_MIN_LENGTH,
} from '../constants/password';
import { MAX_CLIENT_TOKEN_LENGTH } from './login';

/** The 4 character kinds of the policy; anything else (space, non-Latin) is a symbol. */
export interface PasswordKinds {
  lower: boolean;
  upper: boolean;
  digit: boolean;
  symbol: boolean;
}

const KINDS: Record<keyof PasswordKinds, RegExp> = {
  lower: /[a-z]/,
  upper: /[A-Z]/,
  digit: /[0-9]/,
  symbol: /[^A-Za-z0-9]/,
};

/** Which character kinds the value uses. */
export function passwordKinds(value: string): PasswordKinds {
  return {
    lower: KINDS.lower.test(value),
    upper: KINDS.upper.test(value),
    digit: KINDS.digit.test(value),
    symbol: KINDS.symbol.test(value),
  };
}

/** Number of character kinds used: lower case, upper case, digit, other (symbol). */
export function passwordKindCount(value: string): number {
  return Object.values(passwordKinds(value)).filter(Boolean).length;
}

/** Each rule of the policy, for a live checklist on the new-password forms. */
export interface PasswordRuleStatus {
  /** PASSWORD_MIN_LENGTH..PASSWORD_MAX_LENGTH characters. */
  lengthOk: boolean;
  kinds: PasswordKinds;
  kindCount: number;
  /** At least PASSWORD_MIN_KINDS kinds. */
  kindsOk: boolean;
  /** Every rule met: same answer as `newPasswordSchema`. */
  ok: boolean;
}

export function checkPasswordRules(value: string): PasswordRuleStatus {
  const lengthOk = value.length >= PASSWORD_MIN_LENGTH && value.length <= PASSWORD_MAX_LENGTH;
  const kinds = passwordKinds(value);
  const kindCount = Object.values(kinds).filter(Boolean).length;
  const kindsOk = kindCount >= PASSWORD_MIN_KINDS;
  return { lengthOk, kinds, kindCount, kindsOk, ok: lengthOk && kindsOk };
}

/**
 * A new password (Auth0 "good" policy): 8..128 characters with at least 3 of the 4 kinds.
 * Never trimmed. Auth0 may still refuse it (history, dictionary) → PASSWORD_TOO_WEAK.
 */
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH)
  .max(PASSWORD_MAX_LENGTH)
  .refine((v) => passwordKindCount(v) >= PASSWORD_MIN_KINDS, { message: 'too_few_kinds' });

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
