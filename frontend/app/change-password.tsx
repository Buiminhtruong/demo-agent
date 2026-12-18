import { ERROR_CODES } from '@shisetsu/shared';
import { Redirect, router } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import { ApiRequestError } from '../src/api/client';
import { errorMessageKey } from '../src/auth/error-message';
import { checkNewPassword, type PasswordFieldErrors } from '../src/auth/password-check';
import { useAuth } from '../src/auth/session';
import { t } from '../src/i18n';
import { AuthLayout } from '../src/ui/auth-layout';
import { LinkButton, PrimaryButton } from '../src/ui/buttons';
import { FormMessage } from '../src/ui/form-message';
import { TextField } from '../src/ui/text-field';
import { colors, fontSize, spacing } from '../src/ui/theme';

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
  [ERROR_CODES.PASSWORD_TOO_WEAK]: 'newPassword',
};

/**
 * Password change. Forced after a login with a temporary password (`passwordChangeRequired`);
 * a normal session may open it too (the S-18 settings entry comes later).
 */
export default function ChangePasswordScreen() {
  const { ready, session, signOut, changePassword } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<PasswordFieldErrors>({});
  const [messageKey, setMessageKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // A ref, not state: a second press before re-render must not send a second request.
  const busy = useRef(false);
  const currentRef = useRef<TextInputInstance>(null);
  const newRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);

  if (!ready) return null;
  if (!session) return <Redirect href="/login" />;

  const submit = async () => {
    if (busy.current) return;
    const errors = checkNewPassword({ currentPassword, newPassword, confirmPassword });
    setFieldErrors(errors);
    setMessageKey(null);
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
      if (code && field) {
        setFieldErrors({ [field]: t(`errors.${code}`) });
        if (field === 'currentPassword') {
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
    };

  return (
    <AuthLayout>
      <Text style={styles.title} accessibilityRole="header">
        {t('auth.changePassword.title')}
      </Text>
      {session.passwordChangeRequired ? (
        <Text style={styles.notice}>{t('auth.changePassword.requiredNotice')}</Text>
      ) : null}

      <TextField
        ref={currentRef}
        label={t('auth.changePassword.currentPassword')}
        value={currentPassword}
        onChangeText={onChange('currentPassword', setCurrentPassword)}
        error={fieldErrors.currentPassword}
        secureTextEntry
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
        // checkNewPassword rejects anything over the limit instead.
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="next"
        onSubmitEditing={() => confirmRef.current?.focus()}
      />
      <TextField
        ref={confirmRef}
        label={t('auth.changePassword.confirmPassword')}
        value={confirmPassword}
        onChangeText={onChange('confirmPassword', setConfirmPassword)}
        error={fieldErrors.confirmPassword}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
      />
      <Text style={styles.hint}>{t('auth.password.policyHint')}</Text>

      <FormMessage text={messageKey ? t(messageKey) : null} />
      <PrimaryButton
        title={t('auth.changePassword.submit')}
        onPress={() => void submit()}
        loading={submitting}
      />
      <View style={styles.linkRow}>
        <LinkButton
          role="button"
          title={t('settings.top.logout')}
          onPress={() => void signOut()}
          disabled={submitting}
        />
      </View>
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  title: {
    fontSize: fontSize.title,
    fontWeight: 'bold',
    color: colors.text,
    marginBottom: spacing.md,
  },
  notice: {
    fontSize: fontSize.body,
    color: colors.textMuted,
    lineHeight: 22,
    marginBottom: spacing.lg,
  },
  hint: {
    fontSize: fontSize.small,
    color: colors.textMuted,
    lineHeight: 18,
    marginBottom: spacing.lg,
  },
  linkRow: { marginTop: spacing.lg },
});
