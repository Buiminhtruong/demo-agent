const STARS = '*****';

/**
 * Email shown on the code screen (S-02): first character of the name + fixed stars + domain,
 * e.g. `t*****@example.com`. Anything that does not look like an address → stars only.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return STARS;
  const first = Array.from(email.slice(0, at))[0];
  return `${first}${STARS}${email.slice(at)}`;
}
