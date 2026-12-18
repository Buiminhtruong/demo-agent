import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider } from '../src/auth/session';
import { t } from '../src/i18n';

export default function RootLayout() {
  return (
    <AuthProvider>
      <Stack screenOptions={{ headerShown: false, title: t('app.name') }} />
      <StatusBar style="auto" />
    </AuthProvider>
  );
}
