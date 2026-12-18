import { ERROR_CODES, PASSWORD_RESET_TTL_MINUTES } from '@shisetsu/shared';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import * as api from '../src/api/client';
import { ApiRequestError } from '../src/api/client';
import { deviceLabel } from '../src/auth/device';
import { errorMessageKey } from '../src/auth/error-message';
import { RESET_DONE_NOTICE } from '../src/auth/notices';
import { newPasswordFormState, type PasswordFieldErrors } from '../src/auth/password-check';
import { useAuth } from '../src/auth/session';
import { t } from '../src/i18n';
import { AuthLayout } from '../src/ui/auth-layout';
import { LinkButton, PrimaryButton } from '../src/ui/buttons';
import { FormMessage } from '../src/ui/form-message';
import { PasswordMatch, PasswordRules } from '../src/ui/password-rules';
import { TextField } from '../src/ui/text-field';
import { colors, fontSize, spacing } from '../src/ui/theme';

/** `noToken`: opened without a token (e.g. reloaded); `invalid`: the server refused it. */
type Step = 'form' | 'noToken' | 'invalid';

const ALERT_MARK = '!';

/** First value of a query parameter (a repeated `?token=` gives an array). */
function firstParam(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

/**
 * S-03b: new password from the emailed link (`/reset-password?token=…`). The token is kept in
 * memory only: never logged or stored, and removed from the URL once read.
 * On phones the link opens in the browser (deep link into the app comes later).
 */
export default function ResetPasswordScreen() {
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const { signOut } = useAuth();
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

  const form = newPasswordFormState(newPassword, confirmPassword);
  const backToLogin = () => router.replace('/login');
  const reveal = { show: t('auth.password.show'), hide: t('auth.password.hide') };

  const submit = async () => {
    if (busy.current || !form.valid) return;
    setFieldErrors({});
    setMessageKey(null);

    busy.current = true;
    setSubmitting(true);
    try {
      await api.confirmPasswordReset({ token, newPassword, device: deviceLabel() });
      // The server ended every session of this account: forget one saved here too, and leave
      // the success message for the login screen.
      await signOut({ localOnly: true, notice: RESET_DONE_NOTICE });
      router.replace('/login');
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === ERROR_CODES.RESET_TOKEN_INVALID) {
        setStep('invalid');
      } else if (err instanceof ApiRequestError && err.code === ERROR_CODES.PASSWORD_TOO_WEAK) {
        // Local rules already pass here: the server refused a guessable or reused password.
        setFieldErrors({ newPassword: t('auth.password.rejectedByServer') });
      } else {
        setMessageKey(errorMessageKey(err));
      }
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  if (step === 'invalid' || step === 'noToken') {
    return (
      <AuthLayout>
        <View style={styles.invalid}>
          <View testID="link-invalid-icon" style={styles.alertIcon}>
            <Text style={styles.alertMark}>{ALERT_MARK}</Text>
          </View>
          <Text style={styles.invalidTitle} accessibilityRole="header">
            {t('auth.setNewPassword.invalidTitle')}
          </Text>
          <Text style={styles.invalidText}>
            {step === 'invalid'
              ? t('auth.setNewPassword.invalidText', { minutes: PASSWORD_RESET_TTL_MINUTES })
              : t('auth.resetPassword.openLinkAgain')}
          </Text>
        </View>
        <PrimaryButton
          title={t('auth.setNewPassword.resendLink')}
          onPress={() => router.replace('/forgot-password')}
        />
        <View style={styles.linkRow}>
          <LinkButton title={t('auth.resetPassword.backToLogin')} onPress={backToLogin} />
        </View>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <Text style={styles.title} accessibilityRole="header">
        {t('auth.setNewPassword.title')}
      </Text>
      <Text style={styles.description}>{t('auth.setNewPassword.description')}</Text>

      <TextField
        label={t('auth.changePassword.newPassword')}
        value={newPassword}
        onChangeText={(v) => {
          setNewPassword(v);
          setFieldErrors({});
          setMessageKey(null);
        }}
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
        onChangeText={(v) => {
          setConfirmPassword(v);
          setMessageKey(null);
        }}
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
          title={t('auth.setNewPassword.submit')}
          onPress={() => void submit()}
          disabled={!form.valid}
          loading={submitting}
        />
      </View>
      <View style={styles.linkRow}>
        <LinkButton title={t('auth.resetPassword.backToLogin')} onPress={backToLogin} />
      </View>
    </AuthLayout>
  );
}

const ICON_SIZE = 56;

const styles = StyleSheet.create({
  title: {
    fontSize: fontSize.title,
    fontWeight: 'bold',
    color: colors.text,
    marginBottom: spacing.md,
  },
  description: {
    fontSize: fontSize.body,
    color: colors.textMuted,
    lineHeight: 22,
    marginBottom: spacing.lg,
  },
  actions: { marginTop: spacing.sm },
  linkRow: { marginTop: spacing.lg },
  invalid: { alignItems: 'center', marginTop: spacing.xl * 2, marginBottom: spacing.lg },
  alertIcon: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    borderRadius: ICON_SIZE / 2,
    backgroundColor: colors.errorBackground,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  alertMark: { color: colors.error, fontSize: 28, fontWeight: 'bold' },
  invalidTitle: {
    fontSize: fontSize.title - 4,
    fontWeight: 'bold',
    color: colors.text,
    textAlign: 'center',
    marginBottom: spacing.md,
  },
  invalidText: {
    fontSize: fontSize.body,
    color: colors.textMuted,
    lineHeight: 22,
    textAlign: 'center',
  },
});
