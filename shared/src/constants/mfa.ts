/** Two-step verification by email (#22229). */

/** Digits of the emailed code. */
export const MFA_CODE_LENGTH = 6;
/** A code is valid this long after it was (re)sent. */
export const MFA_CODE_TTL_MINUTES = 10;
/** Wrong codes allowed per sent code; the last one ends the challenge (log in again). */
export const MFA_MAX_ATTEMPTS = 5;
/** Minimum wait between two sends of the same challenge. */
export const MFA_RESEND_COOLDOWN_SECONDS = 60;
/** Resends allowed per challenge (on top of the first send). */
export const MFA_MAX_RESENDS = 5;
/** A remembered device skips the code this long (from creation; not extended on use). */
export const TRUSTED_DEVICE_DAYS = 30;
