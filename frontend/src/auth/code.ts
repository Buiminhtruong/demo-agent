import { MFA_CODE_LENGTH } from '@shisetsu/shared';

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
