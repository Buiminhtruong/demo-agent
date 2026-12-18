import { MFA_CODE_LENGTH, MFA_RESEND_COOLDOWN_SECONDS } from '@shisetsu/shared';

/** Raw input length allowed before normalizing (a pasted code may carry spaces or dashes). */
export const CODE_INPUT_MAX_LENGTH = 12;

/**
 * Device-clock time at which a server deadline is reached: the remaining wait as seen now,
 * capped to [0, resend cooldown], so a device clock that is off never locks longer than the
 * cooldown. 0 when the value is not a date.
 */
export function localDeadline(serverTime: string, now = Date.now()): number {
  const at = Date.parse(serverTime);
  if (Number.isNaN(at)) return 0;
  const wait = Math.min(Math.max(at - now, 0), MFA_RESEND_COOLDOWN_SECONDS * 1000);
  return now + wait;
}

const FULL_WIDTH_ZERO = 0xff10;
const FULL_WIDTH_NINE = 0xff19;

/**
 * Keeps the digits of a typed or pasted two-step code, at most 6. Full-width digits (Japanese
 * IME) become ASCII; spaces, dashes and letters are dropped.
 */
export function normalizeCode(text: string): string {
  let out = '';
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    if (c >= FULL_WIDTH_ZERO && c <= FULL_WIDTH_NINE) out += String(c - FULL_WIDTH_ZERO);
    else if (ch >= '0' && ch <= '9') out += ch;
  }
  return out.slice(0, MFA_CODE_LENGTH);
}
