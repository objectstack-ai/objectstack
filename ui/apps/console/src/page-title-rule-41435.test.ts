/**
 * The page title's one stylesheet rule (ADR-0167 D3 / D6 / D7,
 * objectstack#41435): `.page-title` is 24px on a 32px line from 768px up and
 * 20px on a 28px line below it, semibold, and is written the same in both
 * sheets the type tokens live in, the console's and the component library's.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stripComments as strip } from '../../../scripts/js-comment-mask.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHEETS = {
  console: strip(fs.readFileSync(path.resolve(HERE, 'index.css'), 'utf8')),
  library: strip(fs.readFileSync(path.resolve(HERE, '../../../packages/components/src/index.css'), 'utf8')),
};

/** The `@layer components { … }` block that holds `.page-title`, whitespace-folded. */
function pageTitleBlock(css: string): string {
  const start = css.indexOf('@layer components {\n  .page-title');
  expect(start, 'no @layer components block opening with .page-title').toBeGreaterThan(-1);
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1).replace(/\s+/g, ' ');
  }
  throw new Error('unbalanced .page-title block');
}

describe('objectstack#41435 — the page title rule', () => {
  it('is the same rule in both sheets', () => {
    expect(pageTitleBlock(SHEETS.library)).toBe(pageTitleBlock(SHEETS.console));
  });

  it('is 20 / 28px semibold below 768px and 24 / 32px from 768px up', () => {
    const block = pageTitleBlock(SHEETS.console);
    expect(block).toMatch(/^@layer components \{ \.page-title \{ font-size: 1\.25rem; line-height: 1\.75rem; font-weight: 600;/);
    expect(block).toContain('@media (min-width: 768px) { .page-title { font-size: 1.5rem; line-height: 2rem; } }');
  });
});
