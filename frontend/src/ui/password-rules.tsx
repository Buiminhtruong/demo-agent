import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_KINDS,
  PASSWORD_MIN_LENGTH,
  checkPasswordRules,
  type PasswordKinds,
} from '@shisetsu/shared';
import { StyleSheet, Text, View } from 'react-native';
import { t } from '../i18n';
import { colors, fontSize, radius, spacing } from './theme';

/** Marks, not words: the same in every language. */
const MET = '\u2713';
const UNMET = '\u25CB';
const KIND_MISSING = '\u2013';
const SEPARATOR = ' \u00B7 ';

const KIND_LABELS: Record<keyof PasswordKinds, string> = {
  lower: 'auth.password.kindLower',
  upper: 'auth.password.kindUpper',
  digit: 'auth.password.kindDigit',
  symbol: 'auth.password.kindSymbol',
};

function Rule({ testID, met, text }: { testID: string; met: boolean; text: string }) {
  const tone = met ? styles.met : styles.unmet;
  return (
    <View testID={testID} style={styles.rule}>
      <Text style={[styles.mark, tone]}>{met ? MET : UNMET}</Text>
      <Text style={[styles.ruleText, tone]}>{text}</Text>
    </View>
  );
}

/**
 * Live checklist of the password policy (shared `checkPasswordRules`, the same rules as the
 * server): green ✓ when a rule is met, grey ○ when not, plus which kinds are used.
 */
export function PasswordRules({ value }: { value: string }) {
  const status = checkPasswordRules(value);
  const kinds = (Object.keys(KIND_LABELS) as (keyof PasswordKinds)[])
    .map((k) => [t(KIND_LABELS[k]), status.kinds[k] ? MET : KIND_MISSING].join(' '))
    .join(SEPARATOR);
  return (
    <View style={styles.box} accessibilityLiveRegion="polite">
      <Rule
        testID="rule-length"
        met={status.lengthOk}
        text={t('auth.password.ruleLength', { min: PASSWORD_MIN_LENGTH, max: PASSWORD_MAX_LENGTH })}
      />
      <Rule
        testID="rule-kinds"
        met={status.kindsOk}
        text={t('auth.password.ruleKinds', { min: PASSWORD_MIN_KINDS, count: status.kindCount })}
      />
      <Text style={styles.kinds}>{kinds}</Text>
    </View>
  );
}

/** Green "✓ match" line under the confirm field (the mismatch is that field's error). */
export function PasswordMatch({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return <Text style={styles.match}>{t('auth.password.match')}</Text>;
}

const styles = StyleSheet.create({
  box: {
    marginTop: spacing.sm,
    padding: spacing.sm + spacing.xs,
    borderRadius: radius - 4,
    backgroundColor: colors.subtleBackground,
  },
  rule: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: spacing.xs },
  mark: { width: 16, fontSize: fontSize.small },
  ruleText: { flex: 1, fontSize: fontSize.small, lineHeight: 18 },
  met: { color: colors.success },
  unmet: { color: colors.textMuted },
  kinds: { fontSize: fontSize.small, color: colors.textMuted, marginLeft: 16, lineHeight: 18 },
  match: { color: colors.success, fontSize: fontSize.small, marginTop: spacing.xs },
});
