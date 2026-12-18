import { z } from 'zod';
import { MFA_CODE_LENGTH } from '../constants/mfa';
import { MAX_CLIENT_TOKEN_LENGTH } from './login';

const challengeId = z.string().min(1).max(MAX_CLIENT_TOKEN_LENGTH);

/** Body of POST /auth/mfa/verify. The code is exactly 6 ASCII digits (leading zeros kept). */
export const mfaVerifyRequestSchema = z
  .object({
    challengeId,
    code: z.string().regex(new RegExp(`^[0-9]{${MFA_CODE_LENGTH}}$`)),
    rememberDevice: z.boolean().optional(),
    device: z.string().trim().max(100).optional(),
  })
  .strict();

export type MfaVerifyRequest = z.output<typeof mfaVerifyRequestSchema>;

/** Body of POST /auth/mfa/resend. */
export const mfaResendRequestSchema = z.object({ challengeId }).strict();

export type MfaResendRequest = z.output<typeof mfaResendRequestSchema>;
