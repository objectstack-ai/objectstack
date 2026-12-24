import { test, expect, type Page } from '@playwright/test';
import { compile } from 'tailwindcss';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { uiRoot } from '../scripts/ui-root.mjs';

/**
 * GEOMETRY pin for the page `row-table` block at phone width (objectstack#41731).
 *
 * Measured before the change: below `md` the block drew its desktop table in
 * the `Table` primitive's sideways scroller, so on the AI employees page
 * (cloud#5874, six columns) the first screen held the first column or two, and
 * a row's status and its "⋮" menu were off to the right. A phone user could
 * neither see whether an AI was off nor turn it off. Now, below `md`, each row
 * is a stacked card that leads with the first column, keeps the row's menu in
 * its top corner, and lists every other column as its label and value; the
 * precedent is the approvals inbox's two faces (objectstack#35449). This spec
 * measures, at 360 and 390 px, in English and in Chinese, with the console's
 * header and page title above the block: no horizontal page overflow, the
 * first row's status chip, its second line and its "⋮" inside the viewport
 * and above the fold, and the "⋮" at the 44 px touch floor; and at 1280 px the
 * table as before, with the cards not drawn. A row that offers no action
 * draws the block's `rowActionsFallback` sentence on its own line under the
 * title, measured with the longest shipped copy: the title keeps its line and
 * the sentence stays inside the card (in the corner box, before the fix, the
 * title was 0 px wide at 360).
 *
 * A Playwright spec and not a vitest test for the reason
 * `ai-approvals-inbox-phone-35449.spec.ts` gives: jsdom has no layout engine.
 * The DOM half (which face carries which classes, the card holding every
 * column, the corner's menu) is pinned beside the block in
 * `rowTable-31856.test.tsx`.
 *
 * REAL, read out of the sources at run time: every class string of the
 * block's faces (`productBlocks.tsx`), the card trigger's
 * (`rowTableActions.tsx`), the grid's compact row classes, and the base
 * classes of the `@object-ui/components` primitives they render through
 * (Button's `cva` with its ghost variant and icon size, Badge, Table), merged
 * the way `cn` merges them, plus real Tailwind compiled from the installed
 * `tailwindcss` for exactly those candidates. FIXTURE: the rows and labels
 * (the AI employees page's six columns), the 120 px of console header and
 * page title above the block, the page's 16 px gutter, and the element trees,
 * transcribed from the block.
 *
 * Not vacuous: the 390 px leg also measures the pre-change arm, the table
 * shown at phone width, and requires it to fail the same checks; a 360 px leg
 * puts the fallback sentence back in the corner and requires the title to be
 * squeezed.
 */

const REPO_ROOT = uiRoot();
const read = (rel: string) => readFileSync(path.join(REPO_ROOT, rel), 'utf8');

const BLOCK_FILE = 'packages/app-shell/src/console/blocks/productBlocks.tsx';
const ACTIONS_FILE = 'packages/app-shell/src/console/blocks/rowTableActions.tsx';
const COMPACT_FILE = 'packages/plugin-grid/src/objectGridCompactRow.ts';
const UI = 'packages/components/src/ui';
const SRC: Record<string, string> = {
  [BLOCK_FILE]: read(BLOCK_FILE),
  [ACTIONS_FILE]: read(ACTIONS_FILE),
  [COMPACT_FILE]: read(COMPACT_FILE),
};
for (const f of ['button', 'badge', 'table']) SRC[`${UI}/${f}.tsx`] = read(`${UI}/${f}.tsx`);

/**
 * One capture out of a source; a capture missing a token throws, so a drifted
 * match cannot pass. The tokens are structural ones the capture always holds,
 * so an ablation of the phone face reaches the measurement instead of
 * stopping here.
 */
function grab(file: string, re: RegExp, mustContain: string[] = []): string {
  const m = SRC[file].match(re);
  if (!m) throw new Error(`${file}: nothing matched ${re}`);
  const cls = m[1];
  for (const token of mustContain) {
    if (!cls.split(/\s+/).includes(token)) {
      throw new Error(
        `${file}: ${re} matched "${cls}", which does not carry "${token}" — the extraction ` +
          'walked onto the wrong string, so this measurement would be meaningless.',
      );
    }
  }
  return cls;
}

const requireFromComponents = createRequire(path.join(REPO_ROOT, 'packages/components/package.json'));
const { twMerge } = requireFromComponents('tailwind-merge') as { twMerge: (...c: string[]) => string };
const cn = (...parts: Array<string | false | undefined>) => twMerge(parts.filter(Boolean).join(' '));

const BTN = `${UI}/button.tsx`;
const button = {
  base: grab(BTN, /cva\(\s*"([^"]+)"/, ['inline-flex']),
  ghost: grab(BTN, /ghost: "([^"]+)"/, ['hover:bg-accent']),
  icon: grab(BTN, /icon: "([^"]+)"/, ['h-10']),
};
const BASE = {
  badge: grab(`${UI}/badge.tsx`, /cva\(\s*(?:\/\/[^\n]*\n\s*)*"([^"]+)"/, ['whitespace-nowrap']),
  tableBox: grab(`${UI}/table.tsx`, /<div className=\{cn\("(relative w-full overflow-auto)"/, ['overflow-auto']),
  table: grab(`${UI}/table.tsx`, /cn\("(w-full caption-bottom text-sm)"/, ['w-full']),
  th: grab(`${UI}/table.tsx`, /"(h-12 px-4 text-start align-middle[^"]+)"/, ['px-4']),
  td: grab(`${UI}/table.tsx`, /cn\("(p-4 align-middle[^"]+)"/, ['p-4']),
  compactCell: grab(COMPACT_FILE, /OBJECT_GRID_COMPACT_CELL_CLASS = '([^']+)'/, ['h-9']),
  compactHead: grab(COMPACT_FILE, /OBJECT_GRID_COMPACT_HEAD_CLASS = '([^']+)'/, ['h-9']),
};

const B = BLOCK_FILE;
const BLOCK = {
  tableFace: grab(B, /<div className="([^"]+)" data-testid="row-table-table-face">/, ['hidden']),
  cards: grab(B, /<ul className="([^"]+)" data-testid="row-table-cards">/, ['space-y-2']),
  card: grab(B, /<li key=\{rowIndex\} className="([^"]+)" data-testid=\{`row-table-card-\$\{rowIndex\}`\}>/, ['border']),
  cardHead: grab(B, /data-testid=\{`row-table-card-\$\{rowIndex\}`\}>\s*<div className="([^"]+)">/, ['flex']),
  lead: grab(B, /<div className="([^"]+)" data-testid=\{`row-table-card-lead-\$\{rowIndex\}`\}>/, ['min-w-0']),
  corner: grab(B, /<div className="([^"]+)" data-testid=\{`row-table-card-actions-\$\{rowIndex\}`\}>/, ['shrink-0']),
  dl: grab(B, /<dl className="([^"]+)">/, ['grid']),
  dt: grab(B, /<dt className="([^"]+)">/, ['text-muted-foreground']),
  dd: grab(B, /<dd\s+className=\{cn\('([^']+)'/, ['min-w-0']),
  twoLines: grab(B, /<div className="([^"]+)">\s*<span>\{value\}<\/span>/, ['flex-col']),
  secondary: grab(B, /<span\s+className="([^"]+)"\s+data-testid=\{testId\}/, ['text-muted-foreground']),
};
const TRIGGER_CARD = grab(ACTIONS_FILE, /\? '(h-11 w-11[^']*)'/, ['h-11']);
const FALLBACK_CARD = grab(ACTIONS_FILE, /<p className="([^"]+)" data-testid=\{`\$\{prefix\}-actions-fallback-\$\{rowIndex\}`\}>/, ['text-sm']);
const FALLBACK_TABLE = grab(ACTIONS_FILE, /<span className="([^"]+)" data-testid=\{`\$\{prefix\}-actions-fallback-\$\{rowIndex\}`\}>/, ['sm:whitespace-nowrap']);
const TRIGGER_TABLE = grab(ACTIONS_FILE, /: '(h-6 w-6[^']*)'/, ['h-6']);

type Labels = { columns: string[]; types: string[]; on: string; off: string; by: string; menu: string; fallback: string };
const EN: Labels = {
  columns: ['Name', 'Type', 'Owner', 'Last activity', 'Status'],
  types: ['Agent', 'Customer agent', 'Member AI'],
  on: 'On',
  off: 'Turned off',
  by: 'By',
  menu: 'Open menu',
  // Cloud's WeCom admin copy for the viewer's own binding: the longest
  // `rowActionsFallback` a shipped page draws.
  fallback: 'Your own binding: unbind it under Linked accounts',
};
const ZH: Labels = {
  columns: ['名称', '类型', '所有者', '最近活动', '状态'],
  types: ['智能体', '客户智能体', '成员 AI'],
  on: '已启用',
  off: '已停用',
  by: '操作人',
  menu: '打开菜单',
  fallback: '你自己的绑定：请在「已关联账号」中解绑',
};

type Row = { id: string; name: string; type: number; owner: string; at: string; off: boolean; reason: string; fallback?: true };
const ROWS: Row[] = [
  { id: 'r0', name: 'Quarterly forecast assistant for the sales team', type: 1, owner: 'li.xiaomei@example.com', at: '2026-12-16 15:42', off: true, reason: 'Answers quoted the wrong price list to two customers' },
  { id: 'r1', name: 'Support triage', type: 0, owner: 'Wang Fang', at: '2026-12-17 09:05', off: false, reason: '' },
  { id: 'r2', name: 'Contract reviewer', type: 2, owner: 'Zhang Wei', at: '—', off: false, reason: '' },
  // A row that offers no action: it draws `rowActionsFallback` instead of the menu.
  { id: 'r3', name: 'Wang Fang personal assistant', type: 2, owner: 'Wang Fang', at: '—', off: false, reason: '', fallback: true },
];
/** The pre-fix card, the fallback sentence in the corner box built for the "⋮". */
const FALLBACK_IN_CORNER = 'text-sm text-muted-foreground sm:whitespace-nowrap';

const dots = '<svg class="h-4 w-4" width="16" height="16"></svg>';

/**
 * The block, as the AI employees page draws it, under 120 px of console
 * header and page title. `tableAtPhone` shows the table face below `md` and
 * hides the cards — the pre-change arm.
 */
function block(l: Labels, opts: { tableAtPhone?: boolean; fallbackInCorner?: boolean } = {}): string {
  const tableFace = opts.tableAtPhone ? 'block' : BLOCK.tableFace;
  const cardsFace = opts.tableAtPhone ? cn(BLOCK.cards, 'hidden') : BLOCK.cards;
  const status = (r: Row, where: string) => {
    const chip = `<span class="${BASE.badge}" data-status="${where} ${r.id}">${r.off ? l.off : l.on}</span>`;
    return r.off
      ? `<div class="${BLOCK.twoLines}"><span>${chip}</span><span class="${BLOCK.secondary}" data-second="${where} ${r.id}">${l.by} Li Xiaomei · ${r.reason}</span></div>`
      : chip;
  };
  const trigger = (r: Row, where: string, cls: string) =>
    r.fallback ? '' : `<button data-menu="${where} ${r.id}" class="${cn(button.base, button.ghost, button.icon, cls)}">${dots}<span class="sr-only">${l.menu}</span></button>`;
  const values = (r: Row) => [r.name, l.types[r.type], r.owner, r.at];
  const tableTrail = (r: Row) =>
    r.fallback ? `<span class="${FALLBACK_TABLE}" data-fallback="table ${r.id}">${l.fallback}</span>` : trigger(r, 'table', TRIGGER_TABLE);
  const td = (inner: string, extra = '') => `<td class="${cn(BASE.td, BASE.compactCell, extra)}">${inner}</td>`;
  const tableRows = ROWS.map((r) =>
    `<tr class="border-b">${values(r).map((v) => td(v)).join('')}${td(status(r, 'table'))}` +
    `${td(tableTrail(r), 'w-px text-right')}</tr>`,
  ).join('');
  const heads = l.columns.map((c) => `<th class="${cn(BASE.th, BASE.compactHead)}">${c}</th>`).join('') +
    `<th class="${cn(BASE.th, BASE.compactHead, 'w-px')}"></th>`;
  const cards = ROWS.map((r) => {
    const [lead, ...rest] = values(r);
    const pairs = rest.map((v, i) => `<dt class="${BLOCK.dt}">${l.columns[i + 1]}</dt><dd class="${BLOCK.dd}">${v}</dd>`).join('') +
      `<dt class="${BLOCK.dt}">${l.columns[4]}</dt><dd class="${BLOCK.dd}">${status(r, 'card')}</dd>`;
    const sentence = (cls: string) => `<${opts.fallbackInCorner ? 'span' : 'p'} class="${cls}" data-fallback="card ${r.id}">${l.fallback}</${opts.fallbackInCorner ? 'span' : 'p'}>`;
    const corner = r.fallback && opts.fallbackInCorner ? sentence(FALLBACK_IN_CORNER) : trigger(r, 'card', TRIGGER_CARD);
    const ownLine = r.fallback && !opts.fallbackInCorner ? sentence(FALLBACK_CARD) : '';
    return `<li data-card="${r.id}" class="${BLOCK.card}"><div class="${BLOCK.cardHead}">` +
      `<div class="${BLOCK.lead}" data-lead="${r.id}">${lead}</div><div class="${BLOCK.corner}">${corner}</div></div>` +
      `${ownLine}<dl class="${BLOCK.dl}">${pairs}</dl></li>`;
  }).join('');
  return (
    `<div id="chrome" style="height:120px">header and page title</div>` +
    `<div id="block" class="w-full">` +
    `<div id="table-face" class="${tableFace}"><div id="table-box" class="${BASE.tableBox}"><table class="${BASE.table}">` +
    `<thead><tr>${heads}</tr></thead><tbody>${tableRows}</tbody></table></div></div>` +
    `<ul id="card-face" class="${cardsFace}">${cards}</ul></div>`
  );
}

let css = '';
test.beforeAll(async () => {
  const twEntry = fileURLToPath(import.meta.resolve('tailwindcss/index.css'));
  const compiler = await compile('@import "tailwindcss";', {
    base: path.dirname(twEntry),
    loadStylesheet: async (id: string, base: string) => {
      const file = id === 'tailwindcss' ? twEntry : path.resolve(base, id);
      return { path: file, base: path.dirname(file), content: readFileSync(file, 'utf8') };
    },
  });
  const html = [block(EN), block(EN, { tableAtPhone: true }), block(EN, { fallbackInCorner: true })].join(' ');
  const candidates = html.match(/class="([^"]+)"/g) ?? [];
  css = compiler.build(candidates.flatMap((c) => c.slice(7, -1).split(/\s+/)).filter(Boolean));
  if (!css.includes('@media')) throw new Error('Tailwind produced no media queries — `md:hidden` would be inert.');
});

type Box = { left: number; right: number; top: number; bottom: number; width: number; height: number };
type Reading = {
  docScrollWidth: number;
  boxes: Record<string, Box>;
  tableBox: { clientWidth: number; scrollWidth: number };
  clipped: string[];
};

async function measure(page: Page, width: number, height: number, body: string): Promise<Reading> {
  await page.setViewportSize({ width, height });
  await page.setContent(
    `<style>html,body{margin:0}body{padding:16px;font:14px sans-serif}${css}</style>${body}`,
    { waitUntil: 'load' },
  );
  await page.evaluate(() => document.fonts?.ready);
  return page.evaluate(() => {
    const round = (n: number) => Math.round(n * 100) / 100;
    const box = (el: Element): Box => {
      const r = el.getBoundingClientRect();
      return { left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom), width: round(r.width), height: round(r.height) };
    };
    const boxes: Record<string, Box> = {};
    for (const attr of ['data-menu', 'data-status', 'data-second', 'data-card', 'data-lead', 'data-fallback']) {
      document.querySelectorAll(`[${attr}]`).forEach((el) => { boxes[`${attr.slice(5)} ${el.getAttribute(attr)}`] = box(el); });
    }
    for (const id of ['block', 'table-face', 'card-face']) {
      const el = document.getElementById(id);
      if (el) boxes[id] = box(el);
    }
    const tb = document.getElementById('table-box');
    // Anything drawn in a card that reaches past the card's own edge is cut
    // off sideways (the screen-reader-only label is clipped on purpose).
    const clipped = Array.from(document.querySelectorAll('#card-face li *'))
      .filter((el) => (el as HTMLElement).offsetParent !== null && !el.classList.contains('sr-only'))
      .filter((el) => {
        const card = el.closest('li')!.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.left < card.left - 0.5 || r.right > card.right + 0.5);
      })
      .map((el) => `${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').split(/\s+/).slice(0, 3).join('.')}`);
    return {
      docScrollWidth: document.documentElement.scrollWidth,
      boxes,
      tableBox: { clientWidth: tb?.clientWidth ?? 0, scrollWidth: tb?.scrollWidth ?? 0 },
      clipped,
    };
  });
}

/** On the first screen: inside the viewport sideways, and above the fold. */
const onFirstScreen = (b: Box | undefined, width: number, height: number) =>
  !!b && b.width > 0 && b.left >= -0.5 && b.right <= width + 0.5 && b.top >= -0.5 && b.bottom <= height + 0.5;

const PHONES = [[360, 740], [390, 844]] as const;
/** The fallback row's title, "Wang Fang personal assistant", on one line: wider than this, and not two lines tall. */
const MIN_TITLE = 150;
const MAX_ONE_LINE = 30;

test.describe('row-table at phone width (objectstack#41731)', () => {
  for (const [lang, l] of [['en', EN], ['zh-CN', ZH]] as const) {
    for (const [width, height] of PHONES) {
      test(`${lang} ${width}px: the first row's status and its menu are on the first screen`, async ({ page }) => {
        const r = await measure(page, width, height, block(l));
        expect(r.docScrollWidth, 'the page scrolls sideways').toBeLessThanOrEqual(width);
        expect(r.boxes['table-face'].width, 'the table is drawn at phone width').toBe(0);
        const status = r.boxes['status card r0'];
        expect(onFirstScreen(status, width, height), `status of r0 ${JSON.stringify(status)}`).toBe(true);
        const second = r.boxes['second card r0'];
        expect(onFirstScreen(second, width, height), `second line of r0 ${JSON.stringify(second)}`).toBe(true);
        const menu = r.boxes['menu card r0'];
        expect(onFirstScreen(menu, width, height), `menu of r0 ${JSON.stringify(menu)}`).toBe(true);
        expect(menu.height, 'the menu is under the 44 px touch floor').toBeGreaterThanOrEqual(44);
        expect(menu.width, 'the menu is under the 44 px touch floor').toBeGreaterThanOrEqual(44);
        for (const row of ROWS) {
          const card = r.boxes[`card ${row.id}`];
          expect(card.left >= 0 && card.right <= width, `card ${row.id} ${JSON.stringify(card)}`).toBe(true);
          if (row.fallback) {
            // The fallback sentence is on its own line under the title, inside
            // the card, and the title keeps the card's width.
            const lead = r.boxes[`lead ${row.id}`];
            const fallback = r.boxes[`fallback card ${row.id}`];
            expect(lead.width, `the title of ${row.id} is squeezed ${JSON.stringify(lead)}`).toBeGreaterThanOrEqual(MIN_TITLE);
            expect(lead.height, `the title of ${row.id} wraps ${JSON.stringify(lead)}`).toBeLessThan(MAX_ONE_LINE);
            expect(fallback.top, `the fallback of ${row.id} shares the title's line`).toBeGreaterThanOrEqual(lead.bottom - 0.5);
            expect(fallback.left >= card.left - 0.5 && fallback.right <= card.right + 0.5, `fallback ${JSON.stringify(fallback)}`).toBe(true);
            expect(r.boxes[`menu card ${row.id}`]).toBeUndefined();
            continue;
          }
          const m = r.boxes[`menu card ${row.id}`];
          expect(m.right, `the menu of ${row.id} leaves its card`).toBeLessThanOrEqual(card.right + 0.5);
          expect(m.top, `the menu of ${row.id} sits above its card`).toBeGreaterThanOrEqual(card.top - 0.5);
        }
        expect(r.clipped, 'something in a card is cut sideways').toEqual([]);
      });
    }
  }

  test('not vacuous at 390px: the table at phone width fails the same checks', async ({ page }) => {
    const r = await measure(page, 390, 844, block(EN, { tableAtPhone: true }));
    expect(r.tableBox.scrollWidth, 'the table fit a phone, so the card check measured nothing')
      .toBeGreaterThan(r.tableBox.clientWidth);
    expect(onFirstScreen(r.boxes['status table r0'], 390, 844), 'the status in the table was on screen at 390px').toBe(false);
    expect(onFirstScreen(r.boxes['menu table r0'], 390, 844), 'the menu in the table was on screen at 390px').toBe(false);
  });

  test('not vacuous at 360px: the fallback sentence in the corner squeezes the title', async ({ page }) => {
    const r = await measure(page, 360, 740, block(EN, { fallbackInCorner: true }));
    const lead = r.boxes['lead r3'];
    expect(lead.width < MIN_TITLE || lead.height >= MAX_ONE_LINE, `the title kept its line ${JSON.stringify(lead)}`).toBe(true);
  });

  test('1280px control: the table as before, the cards not drawn', async ({ page }) => {
    const r = await measure(page, 1280, 800, block(EN));
    expect(r.docScrollWidth).toBeLessThanOrEqual(1280);
    expect(r.boxes['card-face'].width, 'the phone cards are drawn on a desktop').toBe(0);
    expect(r.boxes['table-face'].width).toBeGreaterThan(0);
    expect(r.tableBox.scrollWidth, 'the table scrolls sideways at 1280px').toBeLessThanOrEqual(r.tableBox.clientWidth);
    for (const row of ROWS) {
      expect(onFirstScreen(r.boxes[`status table ${row.id}`], 1280, 800), `status of ${row.id}`).toBe(true);
      const trail = row.fallback ? `fallback table ${row.id}` : `menu table ${row.id}`;
      expect(onFirstScreen(r.boxes[trail], 1280, 800), `${trail}`).toBe(true);
    }
  });
});
