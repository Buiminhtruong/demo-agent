import ja from './ja.json';
import vi from './vi.json';

/** Registry of all UI languages. To add one: create `{lang}.json` here and add one line below. */
export const LOCALES = { ja, vi } as const;

export type Locale = keyof typeof LOCALES;

/** Reference locale: shipped language and fallback for missing keys. */
export const DEFAULT_LOCALE: Locale = 'ja';
