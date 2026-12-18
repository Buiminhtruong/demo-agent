import { ERROR_CODES } from '@shisetsu/shared';
import { Redirect, router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import { ApiRequestError } from '../src/api/client';
import { errorMessageKey } from '../src/auth/error-message';
import { SUCCESS_NOTICES } from '../src/auth/notices';
import { homeHref } from '../src/auth/routes';
import { useAuth } from '../src/auth/session';
import { t } from '../src/i18n';
import { AuthLayout } from '../src/ui/auth-layout';
import { LinkButton, PrimaryButton } from '../src/ui/buttons';
import { FormMessage } from '../src/ui/form-message';
import { NoticeBanner } from '../src/ui/notice-banner';
import { TextField } from '../src/ui/text-field';
import { colors, fontSize, spacing } from '../src/ui/theme';

/** Matches the server limits of POST /auth/login. */
const MAX_EMPLOYEE_CODE = 64;
const MAX_PASSWORD = 256;

const LOGIN_MESSAGES = {
  [ERROR_CODES.INVALID_CREDENTIALS]: 'auth.login.invalidCredentials',
  [ERROR_CODES.ACCOUNT_LOCKED]: 'auth.login.locked',
};

interface FieldErrors {
  employeeCode?: string;
  password?: string;
}

/** S-01: employee code + password. */
export default function LoginScreen() {
  const { ready, session, notice, clearNotice, signIn } = useAuth();
  const [employeeCode, setEmployeeCode] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [messageKey, setMessageKey] = useState<string | null>(null);
  /** Green banner at the top (e.g. password reset done); stays until the next sign-in try. */
  const [bannerKey, setBannerKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // A ref, not state: a second press before re-render must not send a second request.
  const busy = useRef(false);
  const passwordRef = useRef<TextInputInstance>(null);

  // A message handed over by another screen: red (code expired, account locked) or a green
  // banner (password reset done).
  useEffect(() => {
    if (notice) {
      if (SUCCESS_NOTICES.has(notice)) setBannerKey(notice);
      else setMessageKey(notice);
      clearNotice();
    }
  }, [notice, clearNotice]);

  if (!ready) return null;
  if (session) return <Redirect href={homeHref(session)} />;

  const required = (labelKey: string) => t('common.required', { field: t(labelKey) });

  const submit = async () => {
    if (busy.current) return;
    const code = employeeCode.trim();
    const errors: FieldErrors = {};
    if (!code) errors.employeeCode = required('auth.login.employeeCode');
    if (!password) errors.password = required('auth.login.password');
    setFieldErrors(errors);
    setMessageKey(null);
    setBannerKey(null);
    if (errors.employeeCode || errors.password) return;

    busy.current = true;
    setSubmitting(true);
    try {
      const outcome = await signIn(code, password);
      // A session re-renders this screen into a redirect; a challenge goes to the code screen.
      if (outcome.kind === 'mfa') router.replace('/verify');
    } catch (err) {
      setMessageKey(errorMessageKey(err, LOGIN_MESSAGES));
      if (err instanceof ApiRequestError && err.code === ERROR_CODES.INVALID_CREDENTIALS) {
        setPassword('');
        passwordRef.current?.focus();
      }
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout footer={<Text style={styles.notice}>{t('auth.login.notice')}</Text>}>
      <NoticeBanner text={bannerKey ? t(bannerKey) : null} />
      <View style={styles.header}>
        <View testID="app-logo" style={styles.logo} />
        <Text style={styles.appName} accessibilityRole="header">
          {t('app.name')}
        </Text>
        <Text style={styles.tagline}>{t('app.tagline')}</Text>
      </View>

      <TextField
        label={t('auth.login.employeeCode')}
        placeholder={t('auth.login.employeeCodePlaceholder')}
        value={employeeCode}
        onChangeText={(v) => {
          setEmployeeCode(v);
          setFieldErrors((e) => ({ ...e, employeeCode: undefined }));
          setMessageKey(null);
        }}
        error={fieldErrors.employeeCode}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username"
        textContentType="username"
        maxLength={MAX_EMPLOYEE_CODE}
        returnKeyType="next"
        onSubmitEditing={() => passwordRef.current?.focus()}
      />
      <TextField
        ref={passwordRef}
        label={t('auth.login.password')}
        value={password}
        onChangeText={(v) => {
          setPassword(v);
          setFieldErrors((e) => ({ ...e, password: undefined }));
          setMessageKey(null);
        }}
        error={fieldErrors.password}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="current-password"
        textContentType="password"
        maxLength={MAX_PASSWORD}
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
      />

      <View style={styles.actions}>
        <FormMessage text={messageKey ? t(messageKey) : null} />
        <PrimaryButton
          title={t('auth.login.submit')}
          onPress={() => void submit()}
          loading={submitting}
        />
        <View style={styles.linkRow}>
          <LinkButton
            title={t('auth.login.forgotPassword')}
            onPress={() => router.push('/forgot-password')}
          />
        </View>
      </View>
    </AuthLayout>
  );
}

const LOGO_SIZE = 64;

const styles = StyleSheet.create({
  header: { alignItems: 'center', marginBottom: spacing.lg },
  logo: {
    width: LOGO_SIZE,
    height: LOGO_SIZE,
    borderRadius: 16,
    backgroundColor: colors.primary,
    marginBottom: spacing.lg,
  },
  appName: {
    fontSize: fontSize.title,
    fontWeight: 'bold',
    color: colors.text,
    textAlign: 'center',
    marginBottom: spacing.md,
  },
  tagline: { fontSize: fontSize.body, color: colors.textMuted, textAlign: 'center' },
  actions: { marginTop: spacing.sm },
  linkRow: { marginTop: spacing.lg },
  notice: { fontSize: fontSize.small, color: colors.textMuted, textAlign: 'center' },
});
