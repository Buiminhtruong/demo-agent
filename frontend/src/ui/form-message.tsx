import { StyleSheet, Text } from 'react-native';
import { colors, fontSize, spacing } from './theme';

export interface FormMessageProps {
  /** Already translated text; nothing is shown when empty. */
  text: string | null;
  tone?: 'error' | 'info';
}

/** One-line result message of a form (red error or green info), announced to screen readers. */
export function FormMessage({ text, tone = 'error' }: FormMessageProps) {
  if (!text) return null;
  return (
    <Text
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[styles.message, tone === 'error' ? styles.error : styles.info]}
    >
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  message: { fontSize: fontSize.body, marginBottom: spacing.md, textAlign: 'center' },
  error: { color: colors.error },
  info: { color: colors.success },
});
