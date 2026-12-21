import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider } from '../src/auth/session';
import { t } from '../src/i18n';
import { RealtimeProvider } from '../src/realtime/provider';

export default function RootLayout() {
  return (
    <AuthProvider>
      <RealtimeProvider>
        <Stack screenOptions={{ headerShown: false, title: t('app.name') }} />
        <StatusBar style="auto" />
      </RealtimeProvider>
    </AuthProvider>
  );
}
