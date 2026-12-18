/** Login-screen notice after a password reset (S-03b → S-01). */
export const RESET_DONE_NOTICE = 'auth.setNewPassword.success';

/** Notices the login screen shows as a green banner at the top; others are red messages. */
export const SUCCESS_NOTICES: ReadonlySet<string> = new Set([RESET_DONE_NOTICE]);
