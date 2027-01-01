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
 * objectstack#47736 — a dataset table that runs over more than one printed
 * sheet repeated its header as an empty band: Chromium does not paint a
 * `<button>` in a header it repeats, and each column name is in its sort button.
 *
 * REAL: `DashboardRenderer` from source, mounted in Chromium, its classes
 * compiled by Tailwind with the theme sheet, the print block of
 * `packages/app-shell/src/styles.css`, and an A4 PDF printed from that page.
 * Media emulation draws one long page and repeats no header, so the text is read
 * from the sheets of the PDF.
 *
 * FIXTURE: the data source.
 */

const REPO_ROOT = uiRoot();

const source = (rel: string) => path.join(REPO_ROOT, rel);

const DASHBOARD_RENDERER = source('packages/plugin-dashboard/src/DashboardRenderer.tsx');
// By path, the module `@object-ui/i18n` resolves to below, so this file holds
// no import statement naming a workspace package (the premise
// `scripts/__tests__/e2e-type-check.test.ts` pins for `e2e/`).
const I18N_ENTRY = source('packages/i18n/src/index.ts');
const THEME_CSS = source('packages/components/src/index.css');

const ENTRY = '\0print-dashboard-47736:entry';

/**
 * `@object-ui/<pkg>` to `packages/<pkg>/src`, and a subpath into that `src/`.
 * The one subpath whose file is not named for it is `types/zod`.
 */
function workspaceSources(): Plugin {
  return {
    name: 'print-dashboard-47736-workspace-src',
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
const dataSource = {
  async queryDataset(_d, sel) {
    const rows = Array.from({ length: 90 }, (_, i) => ({ account: 'Customer ' + (i + 1), total_budget: 1000 + i, total_spent: 500 + i }));
    return { rows, fields: [{ name: 'account', label: 'Account name', type: 'string' }, { name: 'total_budget', label: 'Total budget', type: 'number' }, { name: 'total_spent', label: 'Total spent', type: 'number' }] };
  },
};
const WIDGETS = [{ id: 'long', type: 'table', title: 'Long table', dataset: 'd', dimensions: ['account'], values: ['total_budget', 'total_spent'], layout: { x: 0, y: 0, w: 12, h: 4 } }];
const h = React.createElement;
createRoot(document.getElementById('root')).render(
  h(I18nProvider, { config: { defaultLanguage: 'en', detectBrowserLanguage: false } },
    h('main', { className: 'p-6' }, h(DashboardRenderer, { schema: { type: 'dashboard', name: 'd', label: 'D', columns: 12, widgets: WIDGETS }, dataSource }))));
`;
  return { name: 'print-dashboard-47736-entry', resolveId: (id) => (id === 'print-dashboard-47736:entry' ? ENTRY : null), load: (id) => (id === ENTRY ? code : null) };
}
/** Bundle the page once, from source, to one ES module held in memory. */
async function bundlePage(): Promise<string> {
  const result = await build({
    configFile: false,
    root: REPO_ROOT,
    // Out of the tree: this run must leave nothing behind in the checkout.
    cacheDir: path.join(os.tmpdir(), 'objectui-print-dashboard-47736'),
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
        input: 'print-dashboard-47736:entry',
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
  for (const needle of ['print\\:overflow-visible', '--color-card']) {
    if (!css.includes(needle)) throw new Error(`Tailwind emitted nothing for ${needle}; the page would be unstyled.`);
  }
  return css;
}


/** The text of each sheet, read by the PDF reader `@object-ui/fields` ships. */
async function sheetTexts(pdf: Buffer): Promise<string[]> {
  const requireFromFields = createRequire(source('packages/fields/package.json'));
  const pdfjs = await import(pathToFileURL(requireFromFields.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
  const task = pdfjs.getDocument({ data: new Uint8Array(pdf), verbosity: 0 });
  const doc = await task.promise;
  const sheets: string[] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const content = await (await doc.getPage(n)).getTextContent();
    sheets.push(content.items.map((item: { str?: string }) => item.str ?? '').join(' ').replace(/\s+/g, ' '));
  }
  await task.destroy();
  return sheets;
}

// `page.pdf` exists in Chromium alone.
test.skip(({ browserName }) => browserName !== 'chromium', 'page.pdf is Chromium-only; the CI E2E project is chromium');

test('every sheet of a long dataset table names its columns (objectstack#47736)', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.setContent('<!doctype html><html class="light"><head></head><body><div id="root"></div></body></html>');
  await page.addScriptTag({ content: await bundlePage(), type: 'module' });
  await expect(page.locator('tbody tr')).toHaveCount(90);
  const classes = await page.evaluate(() => [
    ...new Set([...document.querySelectorAll('[class]')].flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))),
  ]);
  await page.addStyleTag({ content: await tailwindFor(classes) });
  const shell = readFileSync(source('packages/app-shell/src/styles.css'), 'utf8');
  const printBlock = shell.slice(shell.indexOf('\n@media print {'));
  expect(printBlock).toContain('table-header-group');
  await page.addStyleTag({ content: printBlock });

  // The names are in real buttons: without them this test would prove nothing.
  await expect(page.getByRole('columnheader').getByRole('button')).toHaveText(['Account name', 'Total budget', 'Total spent']);

  const sheets = (await sheetTexts(await page.pdf({ format: 'A4' }))).filter((text) => text.includes('Customer'));
  expect(sheets.length).toBeGreaterThan(1);
  for (const [i, text] of sheets.entries()) {
    for (const name of ['Account name', 'Total budget', 'Total spent']) {
      expect(text, `sheet ${i + 1}`).toContain(name);
    }
  }
});
