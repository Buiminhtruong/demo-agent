import { Redirect } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { useAuth } from '../src/auth/session';
import { t } from '../src/i18n';
import { AuthLayout } from '../src/ui/auth-layout';
import { LinkButton } from '../src/ui/buttons';
import { colors, fontSize, spacing } from '../src/ui/theme';

/**
 * Password change placeholder (built in #22232). Until then the only way out is back to the
 * login screen, which signs out (a temporary-password session cannot use the app anyway).
 */
export default function ChangePasswordScreen() {
  const { ready, session, signOut } = useAuth();
  if (!ready) return null;
  if (!session) return <Redirect href="/login" />;
  return (
    <AuthLayout>
      <Text style={styles.title} accessibilityRole="header">
        {t('auth.changePassword.title')}
      </Text>
      <LinkButton title={t('auth.resetPassword.backToLogin')} onPress={() => void signOut()} />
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
});
