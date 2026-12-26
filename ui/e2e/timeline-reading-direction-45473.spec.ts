import { test, expect, type Browser, type Page } from '@playwright/test';
import { compile } from 'tailwindcss';
import { build, type Plugin, type Rollup } from 'vite';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { uiRoot } from '../scripts/ui-root.mjs';

/**
 * objectstack#45473, on the REAL timeline block in Chromium: in every language
 * a bar of the Gantt variant stands under the header cells of its own dates,
 * and in the horizontal variant each dot stands whole above its own date with
 * the line leading from dot to dot (objectstack#45629). Where a box stands is a
 * layout fact, and happy-dom lays nothing out.
 *
 * REAL: the registered `timeline` block, `SchemaRenderer` and `I18nProvider`
 * from source, bundled by Vite, and Tailwind compiled for the classes on the
 * page. FIXTURES: the authored entries. The bundling follows
 * `e2e/gantt-reading-direction-44633.spec.ts`.
 */

const REPO_ROOT = uiRoot();
const source = (rel: string) => path.join(REPO_ROOT, rel);

const THEME_CSS = source('packages/components/src/index.css');
const TIMELINE = source('packages/plugin-timeline/src/index.tsx');
const REACT = source('packages/react/src/index.ts');
const I18N = source('packages/i18n/src/index.ts');

const ENTRY = '\0timeline-reading-direction:entry';

function workspaceSources(): Plugin {
  return {
    name: 'timeline-reading-direction-workspace-src',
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

/** Day columns 0 (1 June) to 9 (10 June); `bars` below names the columns each bar covers. */
const GANTT = {
  type: 'timeline',
  variant: 'gantt',
  minDate: '2026-06-01',
  maxDate: '2026-06-10',
  timeline: { scale: 'day' },
  items: [
    { label: 'Design', items: [{ title: 'Review', startDate: '2026-06-01', endDate: '2026-06-03' }] },
    {
      label: 'Build',
      items: [
        { title: 'Core', startDate: '2026-06-02', endDate: '2026-06-02', variant: 'success' },
        { title: 'Launch', startDate: '2026-06-08', endDate: '2026-06-10', variant: 'warning' },
      ],
    },
  ],
};
const bars = [
  { title: 'Review', first: 0, last: 2 },
  { title: 'Core', first: 1, last: 1 },
  { title: 'Launch', first: 7, last: 9 },
];

const HORIZONTAL = {
  type: 'timeline',
  variant: 'horizontal',
  items: [
    { time: '2026-06-01', title: 'Kickoff' },
    { time: '2026-06-05', title: 'Beta' },
    { time: '2026-06-09', title: 'Launch' },
  ],
};

function entry(): Plugin {
  const code = `
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from ${JSON.stringify(I18N)};
import { SchemaRenderer, SchemaRendererProvider } from ${JSON.stringify(REACT)};
import ${JSON.stringify(TIMELINE)};

const h = React.createElement;
createRoot(document.getElementById('root')).render(
  h(I18nProvider, {
    config: { defaultLanguage: location.hash.slice(1), detectBrowserLanguage: false },
    persistLanguage: false,
  }, h(SchemaRendererProvider, { dataSource: {} }, h('div', { className: 'flex flex-col gap-6 p-6 bg-background text-foreground' },
    h('div', { id: 'gantt' }, h(SchemaRenderer, { schema: ${JSON.stringify(GANTT)} })),
    h('div', { id: 'horizontal' }, h(SchemaRenderer, { schema: ${JSON.stringify(HORIZONTAL)} }))))),
);
`;
  return {
    name: 'timeline-reading-direction-entry',
    resolveId: (id) => (id === 'timeline-reading-direction:entry' ? ENTRY : null),
    load: (id) => (id === ENTRY ? code : null),
  };
}

async function bundlePage(): Promise<string> {
  const result = await build({
    configFile: false,
    root: REPO_ROOT,
    cacheDir: path.join(os.tmpdir(), 'objectui-timeline-reading-direction'),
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
        input: 'timeline-reading-direction:entry',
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
const compiled = new Set<string>();

/** Compile the stylesheet for every class now on the page. */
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

/** The two timelines in this language, 1280 wide. */
async function open(browser: Browser, language: 'en' | 'zh' | 'ar'): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: 'UTC' });
  const page = await context.newPage();
  await page.route('http://localhost/timeline-reading-direction', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>html,body{margin:0} *,*::before,*::after{animation:none!important;transition:none!important}</style></head><body><div id="root"></div></body></html>',
    }),
  );
  await page.goto(`http://localhost/timeline-reading-direction#${language}`);
  await page.addScriptTag({ content: bundle, type: 'module' });
  await page.locator('#gantt [title^="Launch"]').waitFor({ state: 'attached', timeout: 30_000 });
  await page.locator('#horizontal h3', { hasText: 'Launch' }).waitFor({ state: 'attached' });
  await style(page);
  return page;
}

/** Where everything stands, read off the screen. */
const read = (page: Page) =>
  page.evaluate(() => {
    const box = (el: Element) => {
      const { left, right, top, bottom } = el.getBoundingClientRect();
      return { left, right, top, bottom };
    };
    const [header, body] = [...document.querySelector('#gantt [title^="Launch"]')!.closest('.border.rounded-lg')!.children];
    const [headerLabel, headerGrid] = [...header.children];
    const [labels, grid] = [...body.firstElementChild!.children];
    const cells = [...headerGrid.firstElementChild!.children];
    /** The side a box draws its dividing line on. */
    const line = (el: Element) => {
      const css = getComputedStyle(el);
      return [css.borderLeftWidth !== '0px' && 'left', css.borderRightWidth !== '0px' && 'right'].filter(Boolean).join();
    };
    return {
      cells: cells.map(box),
      bars: [...grid.querySelectorAll('[title]')].map((bar) => ({ title: bar.textContent, ...box(bar) })),
      labels: box(labels),
      grid: box(grid),
      lines: [...new Set([headerLabel, labels, ...cells].map(line))],
      row: box(document.querySelector('#horizontal .overflow-x-auto')!),
      entries: [...document.querySelectorAll('#horizontal .w-64')].map((item) => {
        const line = item.querySelector(':scope > .border-t-2');
        return { dot: box(item.querySelector('.rounded-full')!), date: box(item.querySelector('time')!), line: line && box(line) };
      }),
    };
  });

test.describe('the timeline block in a right-to-left page (objectstack#45473)', () => {
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    bundle = await bundlePage();
  });

  for (const { language, rtl } of [
    { language: 'en', rtl: false },
    { language: 'zh', rtl: false },
    { language: 'ar', rtl: true },
  ] as const) {
    test(`a bar stands under its own dates, ${language}`, async ({ browser }) => {
      test.setTimeout(120_000);
      const page = await open(browser, language);
      const seen = await read(page);
      await page.context().close();

      // The header runs the way the page reads, the first day beside the row labels.
      expect(seen.cells).toHaveLength(10);
      expect(seen.cells[0].left > seen.cells[9].left).toBe(rtl);
      expect(seen.labels.left > seen.grid.left).toBe(rtl);

      expect(seen.bars.map((bar) => bar.title)).toEqual(bars.map((bar) => bar.title));
      bars.forEach(({ title, first, last }, i) => {
        const days = seen.cells.slice(first, last + 1);
        expect(Math.abs(seen.bars[i].left - Math.min(...days.map((d) => d.left))), `${title}, left edge`).toBeLessThanOrEqual(1);
        expect(Math.abs(seen.bars[i].right - Math.max(...days.map((d) => d.right))), `${title}, right edge`).toBeLessThanOrEqual(1);
      });

      // A dividing line stands on the far side of its column, between it and the next.
      expect(seen.lines).toEqual([rtl ? 'left' : 'right']);
    });

    test(`a horizontal dot stands above its own date and the line leads to the next dot, ${language}`, async ({ browser }) => {
      test.setTimeout(120_000);
      const page = await open(browser, language);
      const { row, entries } = await read(page);
      await page.context().close();

      const middle = (a: number, b: number) => (a + b) / 2;
      for (const { dot, date } of entries) {
        expect(Math.abs(middle(dot.left, dot.right) - middle(date.left, date.right)), 'dot over date').toBeLessThanOrEqual(1);
        expect(dot.bottom, 'dot clear of the date').toBeLessThanOrEqual(date.top);
        // Whole: 24 px across, and inside the box that scrolls and so cuts.
        expect([dot.right - dot.left, dot.bottom - dot.top]).toEqual([24, 24]);
        expect(dot.left).toBeGreaterThanOrEqual(row.left);
        expect(dot.right).toBeLessThanOrEqual(row.right);
      }

      expect(entries.map((e) => e.line !== null)).toEqual([true, true, false]);
      for (const [i, { dot, line }] of entries.slice(0, -1).entries()) {
        const next = entries[i + 1].dot;
        const [from, to] = rtl ? [next, dot] : [dot, next];
        expect(Math.abs(line!.left - from.right), 'line meets a dot').toBeLessThanOrEqual(1);
        expect(Math.abs(line!.right - to.left), 'line meets the other dot').toBeLessThanOrEqual(1);
        expect(Math.abs(middle(line!.top, line!.bottom) - middle(dot.top, dot.bottom)), 'line at mid-height').toBeLessThanOrEqual(1);
      }
    });
  }
});
