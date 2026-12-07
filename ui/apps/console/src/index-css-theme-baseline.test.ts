/**
 * The console and the component library draw the same baseline
 * (objectstack-ai/objectstack#40006).
 *
 * The console compiles its own stylesheet and does not load the library's
 * (`packages/components/src/index.css`), so the tokens the two share are
 * written in both. A page that renders `@object-ui/components` with only the
 * library sheet must show the same radius, palette, font, sidebar grey,
 * scrollbars and selection as the console; this test holds the two equal on
 * each, so a change to one sheet that forgets the other is red here.
 *
 * What is the console's own and stays apart: the brand accent (`--primary`,
 * `--ring`, `--sidebar-primary`, `--sidebar-ring`), which the console defines
 * once per mode in its base token block, its chart palette and its status
 * colours.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stripComments as strip } from '../../../scripts/js-comment-mask.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONSOLE = strip(fs.readFileSync(path.resolve(HERE, 'index.css'), 'utf8'));
const LIBRARY = strip(
  fs.readFileSync(path.resolve(HERE, '../../../packages/components/src/index.css'), 'utf8'),
);

/** Every top-level-or-nested block whose selector is exactly `selector`, concatenated. */
function blocks(css: string, selector: string): string {
  const out: string[] = [];
  const re = new RegExp(`(^|[\\s{}])${selector.replace(/[.*:]/g, '\\$&')}\\s*\\{`, 'g');
  for (const m of css.matchAll(re)) {
    const open = m.index! + m[0].length;
    let depth = 1;
    let i = open;
    while (depth > 0 && i < css.length) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') depth--;
      i++;
    }
    out.push(css.slice(open, i - 1));
  }
  return out.join('\n');
}

/** `name -> value` for every custom property declared in `block`. */
function declarations(block: string): Map<string, string> {
  return new Map(
    [...block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].replace(/\s+/g, ' ').trim()]),
  );
}

/** `property -> value` for the plain (non-custom) declarations in `block`. */
function properties(block: string): Map<string, string> {
  return new Map(
    [...block.matchAll(/(?:^|[;{\s])([a-z-]+)\s*:\s*([^;{}]+);/g)].map((m) => [
      m[1],
      m[2].replace(/\s+/g, ' ').trim(),
    ]),
  );
}

const SHARED_LIGHT = [
  '--radius',
  '--radius-md',
  '--radius-sm',
  '--background',
  '--secondary',
  '--muted',
  '--accent',
  '--border',
  '--input',
  '--sidebar',
];
const SHARED_DARK = [
  '--background',
  '--card',
  '--popover',
  '--secondary',
  '--muted',
  '--accent',
  '--border',
  '--input',
  '--sidebar',
];

describe('the console and the library share one baseline (#40006)', () => {
  it.each([
    [':root', SHARED_LIGHT],
    ['.dark', SHARED_DARK],
  ] as const)('%s tokens are equal in both sheets', (selector, names) => {
    const lib = declarations(blocks(LIBRARY, selector));
    const app = declarations(blocks(CONSOLE, selector));
    for (const name of names) {
      expect(lib.get(name), `library ${selector} ${name}`).toBeDefined();
      expect(app.get(name), `console ${selector} ${name}`).toBe(lib.get(name));
    }
  });

  it('the overlay elevation token is the same in both @theme blocks', () => {
    const lib = declarations(blocks(LIBRARY, '@theme')).get('--shadow-overlay');
    expect(lib).toBeDefined();
    expect(declarations(blocks(CONSOLE, '@theme')).get('--shadow-overlay')).toBe(lib);
  });

  it.each(['font-family', '-webkit-font-smoothing', 'letter-spacing'])(
    'the body %s is the same in both sheets',
    (property) => {
      const lib = properties(blocks(LIBRARY, 'body')).get(property);
      expect(lib).toBeDefined();
      expect(properties(blocks(CONSOLE, 'body')).get(property)).toBe(lib);
    },
  );

  it.each([
    ['::selection', 'background-color'],
    ['*', 'scrollbar-color'],
    ['*::-webkit-scrollbar-thumb', 'background-color'],
    ['*::-webkit-scrollbar-thumb:hover', 'background-color'],
  ])('%s %s is the same in both sheets, and drawn from a token', (selector, property) => {
    const lib = properties(blocks(LIBRARY, selector)).get(property);
    expect(lib).toMatch(/var\(--/);
    expect(properties(blocks(CONSOLE, selector)).get(property)).toBe(lib);
  });

  it.each([':root', '.dark'])(
    'the console defines each brand-accent token once in %s',
    (selector) => {
      const body = blocks(CONSOLE, selector);
      for (const name of ['--primary', '--ring', '--sidebar-primary', '--sidebar-ring']) {
        const hits = body.match(new RegExp(`(^|[\\s;{])${name}\\s*:`, 'g')) ?? [];
        expect(hits, `${selector} ${name}`).toHaveLength(1);
      }
      // ...and nowhere else in the sheet.
      const all = CONSOLE.match(/(^|[\s;{])--primary\s*:/g) ?? [];
      expect(all).toHaveLength(2);
    },
  );
});

/**
 * The boot splash paints before any stylesheet loads, so `index.html` inlines
 * the accent as a literal on its progress bar. Nothing read that copy before
 * item 19 of objectstack-ai/objectstack#40006: it kept the old blue while the
 * sheet moved. Each mode's literal must equal that mode's `--primary`.
 */
describe('the boot splash progress bar draws the sheet accent (#40006)', () => {
  const html = fs.readFileSync(path.resolve(HERE, '../index.html'), 'utf8');
  const style = strip(html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '');

  /** The one `background` of the rule whose whole selector is `selector` (a rule boundary before it). */
  function splashBackground(selector: string): string | undefined {
    const escaped = selector.replace(/[.*:[\]'=()#]/g, '\\$&').replace(/\s+/g, '\\s+');
    const rules = [...style.matchAll(new RegExp(`(?:^|[{}])\\s*${escaped}\\s*\\{([^}]*)\\}`, 'g'))];
    expect(rules, selector).toHaveLength(1);
    return rules[0][1].match(/(?:^|[;\s])background\s*:\s*([^;]+);/)?.[1].trim();
  }

  it.each([
    [':root', '#boot-splash .bs-fill'],
    ['.dark', ":root[data-boot-theme='dark'] #boot-splash .bs-fill"],
  ])('the %s accent is the literal on %s', (sheetSelector, splashSelector) => {
    const primary = declarations(blocks(CONSOLE, sheetSelector)).get('--primary');
    expect(primary).toBeTruthy();
    expect(splashBackground(splashSelector)).toBe(`hsl(${primary})`);
  });
});
