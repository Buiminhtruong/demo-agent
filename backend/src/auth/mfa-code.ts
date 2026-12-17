import type { Role } from '@shisetsu/shared';
import { MFA_CODE_LENGTH } from '@shisetsu/shared';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { TwoFactorPolicy } from '../permissions/settings.service';

const CODE_SPACE = 10 ** MFA_CODE_LENGTH;
const HEX_SHA256 = /^[0-9a-f]{64}$/;

/** Uniform 6-digit code with leading zeros (CSPRNG). `random` is injectable for tests. */
export function generateMfaCode(random: (min: number, max: number) => number = randomInt): string {
  return String(random(0, CODE_SPACE)).padStart(MFA_CODE_LENGTH, '0');
}

/** Random per-challenge HMAC key (hex, 32 bytes). */
export function newCodeSalt(): string {
  return randomBytes(32).toString('hex');
}

/** HMAC-SHA256 of the code keyed with the challenge's salt (hex). */
export function hashMfaCode(code: string, salt: string): string {
  return createHmac('sha256', Buffer.from(salt, 'hex')).update(code, 'utf8').digest('hex');
}

/** Constant-time comparison of a typed code with the stored hash. */
export function mfaCodeMatches(code: string, salt: string, expectedHash: string): boolean {
  if (!HEX_SHA256.test(expectedHash)) return false;
  const actual = Buffer.from(hashMfaCode(code, salt), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * Who must enter an emailed code after the right password:
 * any non-staff role while the admin switch is on, anyone who turned it on personally, and
 * everyone while the staff switch is on.
 */
export function isTwoFactorRequired(
  role: Role,
  twoFactorEnabled: boolean,
  policy: TwoFactorPolicy,
): boolean {
  return (role !== 'staff' && policy.adminRequired) || twoFactorEnabled || policy.staffRequired;
}
