import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';
import { colors, fontSize, radius, spacing } from './theme';

export interface ButtonProps {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  /** Shows a spinner and blocks presses. */
  loading?: boolean;
}

/** Full-width blue button. */
export function PrimaryButton({ title, onPress, disabled = false, loading = false }: ButtonProps) {
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.primary,
        pressed && !inactive ? styles.primaryPressed : null,
        disabled && !loading ? styles.primaryDisabled : null,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={colors.onPrimary} />
      ) : (
        <Text style={styles.primaryText}>{title}</Text>
      )}
    </Pressable>
  );
}

export interface LinkButtonProps extends Omit<ButtonProps, 'loading'> {
  /** 'link' for navigation (default), 'button' for an action such as logout. */
  role?: 'link' | 'button';
  /** 'danger' draws the text red (e.g. logout). */
  tone?: 'default' | 'danger';
}

/** Text-styled button (centred). */
export function LinkButton({
  title,
  onPress,
  disabled = false,
  role = 'link',
  tone = 'default',
}: LinkButtonProps) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={8}
      style={styles.link}
    >
      <Text
        style={[
          styles.linkText,
          tone === 'danger' ? styles.linkDanger : null,
          disabled ? styles.linkDisabled : null,
        ]}
      >
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  primary: {
    backgroundColor: colors.primary,
    borderRadius: radius,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  primaryPressed: { backgroundColor: colors.primaryPressed },
  primaryDisabled: { backgroundColor: colors.primaryDisabled },
  primaryText: { color: colors.onPrimary, fontSize: fontSize.input, fontWeight: 'bold' },
  link: { alignSelf: 'center', paddingVertical: spacing.sm },
  linkText: { color: colors.primary, fontSize: fontSize.body },
  linkDanger: { color: colors.error },
  linkDisabled: { color: colors.textMuted },
});
