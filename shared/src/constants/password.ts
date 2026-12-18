/** Password reset, change and temporary passwords (#22230). */

/** Password policy = Auth0 "good": 8..128 characters, at least 3 of 4 kinds. */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
/** Kinds needed out of 4 (lower case, upper case, digit, symbol). */
export const PASSWORD_MIN_KINDS = 3;
/** A reset link works this long, once. */
export const PASSWORD_RESET_TTL_MINUTES = 60;
/** At most one reset email per person in this window (earlier requests are dropped silently). */
export const PASSWORD_RESET_COOLDOWN_SECONDS = 60;
/** A temporary password must be replaced within this many days. */
export const TEMP_PASSWORD_TTL_DAYS = 7;
/** Characters of a temporary password. */
export const TEMP_PASSWORD_LENGTH = 12;
