import { router } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { t } from '../src/i18n';
import { AuthLayout } from '../src/ui/auth-layout';
import { LinkButton } from '../src/ui/buttons';
import { colors, fontSize, spacing } from '../src/ui/theme';

/** S-03 placeholder (built in #22232): title and a way back to the login screen. */
export default function ForgotPasswordScreen() {
  return (
    <AuthLayout>
      <Text style={styles.title} accessibilityRole="header">
        {t('auth.resetPassword.title')}
      </Text>
      <LinkButton
        title={t('auth.resetPassword.backToLogin')}
        onPress={() => router.replace('/login')}
      />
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
