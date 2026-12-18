import { TEMP_PASSWORD_LENGTH } from '@shisetsu/shared';
import { randomInt } from 'node:crypto';

/** Easy-to-read character sets: no 0 O o 1 l I. */
const LOWER = 'abcdefghijkmnpqrstuvwxyz';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';

export const TEMP_PASSWORD_ALPHABET = LOWER + UPPER + DIGITS;

const pick = (chars: string): string => chars[randomInt(chars.length)];

/**
 * Random temporary password (crypto.randomInt): 12 characters from the readable alphabet,
 * always with a lower case letter, an upper case letter and a digit (Auth0 "good" policy).
 */
export function generateTemporaryPassword(): string {
  const chars = [pick(LOWER), pick(UPPER), pick(DIGITS)];
  while (chars.length < TEMP_PASSWORD_LENGTH) chars.push(pick(TEMP_PASSWORD_ALPHABET));
  // Fisher-Yates shuffle so the required kinds are not always at the start.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}
