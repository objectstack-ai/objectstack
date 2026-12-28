import { test, expect, type Page } from '@playwright/test';
import { compile } from 'tailwindcss';
import { build, type Plugin, type Rollup } from 'vite';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { uiRoot } from '../scripts/ui-root.mjs';

/**
 * GEOMETRY pin for objectstack#46173: while the line grid of a document is
 * wider than the dialog it stands in, the buttons of a line (Open row,
 * Duplicate row, Remove row) are in view at the grid's end and take a click,
 * with nothing scrolled.
 *
 * A Playwright spec because jsdom and happy-dom have no layout engine: no
 * widths, no sticky offsets, no `elementFromPoint`. The bundling follows
 * `e2e/related-list-pinned-actions-width.spec.ts`.
 *
 * REAL: `LineItemsField` from the fields package inside the components
 * package's `Dialog`, bundled by Vite from their source files; the stylesheet
 * is real Tailwind over `packages/components/src/index.css`.
 *
 * FIXTURES: the columns and the lines are literals, and what a button asks for
 * is recorded on the page. Fonts are Chromium's fallbacks, so the assertions
 * are hits and overflow, not pixels.
 */

const REPO_ROOT = uiRoot();
const source = (rel: string) => path.join(REPO_ROOT, rel);

const THEME_CSS = source('packages/components/src/index.css');
// By path, never by package name: the e2e type-check program imports no workspace package.
const COMPONENTS = source('packages/components/src/index.ts');
const GRID = source('packages/fields/src/widgets/grid-field/GridFieldWidget.tsx');

interface Case {
  name: string;
  viewport: { width: number; height: number };
  dir: 'ltr' | 'rtl';
  /** The width of the dialog the grid stands in. */
  dialog: number;
  columns: 'wide' | 'few';
}

const DESKTOP = { width: 1280, height: 900 };
const CARD: Case = { name: 'dialog-1100', viewport: DESKTOP, dir: 'ltr', dialog: 1100, columns: 'wide' };
const RTL: Case = { ...CARD, name: 'dialog-1100-rtl', dir: 'rtl' };
const PHONE: Case = { name: 'phone-390', viewport: { width: 390, height: 844 }, dir: 'ltr', dialog: 390, columns: 'wide' };
const FITS: Case = { ...CARD, name: 'fits', columns: 'few' };

const ENTRY = '\0line-grid-actions:entry';

/** `@object-ui/<pkg>` to `packages/<pkg>/src`, and a subpath into that `src/`. */
function workspaceSources(): Plugin {
  return {
    name: 'line-grid-actions-workspace-src',
    enforce: 'pre',
    async resolveId(id, importer) {
      const m = /^@object-ui\/([a-z0-9-]+)(?:\/(.+))?$/.exec(id);
      if (!m) return null;
      const [, pkg, sub] = m;
      const target =
        pkg === 'types' && sub === 'zod'
          ? source('packages/types/src/zod/index.zod.ts')
          : source(`packages/${pkg}/src${sub ? `/${sub}` : ''}`);
      const resolved = await this.resolve(target, importer, { skipSelf: true });
      if (!resolved) throw new Error(`${id} did not resolve to a source file under ${target}`);
      return resolved;
    },
  };
}

/** The page: the case named by `window.__case`, mounted with the client renderer. */
function entry(): Plugin {
  const code = `
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { Dialog, DialogContent, DialogTitle } from ${JSON.stringify(COMPONENTS)};
import { GridFieldWidget } from ${JSON.stringify(GRID)};

const h = React.createElement;
const c = window.__case;
window.__asked = [];
const FEW = [
  { name: 'item', label: 'Item', type: 'text' },
  { name: 'quantity', label: 'Quantity', type: 'number' },
];
const WIDE = [
  ...FEW,
  { name: 'warehouse', label: 'Warehouse', type: 'text' },
  { name: 'needed_on', label: 'Needed on', type: 'date' },
  { name: 'unit_price', label: 'Unit price', type: 'number' },
  { name: 'supplier', label: 'Supplier', type: 'text' },
  { name: 'project', label: 'Project', type: 'text' },
  { name: 'stage', label: 'Stage', type: 'select', options: [{ label: 'Planned', value: 'planned' }, { label: 'Ordered', value: 'ordered' }] },
  { name: 'note', label: 'Note', type: 'text' },
];
const LINES = [1, 2, 3].map((i) => ({
  id: 'l' + i, item: 'Steel bracket ' + i, quantity: 10 * i, warehouse: 'East, bay ' + i, needed_on: '2026-12-2' + i,
  unit_price: 12.5 * i, supplier: 'Northwind Metals', project: 'Bridge ' + i, stage: 'planned',
  note: 'Deliver before noon at the north gate and call the site office first, the ramp is narrow',
}));
function Lines() {
  const [rows, setRows] = React.useState(LINES);
  return h(GridFieldWidget, {
    value: rows,
    onChange: (next) => { window.__asked.push(['lines', next.length]); setRows(next); },
    onRowExpand: (row) => { window.__asked.push(['open', row]); },
    field: { name: 'lines', type: 'grid', columns: c.columns === 'wide' ? WIDE : FEW, allowAdd: true, allowDelete: true },
  });
}
document.documentElement.dir = c.dir;
createRoot(document.getElementById('root')).render(
  h(Dialog, { open: true },
    h(DialogContent, { style: { width: c.dialog + 'px', maxWidth: c.dialog + 'px' }, 'aria-describedby': undefined },
      h(DialogTitle, null, 'New purchase request'),
      // The dialog is a CSS grid: without min-w-0 the lines would widen it and never scroll.
      h('div', { className: 'min-w-0' }, h(Lines)))),
);
`;
  return {
    name: 'line-grid-actions-entry',
    resolveId: (id) => (id === 'line-grid-actions:entry' ? ENTRY : null),
    load: (id) => (id === ENTRY ? code : null),
  };
}

/** Bundle the page once, from source, to one ES module held in memory. */
async function bundlePage(): Promise<string> {
  const result = await build({
    configFile: false,
    root: REPO_ROOT,
    // Out of the tree: this run must leave nothing behind in the checkout.
    cacheDir: path.join(os.tmpdir(), 'objectui-line-grid-actions'),
    logLevel: 'error',
    mode: 'production',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [workspaceSources(), entry()],
    build: {
      write: false,
      minify: false,
      target: 'es2022',
      modulePreload: false,
      reportCompressedSize: false,
      rollupOptions: {
        input: 'line-grid-actions:entry',
        output: { format: 'es', codeSplitting: false },
      },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rollup.RollupOutput[];
  const chunks = outputs.flatMap((o) => o.output).filter((o): o is Rollup.OutputChunk => o.type === 'chunk');
  if (chunks.length !== 1) throw new Error(`expected one bundled chunk, got ${chunks.length}`);
  return chunks[0].code;
}

/** The real theme sheet, compiled for the given class candidates. */
async function tailwindFor(candidates: string[]): Promise<string> {
  const requireFromComponents = createRequire(source('packages/components/package.json'));
  const twEntry = requireFromComponents.resolve('tailwindcss/index.css');
  const compiler = await compile(readFileSync(THEME_CSS, 'utf8'), {
    base: path.dirname(THEME_CSS),
    loadStylesheet: async (id: string, base: string) => {
      const file = id === 'tailwindcss' ? twEntry : path.resolve(base, id);
      return { path: file, base: path.dirname(file), content: readFileSync(file, 'utf8') };
    },
    loadModule: async (id: string) => {
      const file = requireFromComponents.resolve(id);
      const mod = await import(pathToFileURL(file).href);
      return { path: file, base: path.dirname(file), module: mod.default ?? mod };
    },
  });
  return compiler.build(candidates);
}

let bundle = '';

/** Compile the stylesheet until the page's class set stops growing. */
async function styleUntilStable(page: Page): Promise<void> {
  const compiled = new Set<string>();
  for (let round = 0; ; round++) {
    const candidates = await page.evaluate(() => [
      ...new Set(
        [...document.querySelectorAll('[class]')].flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/)).filter(Boolean),
      ),
    ]);
    if (round > 0 && candidates.every((cls) => compiled.has(cls))) break;
    if (round === 5) throw new Error('the page kept adding classes; the stylesheet never caught up');
    candidates.forEach((cls) => compiled.add(cls));
    const css = await tailwindFor([...compiled]);
    await page.evaluate((text) => {
      let sheet = document.getElementById('tailwind');
      if (!sheet) {
        sheet = document.createElement('style');
        sheet.id = 'tailwind';
        document.head.appendChild(sheet);
      }
      sheet.textContent = text;
    }, css);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
}

async function mount(page: Page, c: Case): Promise<void> {
  await page.setViewportSize(c.viewport);
  await page.setContent('<!doctype html><html><head><style>html,body{margin:0}</style></head><body><div id="root"></div></body></html>');
  await page.evaluate((value) => {
    (window as unknown as { __case: Case }).__case = value;
  }, c);
  await page.addScriptTag({ content: bundle, type: 'module' });
  await page.getByTestId('line-items').waitFor({ state: 'attached', timeout: 30_000 });
  await styleUntilStable(page);
  // The dialog opens with a zoom: a rectangle read before its end is a smaller one.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
}

const BUTTONS = ['line-items-expand-0', 'line-items-duplicate-0', 'line-items-remove-0'];

/** Whether each element answers at its own centre, and how far the grid is scrolled and overflows. */
async function read(page: Page, testids: string[]) {
  return page.evaluate((ids) => {
    const box = document.querySelector<HTMLElement>('[data-line-items-scroll]')!;
    const hit = (el: Element) => {
      const r = el.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!at && (at === el || el.contains(at));
    };
    return {
      overflows: box.scrollWidth - box.clientWidth,
      scrolled: Math.abs(box.scrollLeft),
      hits: Object.fromEntries(ids.map((id) => [id, hit(document.querySelector(`[data-testid="${id}"]`)!)])),
    };
  }, testids);
}

const asked = (page: Page) => page.evaluate(() => (window as unknown as { __asked: unknown[] }).__asked);

test.describe('the buttons of a line stay in view while its grid is wider than its space (objectstack#46173)', () => {
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    bundle = await bundlePage();
  });

  for (const c of [CARD, RTL, PHONE]) {
    test(`${c.name}: Open row, Duplicate and Remove are in view and take a click with nothing scrolled`, async ({ page }) => {
      await mount(page, c);
      const atRest = await read(page, BUTTONS);
      expect(atRest.overflows, 'the case is only one when the grid is wider than its space').toBeGreaterThan(100);
      expect(atRest.scrolled).toBe(0);
      expect(atRest.hits).toEqual(Object.fromEntries(BUTTONS.map((id) => [id, true])));
      // Opaque, or the columns passing beneath would show through the buttons.
      const fills = await page.evaluate(() =>
        ['[data-line-items-scroll]', 'thead th:last-child', 'tbody tr [data-line-actions]'].map((s) => getComputedStyle(document.querySelector(s)!).backgroundColor));
      expect(fills[0]).not.toMatch(/, 0\)$|transparent/);
      expect(new Set(fills)).toEqual(new Set([fills[0]]));

      // By position, not by locator: a locator's click would scroll the button into view first.
      for (const id of BUTTONS) {
        const at = (await page.getByTestId(id).boundingBox())!;
        await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
      }
      expect(await asked(page)).toEqual([['open', 0], ['lines', 4], ['lines', 3]]);
      expect((await read(page, [])).scrolled).toBe(0);
    });

    test(`${c.name}: the last column is reached by scrolling, and a cell the keyboard reaches is not under the buttons`, async ({ page }) => {
      await mount(page, c);
      /** The focused control of a cell: its cell's name, and how far it is from the buttons and from the box's start. */
      const focused = () => page.evaluate(() => {
        const el = document.activeElement?.closest<HTMLElement>('td:not([data-line-actions]) *');
        const cell = el?.closest('td');
        if (!el || !cell) return null;
        const rtl = document.documentElement.dir === 'rtl';
        const r = el.getBoundingClientRect();
        const pinned = document.querySelector<HTMLElement>('tbody tr [data-line-actions]')!.getBoundingClientRect();
        const box = document.querySelector<HTMLElement>('[data-line-items-scroll]')!.getBoundingClientRect();
        return {
          column: document.querySelectorAll('thead th')[(cell as HTMLTableCellElement).cellIndex].textContent,
          clear: Math.round(rtl ? r.left - pinned.right : pinned.left - r.right),
          inside: Math.round(rtl ? box.right - r.right : r.left - box.left),
        };
      });
      const walk = async (key: 'Tab' | 'Shift+Tab', until: string) => {
        const seen: string[] = [];
        for (let i = 0; i < 24; i++) {
          await page.keyboard.press(key);
          const at = await focused();
          if (!at) continue;
          seen.push(at.column!);
          expect(at.clear, `${key} to ${at.column}: clear of the pinned buttons`).toBeGreaterThanOrEqual(-1);
          expect(at.inside, `${key} to ${at.column}: not past the start of the grid`).toBeGreaterThanOrEqual(-1);
          if (at.column === until) break;
        }
        return seen;
      };
      await page.getByRole('textbox', { name: 'Item' }).first().focus();
      expect(await walk('Tab', 'Note')).toEqual(expect.arrayContaining(['Needed on', 'Stage', 'Note']));
      expect(await walk('Shift+Tab', 'Item')).toEqual(expect.arrayContaining(['Stage', 'Needed on', 'Item']));
      await page.evaluate(() => {
        const box = document.querySelector<HTMLElement>('[data-line-items-scroll]')!;
        box.scrollLeft = (document.documentElement.dir === 'rtl' ? -1 : 1) * box.scrollWidth;
      });
      const last = await page.evaluate(() => {
        const cell = document.querySelector('tbody tr td:nth-last-child(2)')!.getBoundingClientRect();
        const pinned = document.querySelector('tbody tr [data-line-actions]')!.getBoundingClientRect();
        return document.documentElement.dir === 'rtl' ? cell.left - pinned.right : pinned.left - cell.right;
      });
      // A box scrolls by whole pixels, and with some fonts the table is a fraction wider.
      expect(last).toBeGreaterThan(-1);
    });

    test(`${c.name}: a long text grown out of its cell stays under the buttons, and no key but Tab scrolls`, async ({ page }) => {
      await mount(page, c);
      await page.getByRole('textbox', { name: 'Note' }).first().focus();
      await styleUntilStable(page);
      // Scrolled back until the grown text stands where the buttons are.
      const { grown, before } = await page.evaluate(() => {
        const box = document.querySelector<HTMLElement>('[data-line-items-scroll]')!;
        const edge = document.documentElement.dir === 'rtl' ? 'right' : 'left';
        const input = document.activeElement as HTMLElement;
        const grown = input.getBoundingClientRect().width > input.closest('td')!.getBoundingClientRect().width || getComputedStyle(input).position === 'absolute';
        box.scrollLeft += input.getBoundingClientRect()[edge] - document.querySelector('tbody tr [data-line-actions]')!.getBoundingClientRect()[edge];
        return { grown, before: box.scrollLeft };
      });
      expect(grown).toBe(true);
      expect((await read(page, BUTTONS)).hits).toEqual(Object.fromEntries(BUTTONS.map((id) => [id, true])));
      for (const key of ['Shift', 'Control']) await page.keyboard.press(key);
      // Coming back with Ctrl+Tab, Alt+Tab or Cmd+Tab: the page gets the key's release only.
      for (const held of ['Control', 'Alt', 'Meta']) {
        await page.keyboard.down(held);
        await page.keyboard.up('Tab');
        await page.keyboard.up(held);
      }
      expect(await page.evaluate(() => document.querySelector('[data-line-items-scroll]')!.scrollLeft)).toBe(before);
    });
  }

  test('a grid that fits draws no seam, and draws one while columns remain past its edge', async ({ page }) => {
    const seam = () => page.evaluate(() => getComputedStyle(document.querySelector('tbody tr [data-line-actions]')!, '::before').opacity);
    await mount(page, FITS);
    expect((await read(page, [])).overflows).toBe(0);
    expect(await seam()).toBe('0');
    await mount(page, CARD);
    expect(await seam()).toBe('1');
  });
});
