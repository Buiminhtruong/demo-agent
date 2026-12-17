import * as fs from 'fs';
import * as path from 'path';
import { findHardcodedText } from '../src/i18n/hardcoded-text';

const ROOT = path.resolve(__dirname, '..');

function collect(dir: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      files.push(...collect(full));
    } else if (entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')) {
      files.push(full);
    }
  }
  return files;
}

describe('no hardcoded UI text', () => {
  const files = [...collect(path.join(ROOT, 'app')), ...collect(path.join(ROOT, 'src'))];

  it('scans at least the known screens', () => {
    const rel = files.map((f) => path.relative(ROOT, f).split(path.sep).join('/'));
    expect(rel).toEqual(expect.arrayContaining(['app/index.tsx', 'app/_layout.tsx']));
  });

  it('finds no literal text, literal text props or Vietnamese letters in screens', () => {
    const problems: string[] = [];
    for (const file of files) {
      const rel = path.relative(ROOT, file).split(path.sep).join('/');
      for (const hit of findHardcodedText(fs.readFileSync(file, 'utf8'))) {
        problems.push(`${rel}:${hit.line} ${hit.text}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
