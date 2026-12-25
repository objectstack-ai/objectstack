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
 * objectstack#44633, on the REAL Gantt chart in Chromium: in a right-to-left
 * page the chart opens on the dates it opens on in English, with its bars in
 * view, and previous, next and today move it to the dates they name. A scroll
 * position is a layout fact, and happy-dom lays nothing out.
 *
 * REAL: `GanttView` and `I18nProvider` from source, bundled by Vite, and
 * Tailwind compiled for the classes on the page. FIXTURES: the tasks, and the
 * clock's date. The bundling follows `e2e/list-focus-row-44064.spec.ts`.
 */

const REPO_ROOT = uiRoot();
const source = (rel: string) => path.join(REPO_ROOT, rel);

const THEME_CSS = source('packages/components/src/index.css');
const GANTT = source('packages/plugin-gantt/src/GanttView.tsx');
const I18N = source('packages/i18n/src/index.ts');

const ENTRY = '\0gantt-reading-direction:entry';

function workspaceSources(): Plugin {
  return {
    name: 'gantt-reading-direction-workspace-src',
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
import { I18nProvider } from ${JSON.stringify(I18N)};
import { GanttView } from ${JSON.stringify(GANTT)};

const h = React.createElement;
const day = (s) => new Date(s + 'T00:00:00');
// Work around today, and one task far on each side so the axis is long both ways.
const TASKS = [
  { id: 'past', title: 'Kickoff', start: day('2026-01-05'), end: day('2026-01-09'), progress: 100 },
  { id: 'now-a', title: 'Design review', start: day('2026-06-13'), end: day('2026-06-15'), progress: 60 },
  { id: 'now-b', title: 'Build', start: day('2026-06-16'), end: day('2026-06-18'), progress: 20 },
  { id: 'later', title: 'Handover', start: day('2026-12-07'), end: day('2026-12-11'), progress: 0 },
];

createRoot(document.getElementById('root')).render(
  h(I18nProvider, {
    config: { defaultLanguage: location.hash.slice(1), detectBrowserLanguage: false },
    persistLanguage: false,
  }, h('div', { className: 'h-[500px] w-full bg-background text-foreground' }, h(GanttView, { tasks: TASKS }))),
);
`;
  return {
    name: 'gantt-reading-direction-entry',
    resolveId: (id) => (id === 'gantt-reading-direction:entry' ? ENTRY : null),
    load: (id) => (id === ENTRY ? code : null),
  };
}

async function bundlePage(): Promise<string> {
  const result = await build({
    configFile: false,
    root: REPO_ROOT,
    cacheDir: path.join(os.tmpdir(), 'objectui-gantt-reading-direction'),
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
        input: 'gantt-reading-direction:entry',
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

type Language = 'en' | 'zh' | 'ar';

/** The chart in this language, 1280 wide, on 15 June 2026. */
async function open(browser: Browser, language: Language): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: 'UTC' });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date('2026-06-15T12:00:00Z'));
  await page.route('http://localhost/gantt-reading-direction', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>html,body{margin:0} *,*::before,*::after{animation:none!important;transition:none!important}</style></head><body><div id="root"></div></body></html>',
    }),
  );
  // The stylesheet comes after the first render, and the chart places itself
  // once, on the first frame it has a width: hold the bundle until the classes
  // of an earlier visit are on the page.
  await page.goto(`http://localhost/gantt-reading-direction#${language}`);
  if (compiled.size > 0) await page.addStyleTag({ content: await tailwindFor([...compiled]) });
  await page.addScriptTag({ content: bundle, type: 'module' });
  await page.getByTestId('gantt-timeline').waitFor({ state: 'attached', timeout: 30_000 });
  await style(page);
  await settled(page);
  return page;
}

/**
 * What the chart shows, read off the screen and never off `scrollLeft`: how far
 * into its axis the window starts, the same for the header above it, the tasks
 * whose bar is wholly in view, and where the scrollbar's thumb stands.
 */
const view = (page: Page) =>
  page.evaluate(() => {
    const el = (id: string) => document.querySelector(`[data-testid="${id}"]`)!;
    const timeline = el('gantt-timeline').getBoundingClientRect();
    const axis = el('gantt-timeline').firstElementChild!.getBoundingClientRect();
    const groups = el('gantt-header-groups').getBoundingClientRect();
    const track = el('gantt-hscrollbar-thumb').parentElement!.getBoundingClientRect();
    const thumb = el('gantt-hscrollbar-thumb').getBoundingClientRect();
    return {
      start: Math.round(timeline.left - axis.left),
      headerStart: Math.round(timeline.left - groups.left),
      bars: [...document.querySelectorAll('[data-testid^="gantt-task-bar-"]')]
        .filter((bar) => {
          const box = bar.getBoundingClientRect();
          return box.left >= timeline.left && box.right <= timeline.right;
        })
        .map((bar) => bar.getAttribute('data-testid')!.replace('gantt-task-bar-', '')),
      thumb: Math.round(thumb.left - track.left),
      trackOverTimeline: Math.abs(track.left - timeline.left) <= 16 && Math.abs(track.right - timeline.right) <= 16,
    };
  });

/** Wait until a scroll, which "today" does smoothly, has come to rest. */
async function settled(page: Page): Promise<void> {
  let last = Number.NaN;
  await expect
    .poll(async () => {
      const { start } = await view(page);
      const still = start === last;
      last = start;
      return still;
    }, { intervals: [150] })
    .toBe(true);
}

/** Opens the chart, presses each button in turn, and reads the view after each. */
async function walk(browser: Browser, language: Language) {
  const page = await open(browser, language);
  const seen: Record<string, Awaited<ReturnType<typeof view>>> = { opened: await view(page) };
  for (const [step, button] of [
    ['next', 'gantt-toolbar-next-period'],
    ['next again', 'gantt-toolbar-next-period'],
    ['previous', 'gantt-toolbar-prev-period'],
    ['today', 'gantt-jump-today'],
  ] as const) {
    await page.getByTestId(button).click();
    await settled(page);
    seen[step] = await view(page);
  }
  const direction = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid^="gantt-task-bar-"]')!).direction);
  await page.context().close();
  return { seen, direction };
}

test.describe('the Gantt chart in a right-to-left page (objectstack#44633)', () => {
  let english: Awaited<ReturnType<typeof walk>>['seen'];

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    bundle = await bundlePage();
    // The visit that collects the classes; see `open`.
    await (await open(browser, 'en')).context().close();
    english = (await walk(browser, 'en')).seen;
  });

  test('left to right, it opens on the work and the buttons move it', async ({ browser }) => {
    test.setTimeout(120_000);
    expect(english.opened.bars).toEqual(['now-a', 'now-b']);
    expect(english.next.start).toBeGreaterThan(english.opened.start);
    expect(english['next again'].start).toBeGreaterThan(english.next.start);
    expect(english.previous.start).toBe(english.next.start);
    expect(english.today).toEqual(english.opened);
    expect((await walk(browser, 'zh')).seen).toEqual(english);
  });

  test('right to left, it shows the dates it shows left to right', async ({ browser }) => {
    test.setTimeout(120_000);
    const { seen, direction } = await walk(browser, 'ar');
    expect(seen.opened.bars).toEqual(['now-a', 'now-b']);
    expect(seen).toEqual(english);
    // What is written on the chart still reads the way the page does.
    expect(direction).toBe('rtl');
  });

  for (const { language, outward } of [
    { language: 'en', outward: 1 },
    { language: 'zh', outward: 1 },
    { language: 'ar', outward: -1 },
  ] as const) {
    test(`the strip that resizes the task list lies on the list's edge and moves it, ${language} (objectstack#45362)`, async ({ browser }) => {
      test.setTimeout(120_000);
      const page = await open(browser, language);
      /** The strip's middle, and the list's edge that meets the timeline. */
      const read = () =>
        page.evaluate((side) => {
          const strip = document.querySelector('[data-testid="gantt-list-resize"]')!.getBoundingClientRect();
          const timeline = document.querySelector('[data-testid="gantt-timeline"]')!.getBoundingClientRect();
          return { strip: strip.left + strip.width / 2, edge: side === 1 ? timeline.left : timeline.right, timeline: timeline.width };
        }, outward);
      const before = await read();
      expect(Math.abs(before.strip - before.edge)).toBeLessThanOrEqual(2);
      await page.mouse.move(before.strip, 300);
      await page.mouse.down();
      await page.mouse.move(before.strip + outward * 80, 300, { steps: 4 });
      await page.mouse.up();
      const after = await read();
      // Dragged into the timeline, the strip stays under the pointer: the list is 80 px wider.
      expect(after.strip - before.strip).toBeCloseTo(outward * 80, 0);
      expect(before.timeline - after.timeline).toBeCloseTo(80, 0);
      expect(Math.abs(after.strip - after.edge)).toBeLessThanOrEqual(2);
      await page.context().close();
    });
  }
});
