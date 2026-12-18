import { newPasswordSchema } from '@shisetsu/shared';
import { t } from '../i18n';

export interface PasswordFields {
  /** Only on the change form. */
  currentPassword?: string;
  newPassword: string;
  confirmPassword: string;
}

/** Translated message per field; no key means the field is fine. */
export type PasswordFieldErrors = Partial<Record<keyof PasswordFields, string>>;

const LABELS: Record<keyof PasswordFields, string> = {
  currentPassword: 'auth.changePassword.currentPassword',
  newPassword: 'auth.changePassword.newPassword',
  confirmPassword: 'auth.changePassword.confirmPassword',
};

/**
 * Checks a new-password form before calling the server, in this order: empty fields, the two
 * new fields differ, the policy (shared `newPasswordSchema`), same as the current password.
 * Values are never trimmed (the server does not trim passwords either).
 */
export function checkNewPassword(fields: PasswordFields): PasswordFieldErrors {
  const errors: PasswordFieldErrors = {};
  for (const name of Object.keys(LABELS) as (keyof PasswordFields)[]) {
    const value = fields[name];
    if (value === '') errors[name] = t('common.required', { field: t(LABELS[name]) });
  }
  if (Object.keys(errors).length > 0) return errors;

  if (fields.newPassword !== fields.confirmPassword) {
    return { confirmPassword: t('auth.changePassword.mismatch') };
  }
  if (!newPasswordSchema.safeParse(fields.newPassword).success) {
    return { newPassword: t('errors.PASSWORD_TOO_WEAK') };
  }
  if (fields.currentPassword !== undefined && fields.newPassword === fields.currentPassword) {
    return { newPassword: t('errors.PASSWORD_SAME_AS_CURRENT') };
  }
  return {};
}
