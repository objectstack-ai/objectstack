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
 * GEOMETRY pin for objectstack#42808: at a 1280 px window with the sidebar
 * open the list is 1024 px wide, and an object with three toolbar actions left
 * the open view's name 0 px. The bar now folds its acts into the ⋯ menu until
 * the name has its due (`viewBarFold.ts`).
 *
 * ## Why a Playwright spec and not a vitest test
 *
 * The rule reads the name's own box; happy-dom lays nothing out. The vitest
 * twin (`viewBarFold-42808.test.tsx`) pins the logic against a width model;
 * this pins it against Chromium's layout. The bundling follows
 * `e2e/list-header-narrow-35446.spec.ts`.
 *
 * ## What is real here and what is a fixture
 *
 * REAL: app-shell's `ObjectViewTitleSwitcher` and `ObjectViewBarTrailing`, the
 * `action:bar` and its menu, and the row they sit in, by plugin-list's own
 * class constants (`listToolbarRow.ts`), under real Tailwind.
 *
 * FIXTURES: the row's markup, copied from `ListView` as far as the bar reads
 * it; the View settings trigger (its class, its label); the object, its
 * actions and the translator (literals). The width is a frame's. Fonts are
 * Chromium's fallbacks, so the assertions are relations, not pixel counts.
 */

const REPO_ROOT = uiRoot();
const source = (rel: string) => path.join(REPO_ROOT, rel);

const THEME_CSS = source('packages/components/src/index.css');
// The entry names workspace sources by path, never by package name: the e2e
// type-check program must import no workspace package (it builds nothing first).
const IMPORTS = {
  components: source('packages/components/src/index.ts'),
  react: source('packages/react/src/index.ts'),
  row: source('packages/plugin-list/src/listToolbarRow.ts'),
  bar: source('packages/app-shell/src/views/objectViewPageHeader.tsx'),
  switcher: source('packages/app-shell/src/views/objectViewTitleSwitcher.tsx'),
};

/** The list at a 1280 px window with the sidebar open: the card's case. */
const LIST_AT_1280 = 1024;
/** A name past its due keeps this much (`VIEW_NAME_READABLE_WIDTH`). */
const READABLE = 120;

const COPY = {
  en: { name: 'All Tasks', settings: 'View settings', io: 'Import / Export', actions: ['Recalculate Estimates', 'Log Time Entry', 'Bulk Reassign'], create: 'New Task' },
  zh: { name: '\u5168\u90e8\u4efb\u52a1', settings: '\u89c6\u56fe\u8bbe\u7f6e', io: '\u5bfc\u5165 / \u5bfc\u51fa', actions: ['\u91cd\u65b0\u8ba1\u7b97\u9884\u4f30\u5de5\u65f6', '\u767b\u8bb0\u5de5\u65f6\u8bb0\u5f55', '\u6279\u91cf\u91cd\u65b0\u5206\u914d\u8d1f\u8d23\u4eba'], create: '\u65b0\u5efa\u4efb\u52a1' },
};

interface Case {
  frame: number;
  lang: keyof typeof COPY;
  exportGrant: boolean;
  name?: string;
  /** The page's direction; left to right when absent. */
  dir?: 'rtl';
}

const ENTRY = '\0list-view-name-room:entry';

/** `@object-ui/<pkg>` to `packages/<pkg>/src`, and a subpath into that `src/`. */
function workspaceSources(): Plugin {
  return {
    name: 'list-view-name-room-workspace-src',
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

/** The page: the view bar of the case named by `window.__case`, mounted with the client renderer. */
function entry(): Plugin {
  const code = `
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ${JSON.stringify(IMPORTS.components)};
import { ActionProvider } from ${JSON.stringify(IMPORTS.react)};
import * as ROW from ${JSON.stringify(IMPORTS.row)};
import { ObjectViewBarTrailing } from ${JSON.stringify(IMPORTS.bar)};
import { ObjectViewTitleSwitcher, ListRecordCountContext } from ${JSON.stringify(IMPORTS.switcher)};

const h = React.createElement;
const COPY = ${JSON.stringify(COPY)};
window.__imports = 0;

function Bar() {
  const [c, setCase] = React.useState(window.__case);
  window.__set = (next) => setCase((was) => ({ ...was, ...next }));
  const copy = COPY[c.lang];
  const t = (key, opts) => (key === 'console.objectView.importExport' ? copy.io : (opts && opts.defaultValue) ?? key);
  const actions = copy.actions.slice(0, c.actions ?? 3).map((label, i) => ({ name: 'act_' + i, label, type: 'script', target: 'noop', locations: ['list'] }));
  const name = c.name ?? copy.name;
  return h('div', { id: 'frame', dir: c.dir, className: '@container/list bg-background', style: { width: c.frame + 'px' } },
    h('div', { id: 'row', className: ROW.TOOLBAR_ROW + ' ' + ROW.TOOLBAR_ROW_LEADING_PHONE },
      h('div', { className: ROW.TOOLBAR_LEFT_GROUP_LEADING },
        h('div', { className: ROW.TOOLBAR_LEADING, 'data-testid': 'list-toolbar-leading' },
          h(ListRecordCountContext.Provider, { value: { count: 9, layout: 'grid' } },
            h(ObjectViewTitleSwitcher, { views: [{ id: 'all', label: name, type: 'grid', authored: true }], activeViewId: 'all', activeLabel: name, onViewChange: () => {}, favorites: null, t }))),
        h('button', { type: 'button', className: 'inline-flex items-center shrink-0 whitespace-nowrap ' + ROW.TOOLBAR_TEXT_TRIGGER, 'data-testid': 'toolbar-display-trigger' },
          h('span', { className: 'hidden @[56rem]/list:inline' }, copy.settings))),
      h('div', { className: ROW.TOOLBAR_CLUSTER + ' ' + ROW.TOOLBAR_CLUSTER_LEADING_PHONE },
        h(ObjectViewBarTrailing, {
          tools: h('button', { type: 'button', className: 'h-7 w-7' }, '?'),
          exportDoor: c.exportGrant ? { formats: ['csv', 'xlsx'], busy: false, run: () => {} } : undefined,
          objectDef: { name: 'task', label: 'Task' },
          objectDesc: () => '',
          createButton: h('button', { type: 'button', className: 'inline-flex h-7 shrink-0 items-center whitespace-nowrap px-3 text-sm', 'data-testid': 'object-view-new-button' }, copy.create),
          importShown: true,
          setShowImport: (on) => { if (on) window.__imports += 1; },
          importDisabled: false,
          t,
          listActions: actions,
          isEnvironmentList: false,
          headerToolbarActions: actions,
          toolbarBar: { type: 'action:bar', location: 'list', actions, size: 'sm', variant: 'outline', mobileMaxVisible: 0, className: '[&_button]:h-7 [&_button]:text-sm' },
          listFavorite: { isFavorite: false, toggle: () => {} },
          foldedHeaderActions: null,
        }))));
}

const root = createRoot(document.getElementById('root'));
let mounts = 0;
// A fresh bar, once the stylesheet is in, as a page load draws it.
window.__remount = () => root.render(
  h(MemoryRouter, { key: ++mounts, initialEntries: ['/apps/work/task'] }, h(ActionProvider, null, h(Bar))),
);
window.__remount();
`;
  return {
    name: 'list-view-name-room-entry',
    resolveId: (id) => (id === 'list-view-name-room:entry' ? ENTRY : null),
    load: (id) => (id === ENTRY ? code : null),
  };
}

/** Bundle the page once, from source, to one ES module held in memory. */
async function bundlePage(): Promise<string> {
  const result = await build({
    configFile: false,
    root: REPO_ROOT,
    // Out of the tree: this run must leave nothing behind in the checkout.
    cacheDir: path.join(os.tmpdir(), 'objectui-list-view-name-room'),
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
        input: 'list-view-name-room:entry',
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
async function styleUntilStable(page: Page, compiled: Set<string>): Promise<void> {
  const classesOnPage = () =>
    page.evaluate(() => [
      ...new Set(
        [...document.querySelectorAll('[class]')].flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/)).filter(Boolean),
      ),
    ]);
  for (let round = 0; ; round++) {
    const candidates = await classesOnPage();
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

interface Host {
  __case: Case;
  __remount: () => void;
  __set: (next: Partial<Case> & { actions?: number }) => void;
  __imports: number;
}

const frames = (page: Page) =>
  page.evaluate(() => new Promise<void>((resolve) => {
    let left = 6;
    const next = () => (left-- > 0 ? requestAnimationFrame(next) : resolve());
    next();
  }));

async function mount(page: Page, c: Case): Promise<Set<string>> {
  await page.setViewportSize({ width: 1600, height: 800 });
  await page.setContent('<!doctype html><html><head><style>html,body{margin:0}</style></head><body><div id="root"></div></body></html>');
  await page.evaluate((value) => { (window as unknown as Host).__case = value; }, c);
  await page.addScriptTag({ content: bundle, type: 'module' });
  await page.getByTestId('list-view-switcher').waitFor({ state: 'attached', timeout: 30_000 });
  const compiled = new Set<string>();
  await styleUntilStable(page, compiled);
  await page.evaluate(() => document.fonts?.ready);
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => (window as unknown as Host).__remount());
    await styleUntilStable(page, compiled);
  }
  await frames(page);
  return compiled;
}

const set = async (page: Page, next: Partial<Case> & { actions?: number }) => {
  await page.evaluate((value) => (window as unknown as Host).__set(value), next);
  await frames(page);
};

interface Reading {
  name: { box: number; content: number };
  /** The bar's end, left to right. */
  acts: string[];
  /** Pairs of neighbours drawn over one another, and anything past the row. */
  overlaps: string[];
}

async function read(page: Page): Promise<Reading> {
  return page.evaluate(() => {
    const at = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
    const label = at('list-view-switcher-label');
    const nameOf = (el: Element) => el.getAttribute('data-testid') ?? el.textContent ?? '';
    const controls = [...document.querySelectorAll<HTMLElement>('#row button')].filter((el) => el.offsetParent !== null);
    const overlaps: string[] = [];
    controls.forEach((el, i) => {
      const next = controls[i + 1];
      if (next && el.getBoundingClientRect().right > next.getBoundingClientRect().left + 0.5) overlaps.push(`${nameOf(el)} over ${nameOf(next)}`);
    });
    const last = controls[controls.length - 1];
    if (last.getBoundingClientRect().right > document.getElementById('row')!.getBoundingClientRect().right + 0.5) overlaps.push(`${nameOf(last)} past the row`);
    return {
      name: { box: label.clientWidth, content: label.scrollWidth },
      acts: [...document.querySelectorAll<HTMLElement>('[data-testid="list-view-bar-actions"] button')].map((b) => b.textContent || '\u22ef'),
      overlaps,
    };
  });
}

const named = (r: Reading) => r.name.box >= Math.min(r.name.content, READABLE) && r.name.box > 0;

test.describe('the open view\'s name is readable in a full view bar (objectstack#42808)', () => {
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    bundle = await bundlePage();
  });

  for (const lang of ['en', 'zh'] as const) {
    for (const exportGrant of [false, true]) {
      test(`1280 px window, ${lang}, ${exportGrant ? 'with' : 'without'} the export grant: the whole name, nothing drawn over anything`, async ({ page }) => {
        test.setTimeout(120_000);
        await mount(page, { frame: LIST_AT_1280, lang, exportGrant });
        const r = await read(page);
        process.stdout.write(`[list-view-name-room ${lang} export=${exportGrant}] ${JSON.stringify(r)}\n`);
        expect(r.name.box).toBeGreaterThan(0);
        expect(r.name.box, 'the name is cut').toBe(r.name.content);
        expect(r.overlaps).toEqual([]);
        expect(r.acts.at(-1)).toBe(COPY[lang].create);
      });
    }
  }

  test('what folds is run from the \u22ef menu by keyboard; every act is in the row or in the menu', async ({ page }) => {
    test.setTimeout(120_000);
    await mount(page, { frame: 700, lang: 'en', exportGrant: true });
    const r = await read(page);
    expect(named(r)).toBe(true);
    const inRow = COPY.en.actions.filter((a) => r.acts.includes(a));
    expect(inRow.length).toBeLessThan(COPY.en.actions.length);
    await page.locator('[data-testid="list-view-bar-actions"] [aria-haspopup="menu"]').last().focus();
    await page.keyboard.press('Enter');
    for (const label of COPY.en.actions.filter((a) => !inRow.includes(a))) await expect(page.getByRole('menuitem', { name: label })).toBeVisible();
    const item = page.getByTestId('object-view-import-button');
    await expect(item).toBeVisible();
    for (let i = 0; i < 12 && !(await item.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => (window as unknown as Host).__imports)).toBe(1);
  });

  test('at every width from 700 to 1500 px, down and up, the name has its due and the bar holds still', async ({ page }) => {
    test.setTimeout(240_000);
    const compiled = await mount(page, { frame: 1500, lang: 'en', exportGrant: true });
    const wide = await read(page);
    expect(wide.acts, 'CONTROL: a wide bar folds nothing').toContain(COPY.en.io);
    await set(page, { frame: 700 });
    await styleUntilStable(page, compiled);
    const seen = new Map<number, string>();
    for (const width of [...Array.from({ length: 41 }, (_, i) => 1500 - i * 20), ...Array.from({ length: 41 }, (_, i) => 700 + i * 20)]) {
      await set(page, { frame: width });
      const r = await read(page);
      expect(named(r), `the name has ${r.name.box} of ${r.name.content} px at ${width}`).toBe(true);
      expect(r.overlaps, `at ${width}`).toEqual([]);
      const redraws = await page.evaluate(() => new Promise<number>((resolve) => {
        const seenChanges: MutationRecord[] = [];
        const watch = new MutationObserver((records) => seenChanges.push(...records));
        watch.observe(document.querySelector('[data-testid="list-view-bar-actions"]')!, { subtree: true, childList: true });
        setTimeout(() => { watch.disconnect(); resolve(seenChanges.length); }, 60);
      }));
      expect(redraws, `the bar keeps changing at ${width}`).toBe(0);
      // One width, one bar: narrowing to it and widening to it draw the same.
      const drawn = r.acts.join(' | ');
      expect(drawn).toBe(seen.get(width) ?? drawn);
      seen.set(width, drawn);
    }
  });

  test('in a right-to-left page every act folded on the way down comes back on the way up', async ({ page }) => {
    test.setTimeout(120_000);
    const compiled = await mount(page, { frame: 1600, lang: 'en', exportGrant: true, dir: 'rtl' });
    expect(await page.getByTestId('list-toolbar-leading').evaluate((el) => getComputedStyle(el.parentElement!).direction), 'CONTROL: the row is laid out right to left').toBe('rtl');
    const down = new Map<number, string[]>();
    for (const width of [1600, 1100, 900, 700, 500]) {
      await set(page, { frame: width });
      await styleUntilStable(page, compiled);
      const r = await read(page);
      expect(named(r), `the name has ${r.name.box} of ${r.name.content} px at ${width}`).toBe(true);
      down.set(width, r.acts);
    }
    expect(down.get(1600), 'CONTROL: a wide bar folds nothing').toContain(COPY.en.io);
    expect(down.get(500), 'CONTROL: a narrow bar folds every button but New').toEqual(['\u22ef', COPY.en.create]);
    for (const width of [700, 900, 1100, 1600]) {
      await set(page, { frame: width });
      expect((await read(page)).acts, `widened to ${width}`).toEqual(down.get(width));
    }
  });

  test('a language switch, a late act and a longer name are each read again', async ({ page }) => {
    test.setTimeout(120_000);
    await mount(page, { frame: LIST_AT_1280, lang: 'en', exportGrant: true });
    const first = await read(page);
    await set(page, { lang: 'zh' });
    expect(named(await read(page))).toBe(true);
    await set(page, { lang: 'en' });
    expect((await read(page)).acts).toEqual(first.acts);
    await set(page, { actions: 0 });
    expect((await read(page)).acts).toContain(COPY.en.io);
    await set(page, { actions: 3 });
    expect((await read(page)).acts).toEqual(first.acts);
    await set(page, { name: 'All tasks of the northern region, by owner and due date' });
    const long = await read(page);
    expect(long.name.box).toBeGreaterThanOrEqual(READABLE);
    expect(long.name.box).toBeLessThan(long.name.content);
    expect(long.overlaps).toEqual([]);
  });
});
