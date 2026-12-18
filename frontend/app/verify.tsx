import { ERROR_CODES, MFA_CODE_LENGTH, TRUSTED_DEVICE_DAYS } from '@shisetsu/shared';
import { Redirect } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View, type TextInputInstance } from 'react-native';
import { ApiRequestError } from '../src/api/client';
import { CODE_INPUT_MAX_LENGTH, localDeadline, normalizeCode } from '../src/auth/code';
import { errorMessageKey } from '../src/auth/error-message';
import { homeHref } from '../src/auth/routes';
import { useAuth } from '../src/auth/session';
import { t } from '../src/i18n';
import { AuthLayout } from '../src/ui/auth-layout';
import { LinkButton, PrimaryButton } from '../src/ui/buttons';
import { Checkbox } from '../src/ui/checkbox';
import { FormMessage } from '../src/ui/form-message';
import { colors, fontSize, radius, spacing } from '../src/ui/theme';

/** Errors after which the challenge is gone: back to login with this message. */
const LEAVE_MESSAGES: Partial<Record<string, string>> = {
  [ERROR_CODES.MFA_CHALLENGE_EXPIRED]: 'errors.MFA_CHALLENGE_EXPIRED',
  [ERROR_CODES.ACCOUNT_LOCKED]: 'auth.login.locked',
  [ERROR_CODES.TEMP_PASSWORD_EXPIRED]: 'errors.TEMP_PASSWORD_EXPIRED',
  [ERROR_CODES.MFA_UNAVAILABLE]: 'errors.MFA_UNAVAILABLE',
};

interface Message {
  key: string;
  tone: 'error' | 'info';
}

/** S-02: the 6-digit code emailed after the right password. */
export default function VerifyScreen() {
  const { ready, session, challenge, verifyCode, resendCode, leaveChallenge } = useAuth();
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(true);
  const [message, setMessage] = useState<Message | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  /** A later resend time told by the server (429), on top of the challenge's own. */
  const [serverLockUntil, setServerLockUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const busy = useRef(false);
  const inputRef = useRef<TextInputInstance>(null);

  // The server's resend time is turned into a wait counted on this device from the moment the
  // challenge arrived, capped at the cooldown: a device clock that is off must not lock longer.
  const challengeResendAt = useMemo(
    () => (challenge ? localDeadline(challenge.resendAvailableAt) : 0),
    [challenge],
  );
  const resendAt = Math.max(challengeResendAt, serverLockUntil);
  const secondsLeft = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const locked = secondsLeft > 0;

  // While resend is locked, re-render on each whole second before `resendAt` (so the count and
  // the unlock are on time, not up to a second late).
  useEffect(() => {
    if (!locked) return;
    let interval: ReturnType<typeof setInterval> | undefined;
    const remaining = resendAt - Date.now();
    const first = setTimeout(
      () => {
        setNow(Date.now());
        interval = setInterval(() => setNow(Date.now()), 1000);
      },
      remaining > 0 ? remaining % 1000 || 1000 : 0,
    );
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [locked, resendAt]);

  if (!ready) return null;
  if (session) return <Redirect href={homeHref(session)} />;
  if (!challenge) return <Redirect href="/login" />;

  /** Handles errors shared by verify and resend; returns true when handled. */
  const leaveOn = (err: unknown): boolean => {
    const key = err instanceof ApiRequestError ? LEAVE_MESSAGES[err.code] : undefined;
    if (!key) return false;
    leaveChallenge(key);
    return true;
  };

  const submit = async () => {
    if (busy.current || code.length !== MFA_CODE_LENGTH) return;
    busy.current = true;
    setSubmitting(true);
    setMessage(null);
    try {
      // On success the session re-renders this screen into a redirect.
      await verifyCode(code, remember);
    } catch (err) {
      if (leaveOn(err)) return;
      if (err instanceof ApiRequestError && err.code === ERROR_CODES.MFA_CODE_INVALID) {
        setMessage({ key: 'auth.twoFactor.invalidCode', tone: 'error' });
        setCode('');
        inputRef.current?.focus();
      } else {
        setMessage({ key: errorMessageKey(err), tone: 'error' });
      }
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  const resend = async () => {
    if (resending || locked) return;
    setResending(true);
    setMessage(null);
    try {
      await resendCode();
      setNow(Date.now());
      setMessage({ key: 'auth.twoFactor.resent', tone: 'info' });
    } catch (err) {
      if (leaveOn(err)) return;
      if (err instanceof ApiRequestError && err.code === ERROR_CODES.MFA_RESEND_TOO_SOON) {
        const at = localDeadline(String(err.details?.resendAvailableAt ?? ''));
        if (at > 0) setServerLockUntil(at);
        setNow(Date.now());
      }
      setMessage({ key: errorMessageKey(err), tone: 'error' });
    } finally {
      setResending(false);
    }
  };

  const digits = Array.from({ length: MFA_CODE_LENGTH }, (_, i) => code[i] ?? '');

  return (
    <AuthLayout>
      <Text style={styles.heading} accessibilityRole="header">
        {t('auth.twoFactor.heading')}
      </Text>
      <Text style={styles.sent}>
        {t('auth.twoFactor.sentCodeTo', { email: challenge.maskedEmail })}
      </Text>

      <View style={styles.codeArea}>
        <View
          style={styles.boxes}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          {digits.map((d, i) => (
            <View
              key={i}
              testID={`code-box-${i}`}
              style={[styles.box, i === code.length ? styles.boxActive : null]}
            >
              <Text style={styles.digit}>{d}</Text>
            </View>
          ))}
        </View>
        {/* One hidden input takes the keyboard, SMS/email autofill and paste for all 6 boxes. */}
        <TextInput
          ref={inputRef}
          accessibilityLabel={t('auth.twoFactor.codeLabel')}
          value={code}
          onChangeText={(v) => {
            setCode(normalizeCode(v));
            setMessage(null);
          }}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          // Room for pasted spaces / dashes ("482 913"); normalizeCode keeps at most 6 digits.
          maxLength={CODE_INPUT_MAX_LENGTH}
          autoFocus
          caretHidden
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
          style={styles.hiddenInput}
        />
      </View>

      <View style={styles.remember}>
        <Checkbox
          label={t('auth.twoFactor.rememberDevice', { days: TRUSTED_DEVICE_DAYS })}
          checked={remember}
          onChange={setRemember}
        />
      </View>

      <FormMessage text={message ? t(message.key) : null} tone={message?.tone} />
      <PrimaryButton
        title={t('auth.twoFactor.submit')}
        onPress={() => void submit()}
        disabled={code.length !== MFA_CODE_LENGTH}
        loading={submitting}
      />

      <View style={styles.resend}>
        <LinkButton
          title={t('auth.twoFactor.resend')}
          onPress={() => void resend()}
          disabled={locked || resending}
        />
        {locked ? (
          <Text style={styles.countdown}>
            {t('auth.twoFactor.resendIn', { seconds: secondsLeft })}
          </Text>
        ) : null}
      </View>
      <View style={styles.back}>
        <LinkButton
          title={t('auth.resetPassword.backToLogin')}
          onPress={() => leaveChallenge()}
          disabled={submitting}
        />
      </View>
    </AuthLayout>
  );
}

const BOX_SIZE = 48;

const styles = StyleSheet.create({
  heading: {
    fontSize: fontSize.title,
    fontWeight: 'bold',
    color: colors.text,
    marginBottom: spacing.md,
  },
  sent: {
    fontSize: fontSize.body,
    color: colors.textMuted,
    lineHeight: 22,
    marginBottom: spacing.lg,
  },
  codeArea: { position: 'relative', marginBottom: spacing.md },
  boxes: { flexDirection: 'row', justifyContent: 'space-between' },
  box: {
    width: BOX_SIZE,
    height: BOX_SIZE + 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius - 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  boxActive: { borderColor: colors.primary },
  digit: { fontSize: fontSize.title, color: colors.text },
  // Lies over the boxes so a tap on them focuses it; invisible but still focusable.
  hiddenInput: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: 0,
    color: 'transparent',
  },
  remember: { marginBottom: spacing.md },
  resend: { marginTop: spacing.lg, alignItems: 'center' },
  countdown: { fontSize: fontSize.small, color: colors.textMuted, marginTop: spacing.xs },
  back: { marginTop: spacing.sm, alignItems: 'center' },
});
