import type { Session } from './storage';

/** Where a signed-in user lands: the password change first when the server requires it. */
export function homeHref(session: Session): '/' | '/change-password' {
  return session.passwordChangeRequired ? '/change-password' : '/';
}
