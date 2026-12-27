import { test, expect, type Browser, type Locator, type Page } from '@playwright/test';
import { compile } from 'tailwindcss';
import { build, type Plugin, type Rollup } from 'vite';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { uiRoot } from '../scripts/ui-root.mjs';

/**
 * objectstack#44064, on the REAL list in Chromium, wide with a mouse (1280)
 * and on a phone with touch (390):
 *
 *   - in the field list of Filter and of Sort, a press at the END of a row
 *     picks its field. Whether the button reaches the end of its row is a
 *     layout fact, and happy-dom lays nothing out. The field manager of the
 *     Options menu draws the same list with its own button in each row: it
 *     keeps its place;
 *   - "Clear filters" on an emptied list leaves keyboard focus on the
 *     toolbar's Filter, ringed after a key and not after a mouse.
 *
 * Reset remounts the list from the Console's page, which this page does not
 * draw: `ObjectView.resetFocus-44064.test.tsx` (app-shell) pins that half.
 *
 * REAL: `ListView` and `ObjectGrid` from source, bundled by Vite, and Tailwind
 * compiled for the classes on the page. FIXTURES: the data source is in memory,
 * the translator is the English defaults table, and animations are off. The
 * bundling follows `e2e/list-condition-row-35549.spec.ts`.
 */

const REPO_ROOT = uiRoot();
const source = (rel: string) => path.join(REPO_ROOT, rel);

const THEME_CSS = source('packages/components/src/index.css');
const LIST = source('packages/plugin-list/src/index.tsx');
const GRID = source('packages/plugin-grid/src/index.tsx');
const REACT = source('packages/react/src/index.ts');

const ENTRY = '\0list-focus-row:entry';

function workspaceSources(): Plugin {
  return {
    name: 'list-focus-row-workspace-src',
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

function entry(): Plugin {
  const code = `
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { SchemaRendererProvider } from ${JSON.stringify(REACT)};
import ${JSON.stringify(GRID)};
import { ListView } from ${JSON.stringify(LIST)};

const h = React.createElement;
const STAGES = [
  { value: 'prospecting', label: 'Prospecting', color: 'blue' },
  { value: 'proposal', label: 'Proposal', color: 'amber' },
  { value: 'negotiation', label: 'Negotiation', color: 'green' },
  { value: 'closed_won', label: 'Closed won', color: 'gray' },
  // No record has it: a filter on it empties the list.
  { value: 'on_hold', label: 'On hold', color: 'red' },
];
const DEFINITION = {
  name: 'deal',
  label: 'Deal',
  fields: {
    name: { type: 'text', label: 'Name' },
    stage: { type: 'select', label: 'Stage', options: STAGES },
    amount: { type: 'number', label: 'Amount' },
    close_date: { type: 'date', label: 'Close date' },
  },
};
const ROWS = Array.from({ length: 12 }, (_, i) => ({
  id: 'r' + i,
  name: 'Deal ' + i,
  stage: STAGES[i % 4].value,
  amount: (i * 7919) % 50000,
  close_date: '2026-0' + ((i % 9) + 1) + '-15',
}));

// The stage values the filter names ('in', or '=' per value, ORed for two),
// wherever the AST nests them; null when it names none.
function stageIn(node, found = []) {
  if (!Array.isArray(node)) return found.length ? found : null;
  if (node[0] === 'stage' && node[1] === 'in' && Array.isArray(node[2])) found.push(...node[2]);
  else if (node[0] === 'stage' && node[1] === '=') found.push(node[2]);
  else for (const child of node) stageIn(child, found);
  return found.length ? found : null;
}

const dataSource = {
  async find(_object, params) {
    const stages = stageIn(params?.$filter);
    const rows = stages ? ROWS.filter((r) => stages.includes(r.stage)) : [...ROWS];
    return { data: rows, total: rows.length };
  },
  async findOne() { return null; },
  async create(_o, d) { return d; },
  async update(_o, _id, d) { return d; },
  async delete() { return true; },
  async getObjectSchema() { return JSON.parse(JSON.stringify(DEFINITION)); },
};

const schema = {
  type: 'list-view',
  objectName: 'deal',
  viewType: 'grid',
  columns: [{ field: 'name' }, { field: 'stage' }, { field: 'amount' }],
};

// The reader's own filter, handed as the Console hands a link's.
const initialFilters = location.hash === '#emptied'
  ? { id: 'root', logic: 'and', conditions: [{ id: 'c1', field: 'stage', operator: 'equals', value: 'on_hold' }] }
  : undefined;

function Harness() {
  return h('div', { className: 'h-[700px] w-full bg-background text-foreground' },
    h(SchemaRendererProvider, { dataSource },
      h(ListView, { schema, dataSource, initialFilters })));
}

createRoot(document.getElementById('root')).render(h(Harness));
`;
  return {
    name: 'list-focus-row-entry',
    resolveId: (id) => (id === 'list-focus-row:entry' ? ENTRY : null),
    load: (id) => (id === ENTRY ? code : null),
  };
}

async function bundlePage(): Promise<string> {
  const result = await build({
    configFile: false,
    root: REPO_ROOT,
    cacheDir: path.join(os.tmpdir(), 'objectui-list-focus-row'),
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
        input: 'list-focus-row:entry',
        output: { format: 'es', codeSplitting: false },
      },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]) as Rollup.RollupOutput[];
  const chunks = outputs.flatMap((o) => o.output).filter((o): o is Rollup.OutputChunk => o.type === 'chunk');
  if (chunks.length !== 1) throw new Error(`expected one bundled chunk, got ${chunks.length}`);
  return chunks[0].code;
}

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
// Seeded with the popover's stacking class: Radix copies the content's computed
// z-index when it mounts, so the rule has to be there before the first one opens.
const compiled = new Set<string>(['z-50']);

/** Compile the stylesheet for every class now on the page (popovers included). */
async function style(page: Page): Promise<void> {
  for (let round = 0; ; round++) {
    const candidates: string[] = await page.evaluate(() => [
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

const WIDTHS = [1280, 390] as const;
type Width = (typeof WIDTHS)[number];

/** The list in a window of this width; the phone's has touch. */
async function open(browser: Browser, width: Width, hash = ''): Promise<Page> {
  const phone = width === 390;
  const context = await browser.newContext({ viewport: { width, height: 800 }, hasTouch: phone });
  const page = await context.newPage();
  // A localhost URL and not `setContent`: the list mints ids with
  // `crypto.randomUUID`, which only a secure context has.
  await page.route('http://localhost/list-focus-row', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>html,body{margin:0} *,*::before,*::after{animation:none!important;transition:none!important}</style></head><body><div id="root"></div></body></html>',
    }),
  );
  await page.goto(`http://localhost/list-focus-row${hash}`);
  await page.addScriptTag({ content: bundle, type: 'module' });
  await page.getByTestId(phone ? 'phone-filter-chip' : 'condition-add-filter').waitFor({ state: 'attached', timeout: 30_000 });
  await style(page);
  return page;
}

/** Click, then style whatever the click opened. */
async function click(page: Page, testId: string): Promise<void> {
  await page.getByTestId(testId).click();
  await style(page);
}

/** The list item a field's button is in. */
const rowOf = (page: Page, testId: string) => page.locator('li', { has: page.getByTestId(testId) });

/** Presses the last 8 px of a row, with a finger on the phone and a mouse on the desktop. */
async function pressEnd(page: Page, row: Locator, width: Width): Promise<void> {
  const box = (await row.boundingBox())!;
  expect(box.width).toBeGreaterThan(200);
  const x = box.x + box.width - 8;
  const y = box.y + box.height / 2;
  if (width === 390) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await style(page);
}

test.describe('the end of a row in the field list, and focus after Clear filters (objectstack#44064)', () => {
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    bundle = await bundlePage();
  });

  for (const width of WIDTHS) {
    const phone = width === 390;

    test(`${width}: a press at the end of a row in Filter picks the field`, async ({ browser }) => {
      test.setTimeout(120_000);
      const page = await open(browser, width);
      await click(page, phone ? 'phone-filter-chip' : 'condition-add-filter');
      if (phone) await click(page, 'phone-filter-add');
      const panel = phone ? 'phone-filter-step' : 'filter-panel';
      await pressEnd(page, rowOf(page, `${panel}-fields-item-stage`), width);
      await expect(page.getByTestId(`${panel}-values-option-negotiation`)).toBeVisible();
    });

    test(`${width}: a press at the end of a row in Sort picks the field`, async ({ browser }) => {
      test.setTimeout(120_000);
      const page = await open(browser, width);
      await click(page, phone ? 'phone-sort-chip' : 'condition-sort');
      if (phone) await click(page, 'sort-builder-add');
      await pressEnd(page, rowOf(page, phone ? 'phone-sort-add-fields-item-amount' : 'sort-panel-fields-item-amount'), width);
      if (phone) await expect(page.getByTestId('sort-builder-row')).toHaveCount(1);
      else await expect(page.getByTestId('condition-sort')).toHaveText('Sorted by Amount');
    });

    test(`${width}: Clear filters leaves focus on the toolbar's Filter`, async ({ browser }) => {
      test.setTimeout(120_000);
      for (const by of ['key', 'pointer'] as const) {
        const page = await open(browser, width, '#emptied');
        const clear = page.getByTestId('empty-state-clear-filters');
        await expect(clear).toBeVisible();
        if (by === 'key') await clear.press('Enter');
        else if (phone) await clear.tap();
        else await clear.click();
        const filter = page.getByTestId(phone ? 'phone-filter-chip' : 'condition-add-filter');
        await expect(filter).toBeFocused();
        expect(await filter.evaluate((el) => el.matches(':focus-visible')), by).toBe(by === 'key');
        await page.context().close();
      }
    });
  }

  test("1280: the field manager's rows keep their own button at the end", async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await open(browser, 1280);
    await click(page, 'toolbar-display-trigger');
    const list = 'options-columns-list';
    const row = (await page.getByTestId(`${list}-row-stage`).boundingBox())!;
    const name = (await page.getByTestId(`${list}-item-stage`).boundingBox())!;
    const hide = (await page.getByTestId(`${list}-hide-stage`).boundingBox())!;
    expect(hide.x).toBeGreaterThanOrEqual(name.x + name.width);
    expect(hide.x + hide.width).toBeCloseTo(row.x + row.width, 0);
    // A press at the row's end hides the field, as it did.
    await pressEnd(page, page.getByTestId(`${list}-row-stage`), 1280);
    await expect(page.getByRole('columnheader', { name: /Stage/ })).toHaveCount(0);
  });
});
