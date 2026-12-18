import { ERROR_CODES } from '@shisetsu/shared';
import { Redirect, router } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import { ApiRequestError } from '../src/api/client';
import { errorMessageKey } from '../src/auth/error-message';
import {
  checkNewPassword,
  newPasswordFormState,
  type PasswordFieldErrors,
} from '../src/auth/password-check';
import { useAuth } from '../src/auth/session';
import { t } from '../src/i18n';
import { AuthLayout } from '../src/ui/auth-layout';
import { LinkButton, PrimaryButton } from '../src/ui/buttons';
import { FormMessage } from '../src/ui/form-message';
import { PasswordMatch, PasswordRules } from '../src/ui/password-rules';
import { TextField } from '../src/ui/text-field';
import { colors, fontSize, radius, spacing } from '../src/ui/theme';
import { Toast } from '../src/ui/toast';

/** Matches the server limit of the current password in POST /auth/password/change. */
const MAX_CURRENT_PASSWORD = 256;

/** Errors after which the session cannot go on: local sign-out, login shows this message. */
const SIGN_OUT_MESSAGES: Partial<Record<string, string>> = {
  [ERROR_CODES.TEMP_PASSWORD_EXPIRED]: 'errors.TEMP_PASSWORD_EXPIRED',
  [ERROR_CODES.ACCOUNT_LOCKED]: 'auth.login.locked',
  [ERROR_CODES.UNAUTHORIZED]: 'errors.UNAUTHORIZED',
};

/** Errors shown under one field. */
const FIELD_ERRORS: Partial<Record<string, keyof PasswordFieldErrors>> = {
  [ERROR_CODES.CURRENT_PASSWORD_INVALID]: 'currentPassword',
  [ERROR_CODES.PASSWORD_SAME_AS_CURRENT]: 'newPassword',
};

/** Marker in `auth.changePassword.requiredNotice` where the bold words go. */
const BOLD_MARKER = '{bold}';

/** Amber notice of the forced change; "temporary password" in bold. */
function RequiredNotice() {
  const [before, after = ''] = t('auth.changePassword.requiredNotice').split(BOLD_MARKER);
  return (
    <View testID="required-notice" style={styles.notice}>
      <Text style={styles.noticeText}>
        {before}
        <Text style={styles.bold}>{t('auth.changePassword.requiredNoticeBold')}</Text>
        {after}
      </Text>
    </View>
  );
}

/**
 * S-18a password change. Forced after a login with a temporary password
 * (`passwordChangeRequired`): no way back, only change or log out. A normal session may open it
 * too (the S-18 settings entry comes later).
 */
export default function ChangePasswordScreen() {
  const { ready, session, signOut, changePassword } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<PasswordFieldErrors>({});
  const [messageKey, setMessageKey] = useState<string | null>(null);
  /** Shown after a wrong current password: more tries lock the account. */
  const [lockWarning, setLockWarning] = useState(false);
  /**
   * Server refused the new password (PASSWORD_TOO_WEAK) although the local rules pass
   * (guessable or reused): dark toast until the next edit.
   */
  const [weakToast, setWeakToast] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // A ref, not state: a second press before re-render must not send a second request.
  const busy = useRef(false);
  const currentRef = useRef<TextInputInstance>(null);
  const newRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);

  if (!ready) return null;
  if (!session) return <Redirect href="/login" />;

  const forced = session.passwordChangeRequired;
  const form = newPasswordFormState(newPassword, confirmPassword);
  const canSubmit = form.valid && currentPassword !== '';
  const reveal = { show: t('auth.password.show'), hide: t('auth.password.hide') };

  const submit = async () => {
    if (busy.current || !canSubmit) return;
    // Rules and match are already met here; this catches "same as the current password".
    const errors = checkNewPassword({ currentPassword, newPassword, confirmPassword });
    setFieldErrors(errors);
    setMessageKey(null);
    setWeakToast(false);
    if (Object.keys(errors).length > 0) return;

    busy.current = true;
    setSubmitting(true);
    try {
      await changePassword(currentPassword, newPassword);
      router.replace('/');
    } catch (err) {
      const code = err instanceof ApiRequestError ? err.code : undefined;
      const signOutKey =
        err instanceof ApiRequestError && err.status === 401
          ? SIGN_OUT_MESSAGES[ERROR_CODES.UNAUTHORIZED]
          : code && SIGN_OUT_MESSAGES[code];
      const field = code && FIELD_ERRORS[code];
      if (signOutKey) {
        // An expired temporary password leaves the server session valid: end it there too.
        // Locked / 401: the server session is already gone. Either way login comes next.
        const localOnly = code !== ERROR_CODES.TEMP_PASSWORD_EXPIRED;
        await signOut({ notice: signOutKey, localOnly });
        return;
      }
      if (code === ERROR_CODES.PASSWORD_TOO_WEAK) {
        setWeakToast(true);
      } else if (code && field) {
        const text =
          forced && code === ERROR_CODES.CURRENT_PASSWORD_INVALID
            ? t('auth.changePassword.temporaryInvalid')
            : t(`errors.${code}`);
        setFieldErrors({ [field]: text });
        if (field === 'currentPassword') {
          setLockWarning(true);
          setCurrentPassword('');
          currentRef.current?.focus();
        }
      } else {
        setMessageKey(errorMessageKey(err));
      }
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  const onChange =
    (name: keyof PasswordFieldErrors, set: (v: string) => void) => (value: string) => {
      set(value);
      setFieldErrors((e) => ({ ...e, [name]: undefined }));
      setMessageKey(null);
      setWeakToast(false);
    };

  const header = (
    <View style={styles.header}>
      <Text style={styles.headerTitle} accessibilityRole="header">
        {t('auth.changePassword.title')}
      </Text>
    </View>
  );
  const toast = weakToast ? t('auth.password.rejectedByServer') : null;

  return (
    <AuthLayout header={header} overlay={<Toast text={toast} />}>
      {forced ? <RequiredNotice /> : null}

      <TextField
        ref={currentRef}
        label={t(
          forced ? 'auth.changePassword.temporaryPassword' : 'auth.changePassword.currentPassword',
        )}
        value={currentPassword}
        onChangeText={onChange('currentPassword', setCurrentPassword)}
        error={fieldErrors.currentPassword}
        secureTextEntry
        revealLabels={reveal}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="current-password"
        textContentType="password"
        maxLength={MAX_CURRENT_PASSWORD}
        returnKeyType="next"
        onSubmitEditing={() => newRef.current?.focus()}
      />
      <TextField
        ref={newRef}
        label={t('auth.changePassword.newPassword')}
        value={newPassword}
        onChangeText={onChange('newPassword', setNewPassword)}
        error={fieldErrors.newPassword}
        // No maxLength on the new fields: a cut paste would save a shorter password than typed;
        // the length rule stays unmet and the button disabled instead.
        secureTextEntry
        revealLabels={reveal}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="next"
        onSubmitEditing={() => confirmRef.current?.focus()}
      >
        <PasswordRules value={newPassword} />
      </TextField>
      <TextField
        ref={confirmRef}
        label={t('auth.changePassword.confirmPassword')}
        value={confirmPassword}
        onChangeText={onChange('confirmPassword', setConfirmPassword)}
        error={form.mismatch ? t('auth.changePassword.mismatch') : null}
        secureTextEntry
        revealLabels={reveal}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
      >
        <PasswordMatch visible={form.matches} />
      </TextField>

      <View style={styles.actions}>
        <FormMessage text={messageKey ? t(messageKey) : null} />
        <PrimaryButton
          title={t(forced ? 'auth.changePassword.submitAndContinue' : 'auth.changePassword.submit')}
          onPress={() => void submit()}
          disabled={!canSubmit}
          loading={submitting}
        />
      </View>
      {lockWarning ? (
        <View testID="lock-warning" style={styles.lockWarning}>
          <Text style={styles.lockWarningText}>
            {t(
              forced
                ? 'auth.changePassword.lockWarningTemporary'
                : 'auth.changePassword.lockWarning',
            )}
          </Text>
        </View>
      ) : null}
      <View style={styles.linkRow}>
        <LinkButton
          role="button"
          tone="danger"
          title={t('settings.top.logout')}
          onPress={() => void signOut()}
          disabled={submitting}
        />
      </View>
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  header: {
    alignItems: 'center',
    paddingBottom: spacing.md,
    marginBottom: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerTitle: {
    fontSize: fontSize.input + 2,
    fontWeight: 'bold',
    color: colors.text,
    textAlign: 'center',
  },
  notice: {
    backgroundColor: colors.warningBackground,
    borderColor: colors.warningBorder,
    borderWidth: 1,
    borderRadius: radius - 4,
    padding: spacing.md - spacing.xs,
    marginBottom: spacing.lg,
  },
  noticeText: { fontSize: fontSize.body, color: colors.text, lineHeight: 22 },
  bold: { fontWeight: 'bold' },
  actions: { marginTop: spacing.sm },
  lockWarning: {
    marginTop: spacing.md,
    backgroundColor: colors.errorBackground,
    borderRadius: radius - 4,
    padding: spacing.md - spacing.xs,
  },
  lockWarningText: { fontSize: fontSize.body, color: colors.error, lineHeight: 22 },
  linkRow: { marginTop: spacing.lg },
});
