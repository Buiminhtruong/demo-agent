/**
 * Guard against UI text written directly in screens: all visible copy must come from
 * `locales/*.json` through `t()`. Pure function so it can be unit-tested on inline samples.
 */

export interface HardcodedTextHit {
  line: number;
  text: string;
}

/** Letters that exist in Vietnamese only (base letters with horns/breves plus tone-marked vowels). */
export const VIETNAMESE_ONLY_LETTERS = new RegExp(
  // Built from code points so this file itself stays free of Vietnamese letters.
  `[${[
    0x103, 0xe2, 0x111, 0xea, 0xf4, 0x1a1, 0x1b0, 0x102, 0xc2, 0x110, 0xca, 0xd4, 0x1a0, 0x1af,
    0xe0, 0xe1, 0xe3, 0xe8, 0xe9, 0xec, 0xed, 0xf2, 0xf3, 0xf5, 0xf9, 0xfa, 0xfd, 0x129, 0x169,
    0xc0, 0xc1, 0xc3, 0xc8, 0xc9, 0xcc, 0xcd, 0xd2, 0xd3, 0xd5, 0xd9, 0xda, 0xdd, 0x128, 0x168,
  ]
    .map((c) => String.fromCharCode(c))
    .join('')}${String.fromCharCode(0x1ea0)}-${String.fromCharCode(0x1ef9)}]`,
);

/** Hiragana, katakana, CJK ideographs (incl. extension A) and half-width kana. */
export const JAPANESE_LETTERS = new RegExp(
  `[${[
    [0x3040, 0x30ff],
    [0x3400, 0x4dbf],
    [0x4e00, 0x9fff],
    [0xff66, 0xff9f],
  ]
    .map(([a, b]) => `${String.fromCharCode(a)}-${String.fromCharCode(b)}`)
    .join('')}]`,
);

const VIETNAMESE_RUN =new RegExp(
  `${VIETNAMESE_ONLY_LETTERS.source}[^\\s'"\`<>{}]*`,
  'u',
);

/** Props whose literal value is shown to the user. */
const TEXT_PROPS = 'title|label|placeholder|hint|alt';

/** Replaces comments with spaces (newlines kept) so line numbers stay correct. */
function stripComments(source: string): string {
  const blank = (m: string) => m.replace(/[^\n]/g, ' ');
  return source
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/(^|[\s;{}(),])\/\/[^\n]*/g, (m, lead: string) => lead + blank(m.slice(lead.length)));
}

function lineOf(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (source.charCodeAt(i) === 10) line++;
  return line;
}

/** Index of the `}` matching the `{` at `open`, or -1. */
function matchBrace(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

/** Characters that never appear in plain JSX text but do in code that merely contains `>`. */
const CODE_LIKE = /[=;&|()]/;

/** A quoted or backtick string literal. */
const LITERAL = '"[^"\\n]*"|\'[^\'\\n]*\'|`[^`]*`';

const stripQuotes = (lit: string) => lit.slice(1, -1);

export interface FindOptions {
  /** Skip the JSX rules (for non-JSX `.ts` files); literal and Vietnamese-letter rules still run. */
  skipJsx?: boolean;
}

export function findHardcodedText(source: string, options: FindOptions = {}): HardcodedTextHit[] {
  const code = stripComments(source);
  const hits: HardcodedTextHit[] = [];
  const seen = new Set<string>();
  const add = (index: number, text: string) => {
    const hit = { line: lineOf(code, index), text };
    const id = `${hit.line}|${hit.text}`;
    if (!seen.has(id)) {
      seen.add(id);
      hits.push(hit);
    }
  };

  if (!options.skipJsx) {
    // 1. Literal text in JSX children: after a `>`, and after each `{...}` that follows such text.
    const reportText = (start: number, text: string) => {
      if (text.trim() === '') return;
      add(start + (text.length - text.trimStart().length), text.trim());
    };
    const textRe = />([^<>{}]*)([<{])/g;
    let m: RegExpExecArray | null;
    while ((m = textRe.exec(code))) {
      if (CODE_LIKE.test(m[1])) continue;
      reportText(m.index + 1, m[1]);
      let end = m.index + 1 + m[1].length;
      let term = m[2];
      while (term === '{') {
        const close = matchBrace(code, end);
        if (close < 0) break;
        const next = /^([^<>{}]*)([<{])/.exec(code.slice(close + 1));
        if (!next || CODE_LIKE.test(next[1])) break;
        reportText(close + 1, next[1]);
        end = close + 1 + next[1].length;
        term = next[2];
      }
      textRe.lastIndex = end;
    }

    // 1b. A string literal as a child: `{'x'}` / `{`x`}` (a `{' '}` spacer is whitespace, so ignored).
    const child = new RegExp(`[>}]\\s*\\{\\s*(${LITERAL})\\s*\\}`, 'g');
    for (const c of code.matchAll(child)) {
      reportText(c.index + c[0].indexOf(c[1]) + 1, stripQuotes(c[1]));
    }

    // 2. Literal strings in user-visible props (`placeholder="x"`, `title={'x'}`) or option keys (`headerTitle: 'x'`).
    const prop = new RegExp(`\\b[\\w-]*(?:${TEXT_PROPS})\\s*[=:]\\s*\\{?\\s*(${LITERAL})`, 'gi');
    for (const p of code.matchAll(prop)) {
      const text = stripQuotes(p[1]);
      if (text.trim() === '') continue;
      add(p.index, text);
    }
  }

  const lines = code.split('\n');
  const reportLine = (i: number) => {
    // Skip lines already reported by earlier rules to avoid noise.
    if (hits.some((h) => h.line === i + 1)) return;
    hits.push({ line: i + 1, text: lines[i].trim() });
  };

  // 3. Japanese string literals anywhere in code (e.g. `Alert.alert('...')`).
  const literal = new RegExp(LITERAL, 'g');
  for (const l of code.matchAll(literal)) {
    if (JAPANESE_LETTERS.test(l[0])) reportLine(lineOf(code, l.index) - 1);
  }

  // 4. Vietnamese-only letters anywhere in code.
  lines.forEach((text, i) => {
    const m = VIETNAMESE_RUN.exec(text);
    if (!m) return;
    const id = `${i + 1}|${text.trim()}`;
    if (seen.has(id)) return;
    // Skip lines already reported by rules 1-2 on the same text to avoid noise.
    if (hits.some((h) => h.line === i + 1)) return;
    seen.add(id);
    hits.push({ line: i + 1, text: text.trim() });
  });

  return hits.sort((a, b) => a.line - b.line);
}
