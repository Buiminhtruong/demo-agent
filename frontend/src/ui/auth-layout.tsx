import type { ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CARD_MAX_WIDTH, WIDE_BREAKPOINT, colors, radius, spacing } from './theme';

export interface AuthLayoutProps {
  children: ReactNode;
  /** Shown at the bottom of the screen (phone) or of the card (wide window). */
  footer?: ReactNode;
  /** Title bar at the top of the card (screens with a header); the card top gets shorter. */
  header?: ReactNode;
  /** Drawn over the page, e.g. a Toast at the bottom. */
  overlay?: ReactNode;
}

/**
 * Frame of the sign-in screens: full width with 24 px margins on phones; on wide windows
 * (PC web) a card of at most 400 px centred on a light grey page.
 */
export function AuthLayout({ children, footer, header, overlay }: AuthLayoutProps) {
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_BREAKPOINT;
  return (
    <SafeAreaView style={[styles.page, wide ? styles.pageWide : null]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[styles.scroll, wide ? styles.scrollWide : null]}
          keyboardShouldPersistTaps="handled"
        >
          <View
            testID="auth-card"
            style={[
              styles.card,
              wide ? styles.cardWide : null,
              header ? styles.cardWithHeader : null,
            ]}
          >
            {header}
            <View style={styles.body}>{children}</View>
            {footer ? <View style={styles.footer}>{footer}</View> : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      {overlay}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  page: { flex: 1, backgroundColor: colors.background },
  pageWide: { backgroundColor: colors.pageBackground },
  scroll: { flexGrow: 1 },
  scrollWide: { justifyContent: 'center', alignItems: 'center', padding: spacing.lg },
  card: {
    flexGrow: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xl * 2,
    paddingBottom: spacing.lg,
  },
  cardWide: {
    flexGrow: 0,
    width: '100%',
    maxWidth: CARD_MAX_WIDTH,
    backgroundColor: colors.background,
    borderRadius: radius + 4,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl + spacing.md,
    paddingBottom: spacing.xl,
  },
  cardWithHeader: { paddingTop: spacing.md },
  body: { flexGrow: 1 },
  footer: { paddingTop: spacing.xl },
});
