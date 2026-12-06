/**
 * The selected sidebar row is a neutral gray, nothing else (objectstack#39915).
 *
 * Both stylesheets that style `SidebarMenuButton`'s `data-active="true"` state
 * draw the selected row as a gray background a step deeper than the hover gray
 * (`--sidebar-accent`), with the ordinary sidebar text colour. The brand tint,
 * the brand text colour and the 2px leading bar (`::before`) are gone, and the
 * selected row does not change on hover. Focus-visible stays the ring
 * SidebarMenuButton draws, which these rules do not touch.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain-JS shared helper, intentionally untyped (`allowJs: false`)
import { stripComments } from '../../../../scripts/js-comment-mask.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const uiRoot = path.resolve(here, '../../../..');

const SHEETS = ['packages/components/src/index.css', 'apps/console/src/index.css'] as const;

const read = (rel: string): string => stripComments(fs.readFileSync(path.join(uiRoot, rel), 'utf8'));

/** Every rule whose selector names the selected menu button, as `{ selector, body }`. */
function activeRules(css: string): Array<{ selector: string; body: string }> {
  const rules: Array<{ selector: string; body: string }> = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of css.matchAll(re)) {
    const selector = m[1].trim();
    if (selector.includes('[data-sidebar="menu-button"][data-active="true"]')) rules.push({ selector, body: m[2] });
  }
  return rules;
}

describe.each(SHEETS)('%s — the selected sidebar row', (sheet) => {
  const rules = activeRules(read(sheet));

  it('is styled here (the rule this pin reads exists)', () => {
    expect(rules.length).toBeGreaterThan(0);
  });

  it('draws no leading bar', () => {
    expect(rules.filter((r) => r.selector.includes('::before'))).toEqual([]);
  });

  it('reads no brand colour', () => {
    for (const r of rules) expect(r.body).not.toMatch(/--primary/);
  });

  it('is a neutral gray a step deeper than the hover gray, in light and dark, unchanged on hover', () => {
    const light = rules.find((r) => !r.selector.includes('.dark'));
    const dark = rules.find((r) => r.selector.includes('.dark'));
    expect(light?.body).toMatch(/background-color:\s*hsl\(var\(--sidebar-foreground\) \/ 0\.08\)/);
    expect(light?.body).toMatch(/color:\s*hsl\(var\(--sidebar-accent-foreground\)\)/);
    expect(dark?.body).toMatch(/background-color:\s*hsl\(var\(--sidebar-foreground\) \/ 0\.12\)/);
    expect(light?.body).not.toMatch(/--sidebar-accent\)/);
    // The hover selector shares each body: hovering the selected row changes nothing.
    expect(light?.selector).toMatch(/\[data-active="true"\]:hover/);
    expect(dark?.selector).toMatch(/\[data-active="true"\]:hover/);
  });
});
