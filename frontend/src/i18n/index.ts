import { DEFAULT_LOCALE, LOCALES, type Locale } from './locales';

let current: Locale = DEFAULT_LOCALE;

export function availableLocales(): Locale[] {
  return Object.keys(LOCALES) as Locale[];
}

export function getLocale(): Locale {
  return current;
}

/** Switches the UI language. Unknown locale throws. */
export function setLocale(locale: Locale): void {
  if (!Object.prototype.hasOwnProperty.call(LOCALES, locale)) {
    throw new Error(`Unknown locale: ${String(locale)}`);
  }
  current = locale;
}

function lookup(tree: unknown, key: string): string | undefined {
  let node: unknown = tree;
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object' || !(part in node)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/**
 * Looks up text by dotted key (e.g. `health.ok`): current locale, then `ja`, then the key itself.
 * `{name}` placeholders are replaced from `params`; a missing param leaves `{name}` as is.
 */
export function t(key: string, params?: Record<string, string | number>): string {
  const text = lookup(LOCALES[current], key) ?? lookup(LOCALES[DEFAULT_LOCALE], key);
  if (text === undefined) return key;
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match,
  );
}
