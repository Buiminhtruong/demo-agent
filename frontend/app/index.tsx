import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getHealth } from '../src/api/client';
import { t } from '../src/i18n';

type HealthState = 'checking' | 'ok' | 'error';

const MESSAGE_KEY: Record<HealthState, string> = {
  checking: 'health.checking',
  ok: 'health.ok',
  error: 'health.error',
};

export default function HomeScreen() {
  const [state, setState] = useState<HealthState>('checking');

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
      <Text style={[styles.status, state === 'error' && styles.error]}>
        {t(MESSAGE_KEY[state])}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: '#fff',
  },
  title: { fontSize: 28, fontWeight: 'bold', marginBottom: 16 },
  status: { fontSize: 16, textAlign: 'center' },
  error: { color: '#b00020' },
});
