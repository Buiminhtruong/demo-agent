import { z } from 'zod';

/**
 * Body of POST /auth/login.
 * The code is NOT checked against the employee-code format: unknown codes must reach the server
 * so that they get the same generic error as a wrong password.
 * The password is never trimmed.
 */
export const loginRequestSchema = z
  .object({
    employeeCode: z.string().trim().min(1).max(64),
    password: z.string().min(1).max(256),
    device: z.string().trim().max(100).optional(),
  })
  .strict();

export type LoginRequest = z.output<typeof loginRequestSchema>;

/** Body of a successful login response. */
export interface LoginResponse {
  token: string;
  expiresAt: string;
  user: {
    id: string;
    employeeCode: string;
    name: string;
    displayName: string | null;
    role: string;
  };
}
