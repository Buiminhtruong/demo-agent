import { StyleSheet, Text } from 'react-native';
import { colors, fontSize, radius, spacing } from './theme';

/**
 * Dark snackbar over the bottom of the screen. Pass it as the `overlay` of AuthLayout;
 * the screen decides when it goes away.
 */
export function Toast({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <Text
      testID="toast"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={styles.toast}
    >
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    bottom: spacing.lg,
    backgroundColor: colors.toastBackground,
    color: colors.onPrimary,
    fontSize: fontSize.body,
    lineHeight: 20,
    textAlign: 'center',
    borderRadius: radius - 4,
    paddingVertical: spacing.sm + spacing.xs,
    paddingHorizontal: spacing.md,
    overflow: 'hidden',
  },
});
