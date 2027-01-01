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
 * objectstack#46904 — a printed dashboard lost content in two places: a floating
 * notice of the shell printed on every sheet, over the rows, and a wide table in
 * a half-width tile ran its last columns under the card beside it.
 *
 * REAL: `DashboardRenderer` from source, mounted in Chromium, its classes
 * compiled by Tailwind with the theme sheet, and the print block of
 * `packages/app-shell/src/styles.css`. Print media is emulated at the width an
 * A4 sheet leaves inside that block's 12 mm margins; the window stays desktop
 * wide, as it does when a person presses Print.
 *
 * The tables here fit an A4 sheet once their cells wrap. A table with more
 * columns than that is scaled down with its page by Chromium's own print
 * layout, which media emulation does not run.
 *
 * FIXTURES: the data source, and the floating surfaces, each a `fixed` box with
 * the attribute its component carries. That `UnheldPositionsNotice` carries
 * `data-print-hide` is pinned in its own test file.
 */

const REPO_ROOT = uiRoot();

const source = (rel: string) => path.join(REPO_ROOT, rel);

const DASHBOARD_RENDERER = source('packages/plugin-dashboard/src/DashboardRenderer.tsx');
// By path, the module `@object-ui/i18n` resolves to below, so this file holds
// no import statement naming a workspace package (the premise
// `scripts/__tests__/e2e-type-check.test.ts` pins for `e2e/`).
const I18N_ENTRY = source('packages/i18n/src/index.ts');
const THEME_CSS = source('packages/components/src/index.css');

const ENTRY = '\0print-dashboard-46904:entry';

/**
 * `@object-ui/<pkg>` to `packages/<pkg>/src`, and a subpath into that `src/`.
 * The one subpath whose file is not named for it is `types/zod`.
 */
function workspaceSources(): Plugin {
  return {
    name: 'print-dashboard-46904-workspace-src',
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
import { I18nProvider } from ${JSON.stringify(I18N_ENTRY)};
import { DashboardRenderer } from ${JSON.stringify(DASHBOARD_RENDERER)};
const NAMES = ['Northwind Trading Company', 'Contoso Manufacturing', 'Fabrikam Logistics Group', 'Adventure Works Cycles'];
const DIMS = { account: (i) => NAMES[i % 4] + ' ' + (i + 1), status: (i) => ['Active', 'On Hold', 'Completed'][i % 3], health: (i) => ['Green', 'Yellow', 'Red'][i % 3] };
const label = (n) => n.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const dataSource = {
  async queryDataset(_d, sel) {
    const dims = sel.dimensions || [];
    const rows = Array.from({ length: 12 }, (_, i) => ({
      ...Object.fromEntries(dims.map((d) => [d, DIMS[d](i)])),
      ...Object.fromEntries(sel.measures.map((m, k) => [m, 1250000.5 + i * 1000 * (k + 1)])),
    }));
    return { rows, fields: [...dims.map((d) => ({ name: d, label: label(d), type: 'string' })), ...sel.measures.map((m) => ({ name: m, label: label(m), type: 'number', format: '0,0.00' }))] };
  },
};
const t = (id, x, y, w, values, dimensions = ['account', 'status', 'health']) => ({ id, type: 'table', title: id, dataset: 'd', dimensions, values, layout: { x, y, w, h: 4 } });
const M = ['total_budget', 'total_spent', 'budget_remaining', 'open_invoices'];
const WIDGETS = [
  { id: 'metric1', type: 'metric', title: 'Total', dataset: 'd', values: ['total_budget'], layout: { x: 0, y: 0, w: 6, h: 1 } },
  { id: 'metric2', type: 'metric', title: 'Total', dataset: 'd', values: ['total_spent'], layout: { x: 6, y: 0, w: 6, h: 1 } },
  t('Half left', 0, 1, 6, M.slice(0, 3)),
  t('Half right', 6, 1, 6, M.slice(0, 2), ['account']),
  t('Wide', 0, 5, 12, M),
  { id: 'static', type: 'table', title: 'Static rows', layout: { x: 0, y: 9, w: 6, h: 4 }, options: { data: { items: Array.from({ length: 12 }, (_, i) => Object.fromEntries([['account', DIMS.account(i)], ...M.map((m) => [m, 1250000 + i])])) } } },
  { id: 'metric3', type: 'metric', title: 'Beside static', dataset: 'd', values: ['total_spent'], layout: { x: 6, y: 9, w: 6, h: 1 } },
];
const h = React.createElement;
createRoot(document.getElementById('root')).render(
  h(I18nProvider, { config: { defaultLanguage: 'en', detectBrowserLanguage: false } },
    h('main', { className: 'p-6' }, h(DashboardRenderer, { schema: { type: 'dashboard', name: 'd', label: 'D', columns: 12, widgets: WIDGETS }, dataSource }))));
`;
  return { name: 'print-dashboard-46904-entry', resolveId: (id) => (id === 'print-dashboard-46904:entry' ? ENTRY : null), load: (id) => (id === ENTRY ? code : null) };
}
/** Bundle the page once, from source, to one ES module held in memory. */
async function bundlePage(): Promise<string> {
  const result = await build({
    configFile: false,
    root: REPO_ROOT,
    // Out of the tree: this run must leave nothing behind in the checkout.
    cacheDir: path.join(os.tmpdir(), 'objectui-print-dashboard-46904'),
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
        input: 'print-dashboard-46904:entry',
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
  const css = compiler.build(candidates);
  // A stylesheet missing the rules under test would measure an unstyled tree
  // and could pass for the wrong reason.
  for (const needle of ['print\\:col-span-full', '--color-card']) {
    if (!css.includes(needle)) throw new Error(`Tailwind emitted nothing for ${needle}; the page would be unstyled.`);
  }
  return css;
}


/** The shell's floating surfaces, by the attribute the print block hides them with. */
const FLOATING = [
  'data-print-hide',
  'data-testid="chat-dock-launcher"',
  'data-testid="console-chatbot-fab"',
  'data-testid="action-result-panel"',
  'data-testid="phone-app-nav-bar"',
  'data-testid="mobile-fab-create"',
];

/** A4 less the two 12 mm margins, in CSS pixels. */
const SHEET_PX = 703;

test.describe('a printed dashboard keeps every row and column (objectstack#46904)', () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const floating = FLOATING.map((attr) => `<div ${attr} data-floating style="position:fixed;bottom:80px">Floating</div>`).join('');
    await page.setContent(`<!doctype html><html class="light"><head></head><body><div id="root"></div>${floating}</body></html>`);
    await page.addScriptTag({ content: await bundlePage(), type: 'module' });
    await page.waitForFunction(() => document.querySelectorAll('tbody').length === 4);
    const classes = await page.evaluate(() => [
      ...new Set([...document.querySelectorAll('[class]')].flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))),
    ]);
    await page.addStyleTag({ content: await tailwindFor(classes) });
    const shell = readFileSync(source('packages/app-shell/src/styles.css'), 'utf8');
    const printBlock = shell.slice(shell.indexOf('\n@media print {'));
    expect(printBlock).toContain('[data-print-hide]');
    await page.addStyleTag({ content: printBlock });
  });

  test('no floating surface prints, and no table cell leaves its card', async ({ page }) => {
    await expect(page.locator('[data-floating]:visible')).toHaveCount(FLOATING.length);

    await page.emulateMedia({ media: 'print' });
    await page.addStyleTag({ content: `html { width: ${SHEET_PX}px }` });
    await expect(page.locator('[data-floating]:visible')).toHaveCount(0);

    const tiles = await page.evaluate(() =>
      [...document.querySelectorAll('table')].map((table) => {
        const card = table.closest<HTMLElement>('.rounded-lg.shadow-sm')!;
        const box = card.getBoundingClientRect();
        const cells = [...table.querySelectorAll('th, td')];
        return {
          title: card.querySelector('[title]')?.textContent,
          width: box.width,
          columns: table.querySelectorAll('th').length,
          cellsOutside: cells.filter((cell) => cell.getBoundingClientRect().right > box.right + 1).length,
        };
      }),
    );
    expect(tiles.map((t) => [t.title, t.columns, t.cellsOutside])).toEqual([
      ['Half left', 6, 0],
      ['Half right', 3, 0],
      ['Wide', 7, 0],
      ['Static rows', 5, 0],
    ]);
    // The whole sheet, whatever part of the grid the tile has on screen.
    for (const tile of tiles) expect(tile.width, `${tile.title}`).toBe(SHEET_PX);
  });
});
