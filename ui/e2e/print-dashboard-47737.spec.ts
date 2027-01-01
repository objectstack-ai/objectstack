import { test, expect } from '@playwright/test';
import { compile } from 'tailwindcss';
import { build, type Plugin, type Rollup } from 'vite';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { uiRoot } from '../scripts/ui-root.mjs';

/**
 * objectstack#47737 — a printed chart kept the pixel width it was drawn at on
 * screen: in a half-width tile it ran past its card. And a chart card cut by the
 * end of a sheet printed its chart over the cards after it.
 *
 * REAL: `DashboardRenderer` and the charts from source, mounted in Chromium, the
 * classes compiled by Tailwind with the theme sheet, and the print block of
 * `packages/app-shell/src/styles.css`.
 *
 * Emulated print media measures the drawing against its card. There the page
 * still runs and Recharts would measure again, which a printed page cannot do,
 * so `ResizeObserver` is silenced once the charts are drawn.
 *
 * A tooltip is read by its box: Recharts keeps it, hidden, while it is closed.
 *
 * FIXTURE: the data source.
 */

const REPO_ROOT = uiRoot();

const source = (rel: string) => path.join(REPO_ROOT, rel);

const DASHBOARD_RENDERER = source('packages/plugin-dashboard/src/DashboardRenderer.tsx');
// By path, the module `@object-ui/i18n` resolves to below, so this file holds
// no import statement naming a workspace package (the premise
// `scripts/__tests__/e2e-type-check.test.ts` pins for `e2e/`).
const CHARTS_ENTRY = source('packages/plugin-charts/src/index.tsx');
const I18N_ENTRY = source('packages/i18n/src/index.ts');
const THEME_CSS = source('packages/components/src/index.css');

const ENTRY = '\0print-dashboard-47737:entry';

/**
 * `@object-ui/<pkg>` to `packages/<pkg>/src`, and a subpath into that `src/`.
 * The one subpath whose file is not named for it is `types/zod`.
 */
function workspaceSources(): Plugin {
  return {
    name: 'print-dashboard-47737-workspace-src',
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
// Also registers the chart the dashboard draws.
import { ChartBarRenderer } from ${JSON.stringify(CHARTS_ENTRY)};
const dataSource = {
  async queryDataset() {
    const rows = ['Backlog', 'To do', 'In progress', 'In review', 'Done'].map((status, i) => ({ status, tasks: 3 + i * 2 }));
    return { rows, fields: [{ name: 'status', label: 'Status', type: 'string' }, { name: 'tasks', label: 'Tasks', type: 'number' }] };
  },
};
const KINDS = ['bar', 'horizontal-bar', 'line', 'area', 'pie', 'donut', 'funnel', 'radar', 'treemap', 'sankey'];
const WIDGETS = KINDS.map((type, i) => ({ id: type, type, title: type, dataset: 'd', dimensions: ['status'], values: ['tasks'], layout: { x: (i % 2) * 6, y: Math.floor(i / 2) * 4, w: 6, h: 4 } }));
const h = React.createElement;
createRoot(document.getElementById('root')).render(
  h(I18nProvider, { config: { defaultLanguage: 'en', detectBrowserLanguage: false } },
    h('main', { className: 'p-6' }, h(DashboardRenderer, { schema: { type: 'dashboard', name: 'd', label: 'D', columns: 12, widgets: WIDGETS }, dataSource }),
      // A \`bar-chart\` block, which draws in a container of its own.
      h('div', { className: 'w-1/2', 'data-bar-block': '' }, h(ChartBarRenderer, { schema: { type: 'bar-chart', data: [{ name: 'Backlog', value: 3 }, { name: 'To do', value: 5 }, { name: 'Done', value: 9 }] } })))));
`;
  return { name: 'print-dashboard-47737-entry', resolveId: (id) => (id === 'print-dashboard-47737:entry' ? ENTRY : null), load: (id) => (id === ENTRY ? code : null) };
}
/** Bundle the page once, from source, to one ES module held in memory. */
async function bundlePage(): Promise<string> {
  const result = await build({
    configFile: false,
    root: REPO_ROOT,
    // Out of the tree: this run must leave nothing behind in the checkout.
    cacheDir: path.join(os.tmpdir(), 'objectui-print-dashboard-47737'),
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
        input: 'print-dashboard-47737:entry',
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
  for (const needle of ['backdrop-blur-sm', '--color-card']) {
    if (!css.includes(needle)) throw new Error(`Tailwind emitted nothing for ${needle}; the page would be unstyled.`);
  }
  return css;
}


/** A4 less the two 12 mm margins, in CSS pixels. */
const SHEET_PX = 703;
const KINDS = 10;
/** The dashboard's charts and the `bar-chart` block. */
const DRAWINGS = KINDS + 1;

for (const width of [1440, 390]) {
  test(`a chart prints whole inside its card, from a window ${width} px wide (objectstack#47737)`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => {
      const Native = window.ResizeObserver;
      window.ResizeObserver = class extends Native {
        constructor(callback: ResizeObserverCallback) {
          super((entries, observer) => {
            if (!document.documentElement.hasAttribute('data-printing')) callback(entries, observer);
          });
        }
      };
    });
    await page.goto('about:blank');
    await page.setContent('<!doctype html><html class="light"><head></head><body><div id="root"></div></body></html>');
    await page.addScriptTag({ content: await bundlePage(), type: 'module' });
    await page.waitForFunction((n) => document.querySelectorAll('[data-slot=chart]').length === n, KINDS, { timeout: 30_000 });
    const classes = await page.evaluate(() => [
      ...new Set([...document.querySelectorAll('[class]')].flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))),
    ]);
    await page.addStyleTag({ content: await tailwindFor(classes) });
    const shell = readFileSync(source('packages/app-shell/src/styles.css'), 'utf8');
    await page.addStyleTag({ content: shell.slice(shell.indexOf('\n@media print {')) });
    await page.waitForFunction((n) => document.querySelectorAll('.recharts-wrapper > svg').length === n, DRAWINGS, { timeout: 30_000 });

    const measure = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('.recharts-wrapper > svg')].map((svg) => {
          const card = svg.closest<HTMLElement>('.rounded-lg.shadow-sm');
          const place = svg.closest('.recharts-responsive-container')!.getBoundingClientRect();
          const box = svg.getBoundingClientRect();
          const legend = svg.parentElement!.querySelector('.recharts-legend-wrapper')?.getBoundingClientRect();
          const tooltip = svg.parentElement!.querySelector('.recharts-tooltip-wrapper');
          return {
            kind: card ? card.querySelector('[title]')?.textContent : 'bar-chart block',
            widthOff: Math.round(Math.abs(box.width - place.width)),
            heightOff: Math.round(Math.abs(box.height - place.height)),
            legendOutside: !!legend && (legend.left < place.left - 1 || legend.right > place.right + 1),
            breakInside: card ? getComputedStyle(card).breakInside : 'avoid',
            tooltip: tooltip ? getComputedStyle(tooltip).display : 'missing',
          };
        }),
      );
    // The screen first: each chart is drawn at the size of its place.
    await expect.poll(async () => Math.max(...(await measure()).map((c) => c.widthOff))).toBeLessThanOrEqual(1);
    // Recharts keeps the box of a tooltip in place while it is closed.
    expect((await measure()).filter((c) => c.tooltip !== 'block')).toEqual([]);
    const screenWidth = await page.locator('[data-slot=chart]').first().evaluate((el) => el.clientWidth);

    // One tooltip open, as after a mouse that rests on a bar.
    await page.locator('.recharts-bar-rectangle').nth(1).hover();
    await expect(page.locator('.recharts-tooltip-cursor')).toBeVisible();

    await page.evaluate(() => document.documentElement.setAttribute('data-printing', ''));
    await page.emulateMedia({ media: 'print' });
    await page.addStyleTag({ content: `html { width: ${SHEET_PX}px }` });
    // The place has another width on paper, or this would prove nothing.
    expect(await page.locator('[data-slot=chart]').first().evaluate((el) => el.clientWidth)).not.toBe(screenWidth);

    await expect(page.locator('.recharts-tooltip-cursor')).toHaveCount(1);
    await expect(page.locator('.recharts-tooltip-cursor')).toBeHidden();
    const charts = await measure();
    expect(charts).toHaveLength(DRAWINGS);
    for (const chart of charts) {
      expect(chart).toEqual({ kind: chart.kind, widthOff: 0, heightOff: 0, legendOutside: false, breakInside: 'avoid', tooltip: 'none' });
    }
  });
}
