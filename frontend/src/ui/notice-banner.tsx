import { StyleSheet, Text, View } from 'react-native';
import { colors, fontSize, radius, spacing } from './theme';

const CHECK = '\u2713';

/** Green success banner at the top of a screen (S-01 after a password reset). */
export function NoticeBanner({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <View
      testID="notice-banner"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={styles.banner}
    >
      <Text style={styles.text}>{CHECK}</Text>
      <Text style={[styles.text, styles.body]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.xs,
    backgroundColor: colors.success,
    borderRadius: radius - 4,
    paddingVertical: spacing.sm + spacing.xs,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.lg,
  },
  text: { color: colors.onPrimary, fontSize: fontSize.body, fontWeight: 'bold' },
  body: { flexShrink: 1 },
});
