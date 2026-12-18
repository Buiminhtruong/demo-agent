import { Redirect, router } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import * as api from '../src/api/client';
import { deviceLabel } from '../src/auth/device';
import { errorMessageKey } from '../src/auth/error-message';
import { homeHref } from '../src/auth/routes';
import { useAuth } from '../src/auth/session';
import { t } from '../src/i18n';
import { AuthLayout } from '../src/ui/auth-layout';
import { LinkButton, PrimaryButton } from '../src/ui/buttons';
import { FormMessage } from '../src/ui/form-message';
import { TextField } from '../src/ui/text-field';
import { colors, fontSize, radius, spacing } from '../src/ui/theme';

/** Matches the server limit of POST /auth/password-reset/request. */
const MAX_EMPLOYEE_CODE = 64;

interface Message {
  key: string;
  tone: 'error' | 'info';
}

/**
 * S-03: asks for a reset link by employee code. The answer is always the same "sent" message,
 * so the screen never tells whether the code exists.
 */
export default function ForgotPasswordScreen() {
  const { ready, session } = useAuth();
  const [employeeCode, setEmployeeCode] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // A ref, not state: a second press before re-render must not send a second request.
  const busy = useRef(false);

  if (!ready) return null;
  if (session) return <Redirect href={homeHref(session)} />;

  const submit = async () => {
    if (busy.current) return;
    const code = employeeCode.trim();
    setMessage(null);
    if (!code) {
      setFieldError(t('common.required', { field: t('auth.resetPassword.employeeCode') }));
      return;
    }
    setFieldError(null);

    busy.current = true;
    setSubmitting(true);
    try {
      await api.requestPasswordReset({ employeeCode: code, device: deviceLabel() });
      setMessage({ key: 'auth.resetPassword.sent', tone: 'info' });
    } catch (err) {
      setMessage({ key: errorMessageKey(err), tone: 'error' });
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout>
      <Text style={styles.title} accessibilityRole="header">
        {t('auth.resetPassword.title')}
      </Text>
      <Text style={styles.description}>{t('auth.resetPassword.description')}</Text>

      <TextField
        label={t('auth.resetPassword.employeeCode')}
        placeholder={t('auth.login.employeeCodePlaceholder')}
        value={employeeCode}
        onChangeText={(v) => {
          setEmployeeCode(v);
          setFieldError(null);
        }}
        error={fieldError}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username"
        textContentType="username"
        maxLength={MAX_EMPLOYEE_CODE}
        returnKeyType="send"
        onSubmitEditing={() => void submit()}
      />

      <FormMessage text={message ? t(message.key) : null} tone={message?.tone} />
      <PrimaryButton
        title={t('auth.resetPassword.submit')}
        onPress={() => void submit()}
        loading={submitting}
      />

      <View testID="no-email-hint" style={styles.hintBox}>
        <Text style={styles.hintText}>{t('auth.resetPassword.noEmailHint')}</Text>
      </View>

      <View style={styles.linkRow}>
        <LinkButton
          title={t('auth.resetPassword.backToLogin')}
          onPress={() => router.replace('/login')}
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
  description: {
    fontSize: fontSize.body,
    color: colors.textMuted,
    lineHeight: 22,
    marginBottom: spacing.lg,
  },
  hintBox: {
    marginTop: spacing.lg,
    padding: spacing.md,
    borderRadius: radius,
    backgroundColor: colors.infoBackground,
  },
  hintText: { fontSize: fontSize.body, color: colors.text, lineHeight: 22 },
  linkRow: { marginTop: spacing.lg },
});
