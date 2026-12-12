import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CURRENCIES } from '../../domain/money';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../../domain/categories';
import { en } from '../en';
import { fr } from '../fr';

/** Every leaf of a dictionary as "path → kind" (functions are called with sample values). */
function leaves(obj: unknown, path = ''): Map<string, unknown> {
  const out = new Map<string, unknown>();
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) for (const [p, leaf] of leaves(v, path ? `${path}.${k}` : k)) out.set(p, leaf);
  } else out.set(path, obj);
  return out;
}

describe('dictionaries', () => {
  const frLeaves = leaves(fr);
  const enLeaves = leaves(en);

  it('French and English have exactly the same keys', () => {
    expect([...enLeaves.keys()].sort()).toEqual([...frLeaves.keys()].sort());
  });

  it('no translation is empty and functions match', () => {
    for (const [path, v] of frLeaves) {
      const other = enLeaves.get(path);
      expect(typeof other, path).toBe(typeof v);
      if (typeof v === 'string') {
        expect(v.trim(), `fr ${path}`).not.toBe('');
        expect(String(other).trim(), `en ${path}`).not.toBe('');
      }
    }
  });

  it('covers every currency and default category', () => {
    for (const c of CURRENCIES) {
      expect(fr.currencies[c]).toBeTruthy();
      expect(en.currencies[c]).toBeTruthy();
    }
    for (const c of [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES, { key: 'fees' }]) {
      expect(fr.categories[c.key], c.key).toBeTruthy();
      expect(en.categories[c.key], c.key).toBeTruthy();
    }
    expect(fr.exports.csvHeader).toHaveLength(en.exports.csvHeader.length);
  });
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === '__tests__' ? [] : sourceFiles(p);
    return p.endsWith('.tsx') ? [p] : [];
  });
}

describe('screens', () => {
  it('contain no hard-coded user-facing text', () => {
    const root = join(__dirname, '..', '..');
    const offenders: string[] = [];
    for (const file of [...sourceFiles(join(root, 'app')), ...sourceFiles(join(root, 'ui'))]) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (line.trim().startsWith('//') || line.trim().startsWith('*')) return;
          // Words between JSX tags, or in text props.
          const jsxText = />\s*[A-Za-zÀ-ÿ]{2,}[^<{]*</.test(line);
          const textProp = /\b(label|placeholder|title|hint|suffix|noneLabel|centerTop|centerBottom|text)="[^"]*[A-Za-zÀ-ÿ]{2,}/.test(line);
          // A JSX child alone on its line ("Total" between an opening and a closing tag).
          // Capitalised or several words, so boolean props ("large", "stacked") do not count.
          const textLine = /^\s*(?:[A-ZÀ-Ý][A-Za-zÀ-ÿ’!?.:]*|[A-Za-zÀ-ÿ]+ [A-Za-zÀ-ÿ ’!?.:]+)$/.test(line);
          if (jsxText || textProp || textLine) offenders.push(`${file.slice(root.length)}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(offenders).toEqual([]);
  });
});
