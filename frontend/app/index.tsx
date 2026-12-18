import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getHealth } from '../src/api/client';
import { homeHref } from '../src/auth/routes';
import { useAuth } from '../src/auth/session';
import { t } from '../src/i18n';
import { LinkButton } from '../src/ui/buttons';
import { FormMessage } from '../src/ui/form-message';
import { colors } from '../src/ui/theme';

type HealthState = 'checking' | 'ok' | 'error';

const MESSAGE_KEY: Record<HealthState, string> = {
  checking: 'health.checking',
  ok: 'health.ok',
  error: 'health.error',
};

/**
 * Entry route: not signed in → login; signed in → a placeholder home (app name, server status,
 * logout) until the chat list (S-04) exists.
 */
export default function HomeScreen() {
  const { ready, session, signOut } = useAuth();
  if (!ready) return null;
  if (!session) return <Redirect href="/login" />;
  const target = homeHref(session);
  if (target !== '/') return <Redirect href={target} />;
  return <SignedInHome onLogout={() => void signOut()} />;
}

function SignedInHome({ onLogout }: { onLogout: () => void }) {
  const { notice, clearNotice } = useAuth();
  const [state, setState] = useState<HealthState>('checking');
  /** A message handed over by the previous screen (e.g. password changed), shown once. */
  const [infoKey, setInfoKey] = useState<string | null>(null);

  useEffect(() => {
    if (notice) {
      setInfoKey(notice);
      clearNotice();
    }
  }, [notice, clearNotice]);

  useEffect(() => {
    let active = true;
    getHealth()
      .then(() => active && setState('ok'))
      .catch(() => active && setState('error'));
    return () => {
      active = false;
    };
  }, []);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{t('app.name')}</Text>
      <FormMessage text={infoKey ? t(infoKey) : null} tone="info" />
      <Text style={[styles.status, state === 'error' && styles.error]}>
        {t(MESSAGE_KEY[state])}
      </Text>
      <View style={styles.logout}>
        <LinkButton role="button" title={t('settings.top.logout')} onPress={onLogout} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: colors.background,
  },
  title: { fontSize: 28, fontWeight: 'bold', marginBottom: 16 },
  status: { fontSize: 16, textAlign: 'center' },
  error: { color: colors.error },
  logout: { marginTop: 32 },
});
