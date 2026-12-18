import { ERROR_CODES } from '@shisetsu/shared';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import * as api from '../src/api/client';
import { ApiRequestError } from '../src/api/client';
import { deviceLabel } from '../src/auth/device';
import { errorMessageKey } from '../src/auth/error-message';
import { checkNewPassword, type PasswordFieldErrors } from '../src/auth/password-check';
import { useAuth } from '../src/auth/session';
import { t } from '../src/i18n';
import { AuthLayout } from '../src/ui/auth-layout';
import { LinkButton, PrimaryButton } from '../src/ui/buttons';
import { FormMessage } from '../src/ui/form-message';
import { TextField } from '../src/ui/text-field';
import { colors, fontSize, spacing } from '../src/ui/theme';

/** `noToken`: opened without a token (e.g. reloaded); `invalid`: the server refused it. */
type Step = 'form' | 'noToken' | 'invalid' | 'done';

/** First value of a query parameter (a repeated `?token=` gives an array). */
function firstParam(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

/**
 * New password from the emailed link (`/reset-password?token=…`). The token is kept in memory
 * only: never logged or stored, and removed from the URL once the password is set.
 * On phones the link opens in the browser (deep link into the app comes later).
 */
export default function ResetPasswordScreen() {
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const { session, signOut } = useAuth();
  // Read once into state: the URL drops the token right after, the screen keeps it.
  const [token] = useState(() => firstParam(params.token));
  const [step, setStep] = useState<Step>(token ? 'form' : 'noToken');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<PasswordFieldErrors>({});
  const [messageKey, setMessageKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // A ref, not state: a second press before re-render must not send a second request.
  const busy = useRef(false);
  const confirmRef = useRef<TextInputInstance>(null);

  const navigation = useNavigation<{ setParams(params: { token?: string }): void }>();
  const hasTokenParam = params.token !== undefined;
  // Take the token out of the address bar as soon as it is read (web history, screenshots).
  // The screen's own navigation object works on the first render, the global router does not.
  useEffect(() => {
    if (hasTokenParam) navigation.setParams({ token: undefined });
  }, [hasTokenParam, navigation]);

  const backToLogin = () => router.replace('/login');

  const submit = async () => {
    if (busy.current) return;
    const errors = checkNewPassword({ newPassword, confirmPassword });
    setFieldErrors(errors);
    setMessageKey(null);
    if (Object.keys(errors).length > 0) return;

    busy.current = true;
    setSubmitting(true);
    try {
      await api.confirmPasswordReset({ token, newPassword, device: deviceLabel() });
      // The server ended every session of this account: forget one saved here.
      if (session) await signOut({ localOnly: true });
      setStep('done');
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === ERROR_CODES.RESET_TOKEN_INVALID) {
        setStep('invalid');
      } else if (err instanceof ApiRequestError && err.code === ERROR_CODES.PASSWORD_TOO_WEAK) {
        setFieldErrors({ newPassword: t('errors.PASSWORD_TOO_WEAK') });
      } else {
        setMessageKey(errorMessageKey(err));
      }
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  const title = (
    <Text style={styles.title} accessibilityRole="header">
      {t('auth.resetPassword.title')}
    </Text>
  );

  if (step === 'invalid' || step === 'noToken') {
    return (
      <AuthLayout>
        {title}
        <FormMessage
          text={t(
            step === 'invalid' ? 'errors.RESET_TOKEN_INVALID' : 'auth.resetPassword.openLinkAgain',
          )}
        />
        <LinkButton
          title={t('auth.resetPassword.title')}
          onPress={() => router.replace('/forgot-password')}
        />
        <LinkButton title={t('auth.resetPassword.backToLogin')} onPress={backToLogin} />
      </AuthLayout>
    );
  }

  if (step === 'done') {
    return (
      <AuthLayout>
        {title}
        <FormMessage text={t('auth.changePassword.success')} tone="info" />
        <PrimaryButton title={t('auth.resetPassword.backToLogin')} onPress={backToLogin} />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      {title}
      <TextField
        label={t('auth.changePassword.newPassword')}
        value={newPassword}
        onChangeText={(v) => {
          setNewPassword(v);
          setFieldErrors((e) => ({ ...e, newPassword: undefined }));
          setMessageKey(null);
        }}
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
        onChangeText={(v) => {
          setConfirmPassword(v);
          setFieldErrors((e) => ({ ...e, confirmPassword: undefined }));
          setMessageKey(null);
        }}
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
        <LinkButton title={t('auth.resetPassword.backToLogin')} onPress={backToLogin} />
      </View>
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  title: {
    fontSize: fontSize.title,
    fontWeight: 'bold',
    color: colors.text,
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
