import { test, expect, type Page } from '@playwright/test';
import { compile } from 'tailwindcss';
import { createServer, type Plugin } from 'vite';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { uiRoot } from '../scripts/ui-root.mjs';

/**
 * GEOMETRY pin for objectstack#43785: from 768px up a sidebar's one-line menu
 * rows and group labels are 28px high, with what sits on a row still centred.
 *
 * jsdom has no layout engine, and the height comes from a stylesheet rule that
 * has to win over the primitive's own `h-8` and over the expanded icon-mode
 * rule, so only a browser can read it.
 *
 * REAL: the shadcn sidebar primitive, server-rendered from source by Vite,
 * `sidebar-fixes.css` as shipped, and Tailwind compiled for the classes the
 * markup carries. The placeholder's and the boot frame's rows are read from
 * their sources' class strings. FIXTURE: the rows themselves (a 20px tile, a
 * line of text), and the phone's rows, whose `min-h-[44px]` is the class
 * `NavigationRenderer` gives them. The running console is read by hand.
 *
 * The same rows hold where an entry's count stands: at the row's end, moving
 * over only while the row's hover-only action shows. Its classes are read from
 * `NavigationRenderer`'s source.
 */

const ROOT = uiRoot();
const source = (rel: string) => path.join(ROOT, rel);
const read = (rel: string) => readFileSync(source(rel), 'utf8');

const SIDEBAR = source('packages/components/src/ui/sidebar.tsx');
const FIXES = read('packages/components/src/sidebar-fixes.css');
const ENTRY = '\0sidebar-row-height:entry';
/** Two workspace packages the primitive's imports reach, off the geometry path; this lane builds no `dist/`. */
const STUBS: Record<string, string> = {
  '@object-ui/i18n': 'export const createSafeTranslation = () => () => (key) => key;\n',
  '@object-ui/react': 'export const SchemaRenderer = () => null;\n',
};
const STUB = '\0sidebar-row-height:stub:';

/** The first capture of `re` in `rel`'s source, or a throw naming what is missing. */
function pick(rel: string, re: RegExp, what: string): string {
  const hit = re.exec(read(rel));
  if (!hit) throw new Error(`${rel}: ${what} not found`);
  return hit[1];
}
const PLACEHOLDER = pick(
  'packages/app-shell/src/layout/DesignModeMenu.tsx',
  /data-testid="design-menu-placeholder">\s*<div className="([^"]+)"/,
  'the menu editor placeholder',
);
const BOOT_ROW = pick(
  'packages/app-shell/src/console/ConsoleBootShell.tsx',
  /SIDEBAR_ROWS\.map\([^]*?<div key=\{i\} className="([^"]+)"/,
  "the boot frame's sidebar row",
);

/** `ENTRY_BADGE_CLASS`: the string literals of its `cn(…)`. */
const COUNT = [
  ...pick('packages/layout/src/NavigationRenderer.tsx', /const ENTRY_BADGE_CLASS = cn\(\n([^]*?)\n\);/, "the entry's count").matchAll(/'([^']+)'/g),
]
  .map((m) => m[1])
  .join(' ');
const COUNTED_LABEL = pick('packages/layout/src/NavigationRenderer.tsx', /const BADGED_LABEL_CLASS = '([^']+)';/, 'the label beside a count');

function fixtures(): Plugin {
  const code = `
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as S from ${JSON.stringify(SIDEBAR)};
const h = React.createElement;
const tile = h('span', { 'data-probe': 'tile', className: 'size-5 shrink-0' });
const row = (id, props, ...beside) =>
  h(S.SidebarMenuItem, { key: id }, h(S.SidebarMenuButton, { 'data-row': id, ...props }, tile, h('span', null, 'Projects')), ...beside);
export function render({ collapsible, open, phone }) {
  const phoneClass = phone ? 'min-h-[44px]' : undefined;
  const body = h(S.SidebarGroup, null,
    h(S.SidebarGroupLabel, { 'data-row': 'label', className: phoneClass }, 'Data'),
    h(S.SidebarMenu, null,
      row('plain', { className: phoneClass }),
      row('action', { className: phoneClass }, h(S.SidebarMenuAction, { 'data-on': 'action' })),
      row('badge', { className: phoneClass }, h(S.SidebarMenuBadge, { 'data-on': 'badge' }, '4')),
      row('large', { size: 'lg' }),
      ...[
        ['count', 'Approvals waiting for my decision this week', '3'],
        ['countAlone', 'Approvals waiting for my decision this week', '3'],
        ['countLong', 'Genehmigungsanfragenverwaltung', '99+'],
      ].map(([id, label, count]) =>
        h(S.SidebarMenuItem, { key: id },
          h(S.SidebarMenuButton, { 'data-row': id, className: phoneClass }, tile, h('span', { 'data-label': id, className: ${JSON.stringify(COUNTED_LABEL)} }, label),
            h('div', { 'data-count': id, className: ${JSON.stringify(COUNT)} }, count)),
          id !== 'countAlone' && h(S.SidebarMenuAction, { showOnHover: true, 'data-count-action': id, 'data-state': 'closed' }))),
      h('li', { key: 'p' }, h('div', { 'data-row': 'placeholder', className: ${JSON.stringify(PLACEHOLDER)} }, 'Choose')),
      h('li', { key: 'b' }, h('div', { 'data-row': 'boot', className: ${JSON.stringify(BOOT_ROW)} }))));
  // A phone draws no docked sidebar: its rows sit in a drawer or in the page.
  return renderToStaticMarkup(h(S.SidebarProvider, { defaultOpen: open }, phone ? body : h(S.Sidebar, { collapsible }, body)));
}
`;
  return {
    name: 'sidebar-row-height-fixtures',
    enforce: 'pre',
    resolveId: (id) => (id === 'sidebar-row-height:entry' ? ENTRY : id in STUBS ? STUB + id : null),
    load: (id) => (id === ENTRY ? code : id.startsWith(STUB) ? STUBS[id.slice(STUB.length)] : null),
  };
}

type Form = 'open' | 'openIcon' | 'rail' | 'phone';
let markup: Record<Form, string>;
let css = '';

test.beforeAll(async () => {
  // Vite's first server-render of the module graph takes seconds, once per worker.
  test.setTimeout(120_000);
  // `createServer` sets this to `development`, and a later file in the same
  // worker that bundles a page would then build one that never mounts.
  const nodeEnv = process.env.NODE_ENV;
  const server = await createServer({
    configFile: false,
    root: ROOT,
    cacheDir: path.join(os.tmpdir(), 'objectui-sidebar-row-height'),
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    plugins: [fixtures()],
  });
  try {
    const { render } = await server.ssrLoadModule('sidebar-row-height:entry');
    markup = {
      open: render({ collapsible: 'offcanvas', open: true }),
      openIcon: render({ collapsible: 'icon', open: true }),
      rail: render({ collapsible: 'icon', open: false }),
      phone: render({ open: true, phone: true }),
    };
  } finally {
    await server.close();
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
  }
  const entry = fileURLToPath(import.meta.resolve('tailwindcss/index.css'));
  const compiler = await compile('@import "tailwindcss";', {
    base: path.dirname(entry),
    loadStylesheet: async (id: string, base: string) => {
      const file = id === 'tailwindcss' ? entry : path.resolve(base, id);
      return { path: file, base: path.dirname(file), content: readFileSync(file, 'utf8') };
    },
  });
  const classes = Object.values(markup)
    .flatMap((html) => [...html.matchAll(/class="([^"]*)"/g)])
    .flatMap((m) => m[1].replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').split(/\s+/));
  css = compiler.build(classes.filter(Boolean));
});

async function readings(page: Page, form: Form, width: number, fixes = FIXES) {
  await page.setViewportSize({ width, height: 800 });
  await page.setContent(`<style>${css}</style><style>${fixes}</style>${markup[form]}`, { waitUntil: 'load' });
  return page.evaluate(() => {
    const box = (el: Element) => el.getBoundingClientRect();
    const middle = (el: Element) => box(el).top + box(el).height / 2;
    const rows = [...document.querySelectorAll<HTMLElement>('[data-row]')];
    const row = (id: string) => rows.find((el) => el.dataset.row === id)!;
    return {
      heights: Object.fromEntries(rows.map((el) => [el.dataset.row, box(el).height])),
      tops: rows.map((el) => box(el).top),
      gap: box(row('action')).top - box(row('plain')).bottom,
      rowText: getComputedStyle(row('plain')).fontSize,
      labelText: getComputedStyle(row('label')).fontSize,
      tile: box(row('plain').querySelector('[data-probe="tile"]')!).height,
      // How far each thing on a row sits off that row's centre.
      offCentre: Object.fromEntries([
        ['tile', middle(row('plain').querySelector('[data-probe="tile"]')!) - middle(row('plain'))],
        ...[...document.querySelectorAll<HTMLElement>('[data-on]')].map((el) => [
          el.dataset.on,
          middle(el) - middle(row(el.dataset.on!)),
        ]),
      ]) as Record<string, number>,
    };
  });
}

test.describe('sidebar row height (objectstack#43785)', () => {
  for (const form of ['open', 'openIcon'] as const) {
    for (const width of [768, 1440]) {
      test(`${form} at ${width}px: one-line rows and labels are 28px, contents centred`, async ({ page }) => {
        const r = await readings(page, form, width);
        expect(r.heights).toMatchObject({ label: 28, plain: 28, action: 28, badge: 28, placeholder: 28, boot: 28 });
        expect([r.gap, r.rowText, r.labelText, r.tile]).toEqual([4, '14px', '12px', 20]);
        for (const [what, off] of Object.entries(r.offCentre)) {
          expect(Math.abs(off), `${what} off its row's centre`).toBeLessThanOrEqual(0.5);
        }
      });
    }

    test(`${form}: the two-line row keeps the height it has without the rule`, async ({ page }) => {
      const withRule = await readings(page, form, 1440);
      const without = await readings(page, form, 1440, FIXES.slice(0, FIXES.indexOf('@media')));
      expect(without.heights.plain, 'the control reads the primitive without the rule').toBeGreaterThan(28);
      expect(withRule.heights.large).toBe(without.heights.large);
    });
  }

  test('the collapsed icon rail reads exactly as it does without the rule', async ({ page }) => {
    const without = FIXES.slice(0, FIXES.indexOf('@media'));
    const pick = ({ heights: { label, plain, action, badge, large }, tops, offCentre }: Awaited<ReturnType<typeof readings>>) => ({
      heights: { label, plain, action, badge, large },
      tops,
      offCentre: offCentre.tile,
    });
    const rail = pick(await readings(page, 'rail', 1440));
    expect(rail).toEqual(pick(await readings(page, 'rail', 1440, without)));
    expect(rail.heights).toMatchObject({ label: 32, plain: 32 });
  });

  test('phone rows stay 44px', async ({ page }) => {
    const r = await readings(page, 'phone', 375);
    expect(r.heights).toMatchObject({ label: 44, plain: 44, action: 44, badge: 44, placeholder: 32 });
  });
});

test.describe("an entry's count in the menu", () => {
  /** How far the count's end sits from its row's, and from the start of the row's action. */
  const gaps = (page: Page) =>
    page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const count = box('[data-count="count"]');
      return {
        toRow: box('[data-row="count"]').right - count.right,
        toAction: box('[data-count-action="count"]').left - count.right,
        aloneToRow: box('[data-row="countAlone"]').right - box('[data-count="countAlone"]').right,
      };
    });
  const settle = (page: Page) => page.addStyleTag({ content: '* { transition: none !important }' });

  test('stands at the row\'s end at rest, as on a row with no action', async ({ page }) => {
    await readings(page, 'open', 1440);
    const { toRow, aloneToRow } = await gaps(page);
    expect(aloneToRow).toBe(8);
    expect(toRow).toBe(aloneToRow);
  });

  test('mirrors in a right-to-left page', async ({ page }) => {
    await readings(page, 'open', 1440);
    await settle(page);
    await page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'));
    const toEnd = await page.evaluate(() => {
      const left = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().left;
      return left('[data-count="count"]') - left('[data-row="count"]');
    });
    expect(toEnd).toBe(8);
  });

  test('moves clear of the action while it shows: hover, focus, menu open', async ({ page }) => {
    await readings(page, 'open', 1440);
    await settle(page);
    const label = () => page.locator('[data-label="count"]').boundingBox();
    const atRest = await label();
    await page.locator('[data-row="count"]').hover();
    expect((await gaps(page)).toAction).toBeGreaterThanOrEqual(0);
    expect(await label(), 'the label does not move').toEqual(atRest);
    await page.mouse.move(1000, 700);
    expect((await gaps(page)).toRow).toBe(8);
    await page.locator('[data-row="count"]').focus();
    expect((await gaps(page)).toAction).toBeGreaterThanOrEqual(0);
    await page.locator('[data-row="count"]').blur();
    await page.locator('[data-count-action="count"]').evaluate((el) => el.setAttribute('data-state', 'open'));
    expect((await gaps(page)).toAction).toBeGreaterThanOrEqual(0);
  });

  for (const form of ['open', 'openIcon'] as const) {
    for (const width of ['200px', '16rem']) {
      test(`${form}, ${width} wide: a label of one long word leaves the count whole`, async ({ page }) => {
        await readings(page, form, 1440);
        await settle(page);
        await page.evaluate((w) => {
          document.querySelector<HTMLElement>('[style*="--sidebar-width"]')!.style.setProperty('--sidebar-width', w);
        }, width);
        const read = () =>
          page.evaluate(() => {
            const row = document.querySelector('[data-row="countLong"]')!.getBoundingClientRect();
            const label = document.querySelector('[data-label="countLong"]')!.getBoundingClientRect();
            const count = document.querySelector<HTMLElement>('[data-count="countLong"]')!;
            const box = count.getBoundingClientRect();
            return { row: row.width, toEnd: row.right - box.right, afterLabel: box.left - label.right, cut: count.scrollWidth - count.clientWidth };
          });
        const atRest = await read();
        expect(atRest.row).toBeLessThan(width === '200px' ? 200 : 256);
        expect(atRest).toMatchObject({ toEnd: 8, cut: 0 });
        expect(atRest.afterLabel).toBeGreaterThanOrEqual(0);
        await page.locator('[data-row="countLong"]').hover();
        const hovered = await read();
        expect(hovered.toEnd).toBeGreaterThanOrEqual(8);
        expect(hovered.afterLabel).toBeGreaterThanOrEqual(0);
      });
    }
  }

  test('keeps clear of the action where it is always drawn', async ({ page }) => {
    await readings(page, 'phone', 375);
    expect((await gaps(page)).toAction).toBeGreaterThanOrEqual(0);
  });
});
