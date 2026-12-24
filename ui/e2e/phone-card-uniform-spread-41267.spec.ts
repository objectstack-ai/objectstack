import { test, expect, type Page } from '@playwright/test';
import { compile } from 'tailwindcss';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { uiRoot } from '../scripts/ui-root.mjs';

/**
 * GEOMETRY pin: every card of one list draws one layout (objectstack#41267).
 *
 * A grid card that follows `highlightFields` / `cardFields` spreads its
 * figures into labelled columns once it is wide enough (objectstack#39024).
 * Measured on the card, in the full-window chat at 1440px: most cards of an
 * answer's table drew columns, and the one whose status chip read
 * "Qualified" drew the one-line summary. The step was a container query on
 * the figures' own box, and the chip and the row's actions menu sit beside
 * that box, so a wider chip took the box under the step. Now the container is
 * the card itself, whose width every card of the list shares.
 *
 * A Playwright spec and not a vitest test for the reason
 * `record-header-title-width.spec.ts` gives: jsdom applies no container
 * queries. Where the container sits is pinned beside the component in
 * `packages/plugin-grid/src/__tests__/relatedTabPhoneCardFace-40193.test.tsx`.
 *
 * REAL, read out of the sources at run time: the card's class and its
 * container class, the figures block, the status chip drawn beside it and the
 * actions slot (`ObjectGrid.tsx`), the figures, subtitle, line and part
 * classes with their spread halves (`objectGridPhoneCardFace.tsx`), and real
 * Tailwind compiled from the installed `tailwindcss` for exactly those
 * candidates; the step is read out of the compiled CSS. FIXTURE: the element
 * tree, transcribed from the card renderer; the chip is a plain text span,
 * so its width is the text's; the actions menu is a 44px box.
 *
 * Not vacuous: the first test lays out the tree as it stood before this card
 * (the container on the figures' box, at the `@lg` step) and requires it to
 * split the same two chips between the two layouts at some card width.
 */

const REPO_ROOT = uiRoot();
const FILES = {
  grid: 'packages/plugin-grid/src/ObjectGrid.tsx',
  face: 'packages/plugin-grid/src/objectGridPhoneCardFace.tsx',
} as const;
const SRC = Object.fromEntries(
  Object.entries(FILES).map(([key, rel]) => [key, readFileSync(path.join(REPO_ROOT, rel), 'utf8')]),
) as Record<keyof typeof FILES, string>;

/** One capture out of a source; a capture missing a token throws, so a drifted match cannot pass. */
function grab(file: keyof typeof FILES, re: RegExp, mustContain: string[] = [], group = 1): string {
  const m = SRC[file].match(re);
  if (!m) throw new Error(`${FILES[file]}: nothing matched ${re}`);
  const cls = m[group] ?? '';
  for (const token of mustContain) {
    if (!cls.split(/\s+/).includes(token)) {
      throw new Error(
        `${FILES[file]}: ${re} matched "${cls}", which does not carry "${token}" — the extraction ` +
          'walked onto the wrong string, so this measurement would be meaningless.',
      );
    }
  }
  return cls;
}

// The card and its figures block, each with the container class a card that
// follows highlightFields adds, wherever the source puts it (captured, never
// required, so moving it reaches the measurement below).
const CARD_ROOT = /'(flex min-w-0 items-center gap-3 rounded-lg border bg-card [^']*)',(?:\s*followsHighlights && '([^']+)',)?/;
const BODY = /<div className=\{?(?:cn\()?['"](min-w-0 flex-1)['"](?:,\s*followsHighlights && '([^']+)'\))?\}?>\s*\{titleKey !== undefined/;
const LINE = /'(-ms-3 flex flex-wrap [^']*)',\s*spread && '([^']+)'/;
const SUBTITLE = /'(mt-0\.5 min-w-0 overflow-hidden [^']*)', spread && '([^']+)'/;
const SLOT = /'(flex min-w-0 max-w-full items-center)',\s*part\.numeric && 'shrink-0',\s*spread && '([^']+)'/;
const SEPARATOR = /cn\('(w-3 shrink-0 whitespace-pre text-center)', spread && '([^']+)'\)/;

const CLS = {
  card: grab('grid', CARD_ROOT, ['rounded-lg', 'px-3']),
  cardContainer: grab('grid', CARD_ROOT, [], 2),
  body: grab('grid', BODY, ['flex-1']),
  bodyContainer: grab('grid', BODY, [], 2),
  chipBeside: grab('grid', /statusChip\('([^']*)'\)\}\s*\{\/\*/, ['shrink-0']),
  actions: grab('grid', /data-testid="grid-card-actions" className="([^"]+)"/, ['shrink-0']),
  figures: grab('face', /data-testid="grid-card-figures" className="([^"]+)"/),
  subtitle: grab('face', SUBTITLE, ['min-w-0']),
  subtitleSpread: grab('face', SUBTITLE, [], 2),
  line: grab('face', LINE, ['flex', 'flex-wrap']),
  lineSpread: grab('face', LINE, [], 2),
  slot: grab('face', SLOT, ['flex']),
  slotSpread: grab('face', SLOT, [], 2),
  separator: grab('face', SEPARATOR, ['w-3']),
  separatorSpread: grab('face', SEPARATOR, [], 2),
  columnLabel: grab('face', /data-testid="grid-card-subtitle-column-label"\s*className="([^"]+)"/, ['hidden']),
};

/** The container variant every spread class is written with (`@xl`). */
const STEP_VARIANT = (() => {
  const m = CLS.lineSpread.match(/(@[a-z0-9]+):grid\b/);
  if (!m) throw new Error(`${FILES.face}: the spread line "${CLS.lineSpread}" draws no grid under a container variant.`);
  return m[1];
})();

type Shape = {
  /** Classes on the card root, on its figures block, and the variant of every spread class. */
  card: string;
  body: string;
  rewrite: (cls: string) => string;
};
if (!`${CLS.cardContainer} ${CLS.bodyContainer}`.split(/\s+/).includes('@container')) {
  throw new Error(`${FILES.grid}: neither the card nor its figures block declares \`@container\` — no card would spread.`);
}
const NOW: Shape = { card: `${CLS.card} ${CLS.cardContainer}`, body: `${CLS.body} ${CLS.bodyContainer}`, rewrite: (cls) => cls };
/** As before this card: the container on the figures' block, at the `@lg` step. */
const BEFORE: Shape = {
  card: CLS.card,
  body: `${CLS.body} @container`,
  rewrite: (cls) => cls.split(`${STEP_VARIANT}:`).join('@lg:'),
};

const PARTS = [
  ['Email', 'nora@northwind.example'],
  ['Company', 'Northwind'],
  ['Job title', 'Head of Operations'],
] as const;

/** One card of the list, as `ObjectGrid`'s card renderer draws it with no amount column. */
const card = (shape: Shape, id: string, chip: string, withActions: boolean) => {
  const r = shape.rewrite;
  const parts = PARTS.map(([label, value], i) =>
    `<span class="${r(`${CLS.slot} ${CLS.slotSpread}`)}">` +
    `<span class="${r(`${CLS.separator} ${CLS.separatorSpread}`)}">${i > 0 ? ' · ' : ''}</span>` +
    `<span class="${r(CLS.columnLabel)}">${label}</span>` +
    `<span class="min-w-0 truncate">${value}</span>` +
    '</span>',
  ).join('');
  return (
    `<div id="${id}" class="${shape.card}">` +
    `<div class="${shape.body}">` +
    '<div class="truncate text-sm font-semibold">Nora West</div>' +
    `<div class="${r(CLS.figures)}">` +
    `<div class="${r(`${CLS.subtitle} ${CLS.subtitleSpread}`)}">` +
    `<div data-line class="${r(`${CLS.line} ${CLS.lineSpread}`)}">${parts}</div>` +
    '</div>' +
    '</div>' +
    '</div>' +
    `<div data-chip class="${CLS.chipBeside}"><span class="rounded-full border px-2">${chip}</span></div>` +
    (withActions ? `<div class="${CLS.actions}"><div style="width:44px;height:44px"></div></div>` : '') +
    '</div>'
  );
};

/** The list's rows: two chip widths, and a row whose actions the viewer may not run. */
const ROWS = [
  { id: 'new', chip: 'New', actions: true },
  { id: 'qualified', chip: 'Qualified', actions: true },
  { id: 'qualified-no-actions', chip: 'Qualified', actions: false },
] as const;

let css = '';
/** The step, in px of the container's content box, read out of the compiled CSS. */
let stepPx = 0;
test.beforeAll(async () => {
  const twEntry = fileURLToPath(import.meta.resolve('tailwindcss/index.css'));
  const compiler = await compile('@import "tailwindcss";', {
    base: path.dirname(twEntry),
    loadStylesheet: async (id: string, base: string) => {
      const file = id === 'tailwindcss' ? twEntry : path.resolve(base, id);
      return { path: file, base: path.dirname(file), content: readFileSync(file, 'utf8') };
    },
  });
  const all = [...Object.values(CLS), 'truncate', 'text-sm', 'font-semibold', 'min-w-0', 'rounded-full', 'border', 'px-2', '@container'];
  const candidates = [...all, ...all.map(BEFORE.rewrite)].join(' ').split(/\s+/).filter(Boolean);
  css = compiler.build(candidates);
  // The variant's size out of Tailwind's own theme, e.g. `--container-xl: 36rem`.
  const twTheme = readFileSync(path.join(path.dirname(twEntry), 'theme.css'), 'utf8');
  const name = STEP_VARIANT.slice(1);
  const m = twTheme.match(new RegExp(`--container-${name}:\\s*([\\d.]+)rem;`));
  if (!m) throw new Error(`Tailwind's theme declares no --container-${name} — the step is unknown.`);
  stepPx = Number(m[1]) * 16;
  if (!css.includes(`(width >= ${m[1]}rem)`)) {
    throw new Error(`Tailwind compiled no ${STEP_VARIANT} container query — the cards would never spread.`);
  }
});

/** Each row's layout in a list of the given width: `grid` = spread into columns, `flex` = the one-line summary. */
async function layouts(page: Page, shape: Shape, listWidth: number): Promise<Record<string, string>> {
  await page.setContent(
    `<style>html,body{margin:0}body{font:14px sans-serif}${css}</style>` +
      `<div style="width:${listWidth}px">${ROWS.map((row) => card(shape, row.id, row.chip, row.actions)).join('')}</div>`,
    { waitUntil: 'load' },
  );
  await page.evaluate(() => document.fonts?.ready);
  return page.evaluate((ids) => {
    const out: Record<string, string> = {};
    for (const id of ids) {
      const line = document.getElementById(id)!.querySelector('[data-line]')!;
      out[id] = getComputedStyle(line).display;
    }
    return out;
  }, ROWS.map((row) => row.id));
}

const distinct = (r: Record<string, string>) => [...new Set(Object.values(r))];

/** The card's content box, the container's width: the card less its border and `px-3`. */
const CARD_INSET = 2 + 2 * 12;

test.describe('one list draws one card layout, whatever each row\'s chip reads (objectstack#41267)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('the defect this pins: measured on the figures\' box, the "New" and "Qualified" cards split between the two layouts', async ({ page }) => {
    const split: number[] = [];
    for (let width = 520; width <= 760; width += 4) {
      if (distinct(await layouts(page, BEFORE, width)).length > 1) split.push(width);
    }
    expect(split.length, 'no list width split the old cards — this fixture would pin nothing').toBeGreaterThan(0);
  });

  test('every list width draws every card in one layout, and the layout changes exactly at the card\'s step', async ({ page }) => {
    for (let width = 320; width <= 900; width += 4) {
      const r = await layouts(page, NOW, width);
      expect(distinct(r), `a ${width}px list mixes the card layouts: ${JSON.stringify(r)}`).toHaveLength(1);
      const spread = width - CARD_INSET >= stepPx;
      expect(r.new, `a ${width}px list`).toBe(spread ? 'grid' : 'flex');
    }
  });

  test('around the step: two chip widths draw one layout just below it and just above it', async ({ page }) => {
    const below = await layouts(page, NOW, stepPx + CARD_INSET - 2);
    const above = await layouts(page, NOW, stepPx + CARD_INSET + 2);
    expect(below).toEqual({ new: 'flex', qualified: 'flex', 'qualified-no-actions': 'flex' });
    expect(above).toEqual({ new: 'grid', qualified: 'grid', 'qualified-no-actions': 'grid' });
  });

  test('a phone keeps the one-line summary; the full-window chat\'s 638px table spreads every card', async ({ page }) => {
    // A 390px phone: the card list's `p-2` leaves 374px.
    expect(distinct(await layouts(page, NOW, 374))).toEqual(['flex']);
    // The full-window chat's answer box (638px) less the card list's `p-2`.
    expect(distinct(await layouts(page, NOW, 622))).toEqual(['grid']);
  });
});
