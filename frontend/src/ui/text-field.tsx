import { forwardRef } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { colors, fontSize, radius, spacing } from './theme';

export interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  /** Visible label, also the accessibility label of the input. */
  label: string;
  /** Message under the input (already translated). */
  error?: string | null;
}

/** Label + input + optional error line under it. */
export const TextField = forwardRef<TextInputInstance, TextFieldProps>(function TextField(
  { label, error, ...inputProps },
  ref,
) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        placeholderTextColor={colors.textMuted}
        style={[styles.input, error ? styles.inputError : null]}
        {...inputProps}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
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
  inputError: { borderColor: colors.error },
  error: { color: colors.error, fontSize: fontSize.small, marginTop: spacing.xs },
});
