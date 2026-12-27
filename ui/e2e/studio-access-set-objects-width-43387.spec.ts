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
 * GEOMETRY pin for objectstack#43387: in the permission set's Objects table,
 * the Fields column's summary ("All visible", "2 fields restricted") shows in
 * full in the box a 1280, 1440 or 1920 px window leaves the table. And for
 * objectstack#45984: in the box a 390 px phone leaves it, the object names stay
 * in view at every sideways position and keep no control out of reach. And for
 * objectstack#46020: there the field names of an object's open field list do too.
 *
 * ## The defect
 *
 * Twelve columns at 16 px of padding a side, with headings and summary that
 * could not wrap, are 1213 px wide in English where the record scopes are all
 * offered, as Studio offers them. A 1440 px window leaves the table 1134 px, so
 * the table scrolled sideways and its last column was cut at the edge. In a box
 * under 1280 px the columns now move closer and text wraps between words
 * (`NARROW_OBJECTS_TABLE` in `PermissionSetEditorTabs.tsx`).
 *
 * ## Why a Playwright spec and not a vitest test
 *
 * jsdom and happy-dom have no layout engine. The bundling follows
 * `e2e/permission-field-panel-scroll.spec.ts`.
 *
 * ## What is real here and what is a fixture
 *
 * REAL: `ObjectPermissionsTab`, which Studio and Setup both mount, bundled from
 * source and mounted in Chromium, with `packages/components/src/index.css`
 * compiled for the classes on the page. FIXTURES: the object registry and the
 * locale are stubbed, and a frame gives the box its width in place of the
 * console's menu. Fonts are Chromium's fallbacks, so the assertions are
 * containment, not pixels.
 */

const REPO_ROOT = uiRoot();
const source = (rel: string) => path.join(REPO_ROOT, rel);

const TABS = source('packages/app-shell/src/views/setup/permission-sets/PermissionSetEditorTabs.tsx');
const STUDIO_TOOLS = source('packages/app-shell/src/views/studio-design/access/StudioAccessObjectTools.tsx');
const THEME_CSS = source('packages/components/src/index.css');

interface Case {
  locale: 'en-US' | 'zh-CN';
  dir: 'ltr' | 'rtl';
  /** The table's room: the frame's width, the page having no menu here. */
  width: number;
  /** With what Studio's page adds to the tab; absent: as Setup mounts it. */
  studio?: boolean;
}

const ENTRY = '\0access-set-objects:entry';
const REAL_SUFFIX = '?access-set-objects-real';
/** Module file (under app-shell's `src/`) → the exports a stub puts over it. */
const STUBS: Record<string, string> = {
  'providers/MetadataProvider.tsx': `
export function useMetadataType(type) { return { items: type === 'object' ? window.__objects : [], loading: false, error: null }; }`,
  'views/metadata-admin/i18n.ts': `
export function useMetadataLocale() { return window.__case.locale; }`,
};

/** `@object-ui/<pkg>` to `packages/<pkg>/src`, and a subpath into that `src/`. */
function workspaceSources(): Plugin {
  return {
    name: 'access-set-objects-workspace-src',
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

/** The two hooks of {@link STUBS}; every other export of either module is the real one. */
function stubs(): Plugin {
  const files = Object.keys(STUBS).map((rel) => source(`packages/app-shell/src/${rel}`));
  const stubId = (file: string) => `\0access-set-objects:${file}`;
  return {
    name: 'access-set-objects-stubs',
    enforce: 'pre',
    async resolveId(id, importer) {
      if (id.endsWith(REAL_SUFFIX)) return id;
      if (importer?.startsWith('\0access-set-objects:')) return null;
      if (!/(MetadataProvider|\/i18n)(\.js|\.tsx?)?$/.test(id)) return null;
      const resolved = await this.resolve(id, importer?.replace(REAL_SUFFIX, ''), { skipSelf: true });
      return resolved && files.includes(resolved.id) ? stubId(resolved.id) : null;
    },
    load(id) {
      const file = files.find((f) => stubId(f) === id);
      if (!file) return null;
      const rel = Object.keys(STUBS).find((r) => file.endsWith(r))!;
      return `export * from ${JSON.stringify(file + REAL_SUFFIX)};${STUBS[rel]}`;
    },
  };
}

/** The Objects tab alone, in a frame as wide as `window.__case` says. */
function entry(): Plugin {
  const code = `
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { ObjectPermissionsTab } from ${JSON.stringify(TABS)};
import { STUDIO_OBJECT_TOOLS } from ${JSON.stringify(STUDIO_TOOLS)};

const h = React.createElement;
const zh = window.__case.locale === 'zh-CN';
const crud = { allowRead: true, allowCreate: true, allowEdit: true };
window.__objects = [
  { name: 'fieldops_site_visit', label: 'Site Visit', fields: { a: { label: 'A' }, b: { label: 'B' } } },
  { name: 'fieldops_work_order', label: 'Work Order', fields: { a: { label: zh ? '剩余预算' : 'Scheduled start' }, b: { label: zh ? '客户签字' : 'Customer signature' } } },
];
const definition = {
  name: 'fieldops_technician',
  objects: { fieldops_site_visit: crud, fieldops_work_order: crud },
  fields: {
    'fieldops_work_order.a': { readable: false, editable: false },
    'fieldops_work_order.b': { readable: true, editable: false, when: 'record.status == "completed"' },
  },
};
// The row's note and the condition's editor are the page's own.
const tools = window.__case.studio ? { ...STUDIO_OBJECT_TOOLS, rowNote: () => null, conditionEditor: () => null } : undefined;
createRoot(document.getElementById('root')).render(
  h('div', { id: 'frame', className: 'bg-background', style: { width: window.__case.width + 'px' } },
    h(ObjectPermissionsTab, { definition, tools, onChange: () => {} })),
);
`;
  return {
    name: 'access-set-objects-entry',
    resolveId: (id) => (id === 'access-set-objects:entry' ? ENTRY : null),
    load: (id) => (id === ENTRY ? code : null),
  };
}

/** Bundle the tab once, from source, to one ES module held in memory. */
async function bundleTab(): Promise<string> {
  const result = await build({
    configFile: false,
    root: REPO_ROOT,
    // Out of the tree: this run must leave nothing behind in the checkout.
    cacheDir: path.join(os.tmpdir(), 'objectui-access-set-objects'),
    logLevel: 'error',
    mode: 'production',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [stubs(), workspaceSources(), entry()],
    build: {
      write: false,
      minify: false,
      target: 'es2022',
      modulePreload: false,
      reportCompressedSize: false,
      rollupOptions: {
        input: 'access-set-objects:entry',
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

async function mount(page: Page, c: Case): Promise<void> {
  await page.setViewportSize({ width: 1920, height: 800 });
  await page.setContent(
    `<!doctype html><html dir="${c.dir}"><head><style>html,body{margin:0}</style></head><body><div id="root"></div></body></html>`,
  );
  await page.evaluate((value) => {
    (window as unknown as { __case: Case }).__case = value;
  }, c);
  await page.addScriptTag({ content: bundle, type: 'module' });
  await page.getByTestId('permission-set-fields-toggle').first().waitFor({ state: 'attached', timeout: 30_000 });
  await style(page);
  await page.evaluate(() => document.fonts?.ready);
}

/** Compiles the theme for the classes now on the page; again after an action that draws new ones. */
async function style(page: Page): Promise<void> {
  const classes = await page.evaluate(() => [
    ...new Set([...document.querySelectorAll('[class]')].flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/)).filter(Boolean)),
  ]);
  await page.addStyleTag({ content: await tailwindFor(classes) });
}

interface Reading {
  /** The scrolling box around the table: what it shows and what it holds. */
  shown: number;
  held: number;
  /** Each summary's text, and how far it sticks out of the box (0: all of it shows). */
  summaries: { text: string; cut: number; lines: number }[];
  /** The inline padding of an inner cell. */
  padding: string;
}

async function read(page: Page): Promise<Reading> {
  return page.evaluate(() => {
    const table = document.querySelector('[data-testid="permission-set-objects"] table')!;
    const box = table.parentElement!;
    const pane = box.getBoundingClientRect();
    return {
      shown: box.clientWidth,
      held: box.scrollWidth,
      summaries: [...document.querySelectorAll('[data-testid="permission-set-fields-toggle"]')].map((el) => {
        const range = document.createRange();
        range.selectNodeContents(el.lastChild!);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        const cut = Math.max(...rects.map((r) => Math.max(r.right - pane.right, pane.left - r.left)), 0);
        return { text: el.textContent ?? '', cut: Math.ceil(cut), lines: new Set(rects.map((r) => Math.round(r.bottom))).size };
      }),
      padding: getComputedStyle(table.querySelector('td:nth-child(2)')!).paddingInlineStart,
    };
  });
}

test.beforeAll(async () => {
  // Bundling the tab's module graph is the slow part; once per worker.
  test.setTimeout(300_000);
  bundle = await bundleTab();
});

/** Window width → the frame that leaves the table the box the console leaves it there. */
const FRAMES = { 1280: 976, 1440: 1136, 1920: 1616 } as const;

test.describe('the Fields column of the Objects table shows its whole summary (objectstack#43387)', () => {
  test.setTimeout(120_000);

  for (const [window, width] of Object.entries(FRAMES)) {
    for (const { name, locale, dir, summaries } of [
      // A no-break space follows the count, so it never stands on a line alone.
      { name: 'English', locale: 'en-US', dir: 'ltr', summaries: ['All visible', '2\u00a0fields restricted'] },
      { name: 'Chinese', locale: 'zh-CN', dir: 'ltr', summaries: ['全部可见', '2\u00a0个字段受限'] },
      // An Arabic session reads the English copy, right to left.
      { name: 'Arabic', locale: 'en-US', dir: 'rtl', summaries: ['All visible', '2\u00a0fields restricted'] },
    ] as const) {
      test(`${name}, ${window} px window`, async ({ page }) => {
        await mount(page, { locale, dir, width });
        const r = await read(page);
        expect(r.summaries.map((s) => s.text)).toEqual(summaries);
        for (const s of r.summaries) expect(s.cut, `"${s.text}" sticks out of the box`).toBe(0);
        expect(r.held, 'the table is wider than its box').toBeLessThanOrEqual(r.shown);
        // At most the count on one line and the rest on the next: no word is broken.
        for (const s of r.summaries) expect(s.lines, `lines of "${s.text}"`).toBeLessThanOrEqual(2);
      });
    }
  }

  test('CONTROL: a box with room for the full padding keeps it, and the narrow rule leaves an open field list alone', async ({ page }) => {
    await mount(page, { locale: 'en-US', dir: 'ltr', width: FRAMES[1920] });
    expect((await read(page)).padding).toBe('16px');
    await mount(page, { locale: 'en-US', dir: 'ltr', width: FRAMES[1440] });
    expect((await read(page)).padding).toBe('6px');
    await page.getByTestId('permission-set-fields-toggle').last().click();
    const nested = page.locator('[data-testid="permission-set-objects"] table table td').first();
    await expect(nested).toBeVisible();
    expect(await nested.evaluate((el) => getComputedStyle(el).paddingInlineStart)).toBe('0px');
  });
});

/** What stands at one sideways position of the table's box: names out of view, and the controls a tap would reach. */
interface Position {
  names: { text: string; cut: number }[];
  reached: string[];
}

/** Scrolls the box from its start to its end, a quarter of its width at a time, and reads every position. */
async function sweep(page: Page): Promise<{ controls: string[]; positions: Position[]; edge: string[] }> {
  return page.evaluate(async () => {
    const box = document.querySelector<HTMLElement>('[data-testid="permission-set-objects-scroll"]')!;
    const rows = [...box.querySelectorAll<HTMLElement>('thead tr, [data-testid="permission-set-object-row"]')];
    const controls = [...box.querySelectorAll<HTMLElement>('tbody button, tbody select')];
    const id = (el: Element) => `${el.closest('[data-object]')!.getAttribute('data-object')} ${controls.indexOf(el as HTMLElement)}`;
    const sign = document.documentElement.dir === 'rtl' ? -1 : 1;
    const end = box.scrollWidth - box.clientWidth;
    const positions: Position[] = [];
    const edge: string[] = [];
    for (let left = 0; ; left = Math.min(left + box.clientWidth / 4, end)) {
      box.scrollLeft = sign * left;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const pane = box.getBoundingClientRect();
      positions.push({
        names: rows.map((row) => {
          const cell = row.firstElementChild!;
          const range = document.createRange();
          range.selectNodeContents(cell);
          const r = range.getBoundingClientRect();
          const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
          const covered = !hit || !cell.contains(hit);
          return { text: cell.textContent ?? '', cut: covered ? r.width : Math.max(Math.ceil(r.right - pane.right), Math.ceil(pane.left - r.left), 0) };
        }),
        reached: controls
          .filter((el) => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            return !!hit && (el === hit || el.contains(hit));
          })
          .map(id),
      });
      edge.push(getComputedStyle(rows[1].firstElementChild!, '::after').display);
      if (left >= end) break;
    }
    return { controls: controls.map(id), positions, edge };
  });
}

/** The frame a 390 px phone leaves the table beside the page's own padding. */
const PHONE = 358;

test.describe('on a phone the object names stay in view while the Objects table scrolls (objectstack#45984)', () => {
  test.setTimeout(120_000);

  for (const { name, locale, dir, heading } of [
    { name: 'English', locale: 'en-US', dir: 'ltr', heading: 'Object' },
    { name: 'Chinese', locale: 'zh-CN', dir: 'ltr', heading: '对象' },
    { name: 'Arabic', locale: 'en-US', dir: 'rtl', heading: 'Object' },
  ] as const) {
    test(name, async ({ page }) => {
      await mount(page, { locale, dir, width: PHONE });
      const { controls, positions, edge } = await sweep(page);
      expect(positions.length, 'the table does not scroll sideways: nothing is measured').toBeGreaterThan(3);
      for (const [i, p] of positions.entries()) {
        expect(p.names, `position ${i}`).toEqual([heading, 'Site Visit', 'Work Order'].map((text) => ({ text, cut: 0 })));
      }
      // Every box, scope and field list can be tapped at one position or another.
      expect(controls.length).toBeGreaterThan(20);
      expect([...new Set(positions.flatMap((p) => p.reached))].sort()).toEqual([...controls].sort());
      // The names' edge shows once columns slide under it, not before.
      expect(edge).toEqual(positions.map((_, i) => (i === 0 ? 'none' : 'block')));
    });
  }

  // The browser leaves a wide select that is partly in view where it stands, so the ask is a part to see, not all of it.
  test('a box reached by keyboard, forwards or back, does not end up under the names', async ({ page }) => {
    await mount(page, { locale: 'en-US', dir: 'ltr', width: PHONE });
    const row = page.locator('[data-object="fieldops_site_visit"]');
    await row.getByTestId('permission-set-flag-allowRead').focus();
    const under: string[] = [];
    const walk = async (key: string) => {
      for (;;) {
        await page.keyboard.press(key);
        const at = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement;
          if (el.closest('[data-object]')?.getAttribute('data-object') !== 'fieldops_site_visit') return null;
          const r = el.getBoundingClientRect();
          const name = el.closest('tr')!.firstElementChild!.getBoundingClientRect();
          return { what: el.getAttribute('data-testid') ?? '', hidden: r.right - name.right < Math.min(r.width, 40) };
        });
        if (!at) return;
        if (at.hidden) under.push(`${key} ${at.what}`);
      }
    };
    await walk('Tab');
    await page.keyboard.press('Shift+Tab');
    await walk('Shift+Tab');
    expect(under).toEqual([]);
  });

  test('CONTROL: a table that fits its box draws no edge and no background of its own under the names', async ({ page }) => {
    await mount(page, { locale: 'en-US', dir: 'ltr', width: FRAMES[1440] });
    const cell = page.getByTestId('permission-set-object-row').first().locator('td').first();
    expect(await cell.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el, '::after').display])).toEqual([
      'rgba(0, 0, 0, 0)',
      'none',
    ]);
  });
});

/** What stands at one position of an open field list: field names out of view or covered, and the controls a tap would reach. */
interface ListPosition {
  at: string;
  hidden: string[];
  reached: string[];
}

/** Scrolls the table's box, then the open field list's own box, from start to end, and reads every position. */
async function sweepFieldList(page: Page): Promise<{ controls: string[]; table: ListPosition[]; list: ListPosition[]; edge: string[]; lines: Record<string, number> }> {
  return page.evaluate(async () => {
    const box = document.querySelector<HTMLElement>('[data-testid="permission-set-objects-scroll"]')!;
    const own = document.querySelector<HTMLElement>('[data-testid="permission-set-fields-scroll"]')!;
    const names = [...own.querySelectorAll<HTMLElement>('tr')].map((row) => row.firstElementChild as HTMLElement);
    const controls = [...document.querySelectorAll<HTMLElement>('[data-testid="permission-set-field-rows"] button')];
    const sign = document.documentElement.dir === 'rtl' ? -1 : 1;
    const uncovered = (el: HTMLElement, r: DOMRect) => {
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      return !!hit && (el === hit || el.contains(hit));
    };
    const edge: string[] = [];
    const read = (at: string): ListPosition => {
      const pane = box.getBoundingClientRect();
      const inPane = (r: DOMRect) => r.left >= pane.left - 1 && r.right <= pane.right + 1;
      return {
        at,
        hidden: names.flatMap((cell) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          const r = range.getBoundingClientRect();
          return inPane(r) && uncovered(cell, r) ? [] : [cell.textContent ?? ''];
        }),
        reached: controls.flatMap((el, i) => (uncovered(el, el.getBoundingClientRect()) ? [`${i} ${el.getAttribute('aria-label') ?? el.textContent}`] : [])),
      };
    };
    const walk = async (scroller: HTMLElement, what: string, each?: () => void): Promise<ListPosition[]> => {
      const out: ListPosition[] = [];
      const end = scroller.scrollWidth - scroller.clientWidth;
      for (let left = 0; ; left = Math.min(left + scroller.clientWidth / 4, end)) {
        scroller.scrollLeft = sign * left;
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        out.push(read(`${what} at ${Math.round(left)}`));
        each?.();
        if (left >= end) return out;
      }
    };
    // How many lines each heading and field name takes.
    const lines = Object.fromEntries(
      [...own.querySelectorAll('thead th, [data-field] > td:first-child')].flatMap((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        return rects.length === 0 ? [] : [[cell.textContent ?? '', new Set(rects.map((r) => Math.round(r.bottom))).size]];
      }),
    );
    const table = await walk(box, 'table');
    const list = await walk(own, 'list', () => edge.push(getComputedStyle(names[1], '::after').display));
    return { controls: controls.map((el, i) => `${i} ${el.getAttribute('aria-label') ?? el.textContent}`), table, list, edge, lines };
  });
}

test.describe("on a phone an open field list's names stay in view while the table scrolls (objectstack#46020)", () => {
  test.setTimeout(120_000);

  for (const studio of [false, true]) {
    for (const { name, locale, dir } of [
      { name: 'English', locale: 'en-US', dir: 'ltr' },
      { name: 'Chinese', locale: 'zh-CN', dir: 'ltr' },
      { name: 'Arabic', locale: 'en-US', dir: 'rtl' },
    ] as const) {
      test(`${studio ? 'Studio' : 'Setup'}, ${name}`, async ({ page }) => {
        await mount(page, { locale, dir, width: PHONE, studio });
        await page.getByTestId('permission-set-fields-toggle').last().click();
        await style(page);
        const { controls, table, list, edge, lines } = await sweepFieldList(page);
        expect(table.length, 'the table does not scroll sideways: nothing is measured').toBeGreaterThan(3);
        for (const p of [...table, ...list]) expect(p.hidden, p.at).toEqual([]);
        // Chinese wraps after any character: a short name, or a heading, is not stood on its end.
        if (locale === 'zh-CN') {
          expect(Object.keys(lines)).toEqual(expect.arrayContaining(['剩余预算', '客户签字']));
          expect(Object.entries(lines).filter(([, n]) => n > 1)).toEqual([]);
        }
        // Every box, condition and button of the list can be tapped at one position or another.
        expect(controls.length).toBeGreaterThan(4);
        expect([...new Set(list.flatMap((p) => p.reached))].sort()).toEqual([...controls].sort());
        // Studio's condition column makes the list wider than the phone: it scrolls in its own box.
        if (studio) expect(list.length, 'the list does not scroll in its own box').toBeGreaterThan(1);
        expect(edge).toEqual(list.map((_, i) => (i === 0 ? 'none' : 'block')));
      });
    }
  }

  test('a bar the page draws over the table, as its save bar is, covers the pinned names', async ({ page }) => {
    await mount(page, { locale: 'en-US', dir: 'ltr', width: PHONE });
    await page.getByTestId('permission-set-fields-toggle').last().click();
    await style(page);
    const over = await page.evaluate(() => {
      const names = [...document.querySelectorAll('[data-testid="permission-set-object-row"] > td:first-child, [data-field] > td:first-child')];
      const at = () =>
        names.map((el) => {
          const r = el.getBoundingClientRect();
          return document.elementFromPoint(r.left + 20, (r.top + r.bottom) / 2);
        });
      const seen = at().every((hit, i) => !!hit && names[i].contains(hit));
      const bar = document.createElement('div');
      bar.style.cssText = 'position:sticky;bottom:0;height:800px;margin-top:-800px';
      document.getElementById('root')!.append(bar);
      return { names: names.length, seen, covered: at().every((hit) => hit === bar) };
    });
    expect(over).toEqual({ names: 4, seen: true, covered: true });
  });

  test('CONTROL: in a table that fits, an open list keeps its place and has no scrolling box of its own', async ({ page }) => {
    for (const studio of [false, true]) {
      await mount(page, { locale: 'en-US', dir: 'ltr', width: FRAMES[1440], studio });
      await page.getByTestId('permission-set-fields-toggle').last().click();
      await style(page);
      expect(
        await page.getByTestId('permission-set-field-rows').evaluate((el) => {
          const own = el.querySelector('[data-testid="permission-set-fields-scroll"]')!;
          const cell = el.parentElement!.getBoundingClientRect();
          return { inset: Math.round(el.getBoundingClientRect().left - cell.left), overflow: getComputedStyle(own).overflowX };
        }),
      ).toEqual({ inset: 16, overflow: 'visible' });
    }
  });
});
