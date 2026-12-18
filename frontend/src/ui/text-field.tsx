import { forwardRef, useState, type ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { colors, fontSize, radius, spacing } from './theme';

export interface TextFieldProps extends Omit<TextInputProps, 'style' | 'children'> {
  /** Visible label, also the accessibility label of the input. */
  label: string;
  /** Message under the input (already translated). */
  error?: string | null;
  /**
   * Show/hide button inside the field (right side) for a `secureTextEntry` input.
   * Texts are already translated.
   */
  revealLabels?: { show: string; hide: string };
  /** Extra content under the input and its error (e.g. password rules). */
  children?: ReactNode;
}

/** Label + input + optional error line under it. */
export const TextField = forwardRef<TextInputInstance, TextFieldProps>(function TextField(
  { label, error, revealLabels, children, secureTextEntry, ...inputProps },
  ref,
) {
  const [revealed, setRevealed] = useState(false);
  const toggle = revealLabels && secureTextEntry;
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>{label}</Text>
      <View>
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          placeholderTextColor={colors.textMuted}
          style={[
            styles.input,
            toggle ? styles.inputWithToggle : null,
            error ? styles.inputError : null,
          ]}
          secureTextEntry={secureTextEntry && !revealed}
          {...inputProps}
        />
        {toggle ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={revealed ? revealLabels.hide : revealLabels.show}
            onPress={() => setRevealed((v) => !v)}
            hitSlop={8}
            style={styles.toggle}
          >
            <Text style={styles.toggleText}>
              {revealed ? revealLabels.hide : revealLabels.show}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {children}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { marginBottom: spacing.md },
  label: { fontSize: fontSize.body, color: colors.text, marginBottom: spacing.sm },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    fontSize: fontSize.input,
    color: colors.text,
    backgroundColor: colors.background,
  },
  inputWithToggle: { paddingRight: 64 },
  inputError: { borderColor: colors.error },
  toggle: {
    position: 'absolute',
    right: spacing.md,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },
  toggleText: { color: colors.primary, fontSize: fontSize.body },
  error: { color: colors.error, fontSize: fontSize.small, marginTop: spacing.xs },
});
