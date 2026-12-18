/** Shared look of the app (UI spec page 1: blue primary, light grey borders, rounded corners). */
export const colors = {
  primary: '#1F6FDE',
  primaryPressed: '#1A5DBA',
  primaryDisabled: '#A6C4F0',
  border: '#D0D5DD',
  text: '#101828',
  textMuted: '#667085',
  error: '#D92D20',
  success: '#067647',
  background: '#FFFFFF',
  pageBackground: '#F2F4F7',
  /** Light blue box behind help text (S-03 "no email" hint). */
  infoBackground: '#EEF4FD',
  /** Amber notice box (S-18a temporary password). */
  warningBackground: '#FFF8E6',
  warningBorder: '#F5C26B',
  /** Pink box and light red circle behind error content (S-18a lock warning, S-03b invalid link). */
  errorBackground: '#FEF0EF',
  /** Light grey box behind the password rules. */
  subtleBackground: '#F7F8FA',
  /** Dark snackbar at the bottom of the screen. */
  toastBackground: '#2B3442',
  onPrimary: '#FFFFFF',
} as const;

export const radius = 12;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
} as const;

export const fontSize = {
  small: 12,
  body: 14,
  input: 16,
  title: 22,
} as const;

/** From this window width the auth screens show a centred card (web on PC, tablets). */
export const WIDE_BREAKPOINT = 768;
/** Maximum card width on wide windows. */
export const CARD_MAX_WIDTH = 400;
