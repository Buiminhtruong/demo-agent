/**
 * Guard against UI text written directly in screens: all visible copy must come from
 * `locales/*.json` through `t()`. Pure function so it can be unit-tested on inline samples.
 */

export interface HardcodedTextHit {
  line: number;
  text: string;
}

/** Letters that exist in Vietnamese only (base letters with horns/breves plus tone-marked vowels). */
export const VIETNAMESE_ONLY_LETTERS =
  /[ăâđêôơưĂÂĐÊÔƠƯàáảãạèéẻẽẹìíỉĩịòóỏõọùúủũụýỳỷỹỵÀÁÃÈÉÌÍÒÓÕÙÚÝĩĨũŨẠ-ỹ]/;

const VIETNAMESE_RUN = new RegExp(
  `${VIETNAMESE_ONLY_LETTERS.source}[^\\s'"\`<>{}]*`,
  'u',
);

/** Props whose literal value is shown to the user. */
const TEXT_PROPS = 'title|placeholder|label|accessibilityLabel|alt';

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

export function findHardcodedText(source: string): HardcodedTextHit[] {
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

  // 1. Literal text between JSX tags: `>text<`. Code-ish characters rule out arrows, generics and comparisons.
  for (const m of code.matchAll(/>([^<>{}=;&|]+)</g)) {
    const text = m[1];
    if (text.trim() === '') continue;
    const offset = m.index + 1 + (text.length - text.trimStart().length);
    add(offset, text.trim());
  }

  // 2. Literal strings in user-visible props (`placeholder="x"`) or option keys (`title: 'x'`).
  const prop = new RegExp(`\\b(?:${TEXT_PROPS})\\s*[=:]\\s*(?:"([^"\\n]*)"|'([^'\\n]*)')`, 'g');
  for (const m of code.matchAll(prop)) {
    const text = m[1] ?? m[2] ?? '';
    if (text.trim() === '') continue;
    add(m.index, text);
  }

  // 3. Vietnamese-only letters anywhere in code.
  const lines = code.split('\n');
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
