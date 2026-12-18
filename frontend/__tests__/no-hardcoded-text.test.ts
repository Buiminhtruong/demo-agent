import * as fs from 'fs';
import * as path from 'path';
import { findHardcodedText } from '../src/i18n/hardcoded-text';

const ROOT = path.resolve(__dirname, '..');

function collect(dir: string, match: (name: string) => boolean): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      files.push(...collect(full, match));
    } else if (match(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

const dirs = [path.join(ROOT, 'app'), path.join(ROOT, 'src')];
const isTsx = (n: string) => n.endsWith('.tsx') && !n.endsWith('.test.tsx');
const isTs = (n: string) => n.endsWith('.ts') && !n.endsWith('.test.ts') && !n.endsWith('.d.ts');
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join('/');

describe('no hardcoded UI text', () => {
  const tsxFiles = dirs.flatMap((d) => collect(d, isTsx));
  const tsFiles = dirs.flatMap((d) => collect(d, isTs));

  it('scans at least the known screens', () => {
    expect(tsxFiles.map(rel)).toEqual(
      expect.arrayContaining([
        'app/index.tsx',
        'app/_layout.tsx',
        'app/login.tsx',
        'app/verify.tsx',
        'app/forgot-password.tsx',
        'app/change-password.tsx',
        'app/reset-password.tsx',
        'src/auth/session.tsx',
        'src/ui/text-field.tsx',
      ]),
    );
  });

  it('finds no literal text, literal text props or Vietnamese letters in screens', () => {
    const problems: string[] = [];
    for (const file of tsxFiles) {
      for (const hit of findHardcodedText(fs.readFileSync(file, 'utf8'))) {
        problems.push(`${rel(file)}:${hit.line} ${hit.text}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('finds no Vietnamese letters or Japanese literals in non-JSX source files', () => {
    const problems: string[] = [];
    for (const file of tsFiles) {
      const hits = findHardcodedText(fs.readFileSync(file, 'utf8'), { skipJsx: true });
      for (const hit of hits) problems.push(`${rel(file)}:${hit.line} ${hit.text}`);
    }
    expect(problems).toEqual([]);
  });
});
