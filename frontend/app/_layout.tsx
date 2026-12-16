import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { t } from '../src/i18n';

export default function RootLayout() {
  return (
    <>
      <Stack screenOptions={{ headerShown: false, title: t('app.name') }} />
      <StatusBar style="auto" />
    </>
  );
}
