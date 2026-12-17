import * as fs from 'fs';
import * as path from 'path';
import { ERROR_CODES, ROLES } from '@shisetsu/shared';
import { LOCALES, DEFAULT_LOCALE } from './locales';
import { VIETNAMESE_ONLY_LETTERS } from './hardcoded-text';

type Tree = { [key: string]: string | Tree };

/** Flattens a nested locale tree into `a.b.c -> value` (non-string leaves keep their raw value). */
function flatten(node: unknown, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (node !== null && typeof node === 'object' && !Array.isArray(node)) {
    for (const [k, v] of Object.entries(node as Tree)) {
      const key = prefix ? `${prefix}.${k}` : k;
      // Arrays are leaves on purpose, so the "non-empty string" check rejects them.
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, flatten(v, key));
      else out[key] = v;
    }
  }
  return out;
}

const placeholders = (s: string): string[] =>
  [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

const reference = flatten(LOCALES[DEFAULT_LOCALE]);
const names = Object.keys(LOCALES) as (keyof typeof LOCALES)[];

describe('locale registry', () => {
  it('registers every locales/*.json file', () => {
    const files = fs
      .readdirSync(path.join(__dirname, 'locales'))
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace(/\.json$/, ''))
      .sort();
    expect([...names].sort()).toEqual(files);
  });

  it('uses ja as the default locale and registers it', () => {
    expect(DEFAULT_LOCALE).toBe('ja');
    expect(names).toContain('ja');
  });
});

describe.each(names)('locale %s', (name) => {
  const flat = flatten(LOCALES[name]);

  it('has exactly the same keys as ja', () => {
    expect(Object.keys(flat).sort()).toEqual(Object.keys(reference).sort());
  });

  it('has only non-empty string values', () => {
    const bad = Object.entries(flat)
      .filter(([, v]) => typeof v !== 'string' || v.trim() === '')
      .map(([k]) => k);
    expect(bad).toEqual([]);
  });

  it('has the same placeholders as ja for every key', () => {
    const mismatched = Object.keys(reference)
      .filter((k) => typeof flat[k] === 'string' && typeof reference[k] === 'string')
      .filter((k) => placeholders(flat[k] as string).join() !== placeholders(reference[k] as string).join());
    expect(mismatched).toEqual([]);
  });
});

describe('shared enums have texts', () => {
  it('has errors.<CODE> for every ERROR_CODES value', () => {
    const missing = Object.values(ERROR_CODES).filter(
      (code) => typeof reference[`errors.${code}`] !== 'string',
    );
    expect(missing).toEqual([]);
  });

  it('has roles.<role> for every ROLES value', () => {
    const missing = ROLES.filter((role) => typeof reference[`roles.${role}`] !== 'string');
    expect(missing).toEqual([]);
  });
});

describe('ja copy', () => {
  it('contains no Vietnamese-only letters (untranslated copy)', () => {
    const bad = Object.entries(flatten(LOCALES.ja))
      .filter(([, v]) => typeof v === 'string' && VIETNAMESE_ONLY_LETTERS.test(v))
      .map(([k]) => k);
    expect(bad).toEqual([]);
  });
});
