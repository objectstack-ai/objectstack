import { test, expect, type Page } from '@playwright/test';
import { compile } from 'tailwindcss';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { uiRoot } from '../scripts/ui-root.mjs';

/**
 * GEOMETRY pin for a chart drawn in an AI chat answer (objectstack#39749).
 *
 * Measured on the card, in the docked chat: 「用图表展示各阶段商机金额」 drew a
 * bar chart whose box was 520px wide inside a 387px content column, with no
 * horizontal scroll, so the last two bars sat outside the bubble (which clips)
 * while the text under the chart quoted their amounts. The box's width was
 * `min(520px, 80vw)`: definite on purpose (the bubble is `w-fit` and the
 * chart's ResponsiveContainer is `width:100%`, a cycle), but taken from the
 * viewport. Now a bubble that carries a chart takes its column's full width
 * and the box fills it, up to 520px. This spec measures, in Chromium, the box
 * and its last bar inside the bubble and the column at the dock's narrowest
 * width (`DOCK_MIN_WIDTH`), its default width, the card's measured 419px and
 * its widest width at 1280px and 1920px viewports (the viewport less
 * `DOCK_CONTENT_MIN_WIDTH`, as `clampDockWidth` caps it), on a phone and on
 * the full-page chat; the full page keeps the 520px it had.
 *
 * A Playwright spec and not a vitest test for the reason
 * `record-header-title-width.spec.ts` gives: jsdom has no layout engine, so a
 * width read there is 0 and an assertion on it is vacuous. The class half is
 * pinned beside the component in
 * `packages/plugin-chatbot/src/__tests__/ChatbotEnhanced.chartOrder-13492.test.tsx`.
 *
 * REAL, read out of the sources at run time: the dock's width bounds
 * (`DOCK_MIN_WIDTH`, `DOCK_DEFAULT_WIDTH`, `DOCK_CONTENT_MIN_WIDTH` in
 * `chatDockState.ts`), the chat root's size-container
 * class, the plain surface's gutter and assistant width and its centred column
 * (`ChatbotEnhanced.tsx`), the conversation and its content
 * (`elements/conversation.tsx`), the message and its bubble
 * (`elements/message.tsx`), the chart box, the charts' column and the class a
 * chart-carrying bubble takes (`chat/answerLayout.tsx`), merged the way `cn`
 * merges them, plus real Tailwind compiled from the installed `tailwindcss`
 * for exactly those candidates. FIXTURE: the element tree, transcribed from
 * `ChatbotEnhanced`'s message renderer, and a seven-bar plot that is
 * `width:100%` like recharts' ResponsiveContainer.
 *
 * Not vacuous: the first leg measures the pre-fix box in the same tree and
 * requires it to fail the same checks.
 */

const REPO_ROOT = uiRoot();
const CHATBOT = 'packages/plugin-chatbot/src';
const FILES = {
  chatbot: `${CHATBOT}/ChatbotEnhanced.tsx`,
  layout: `${CHATBOT}/chat/answerLayout.tsx`,
  message: `${CHATBOT}/elements/message.tsx`,
  conversation: `${CHATBOT}/elements/conversation.tsx`,
} as const;
const DOCK_STATE = 'packages/app-shell/src/layout/chatDockState.ts';
const dockSrc = readFileSync(path.join(REPO_ROOT, DOCK_STATE), 'utf8');
/** One numeric constant out of `chatDockState.ts`; a missing one throws. */
function dockConstant(name: string): number {
  const m = dockSrc.match(new RegExp(`export const ${name} = (\\d+);`));
  if (!m) throw new Error(`${DOCK_STATE}: no numeric \`${name}\` — the dock widths this spec measures are unknown.`);
  return Number(m[1]);
}
const DOCK = {
  min: dockConstant('DOCK_MIN_WIDTH'),
  default: dockConstant('DOCK_DEFAULT_WIDTH'),
  contentMin: dockConstant('DOCK_CONTENT_MIN_WIDTH'),
};
/** The widest rail `clampDockWidth` allows at a viewport: the main content keeps its minimum. */
const widestDock = (viewport: number) => Math.max(DOCK.min, viewport - DOCK.contentMin);

const SRC = Object.fromEntries(
  Object.entries(FILES).map(([key, rel]) => [key, readFileSync(path.join(REPO_ROOT, rel), 'utf8')]),
) as Record<keyof typeof FILES, string>;

/**
 * One capture out of a source; a capture missing a token throws, so a drifted
 * match cannot pass. The tokens are structural ones the capture always holds,
 * never a class this fix added, so an ablation of the fix reaches the
 * measurement instead of stopping here.
 */
function grab(file: keyof typeof FILES, re: RegExp, mustContain: string[] = []): string {
  const m = SRC[file].match(re);
  if (!m) throw new Error(`${FILES[file]}: nothing matched ${re}`);
  const cls = m[1];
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

// `cn` is `twMerge(clsx(...))`; resolve the components package's own copy.
const requireFromComponents = createRequire(path.join(REPO_ROOT, 'packages/components/package.json'));
const { twMerge } = requireFromComponents('tailwind-merge') as { twMerge: (...c: string[]) => string };
const cn = (...parts: Array<string | false | undefined>) => twMerge(parts.filter(Boolean).join(' '));

const CLS = {
  root: grab('chatbot', /\? '(@container flex[^']*)'/, ['@container']),
  gutter: grab('chatbot', /const PLAIN_SURFACE_GUTTER = '([^']+)'/, ['px-4']),
  assistantWidth: grab('chatbot', /const PLAIN_SURFACE_ASSISTANT_WIDTH = '([^']+)'/, ['max-w-full']),
  column: grab('chatbot', /cn\('(mx-auto w-full max-w-2xl py-8)', PLAIN_SURFACE_GUTTER\)/, ['max-w-2xl']),
  row: grab('chatbot', /'(flex w-full gap-2\.5)',\s*showAvatars/, ['flex']),
  body: grab('chatbot', /'(flex min-w-0 flex-col gap-2)',\s*showAvatars && !isUser/, ['min-w-0']),
  conversation: grab('conversation', /cn\("(relative flex flex-1 flex-col[^"]*)", className\)/, ['flex-col']),
  conversationContent: grab('conversation', /cn\("(flex flex-col gap-8 p-4)", className\)/, ['p-4']),
  message: grab('message', /"(group flex w-full [^"]+)"/, ['flex-col']),
  bubble: grab('message', /"(is-user:dark flex w-fit [^"]+)"/, ['w-fit', 'overflow-hidden']),
  charts: grab('layout', /className="([^"]+)" data-testid="chat-charts"/, ['flex-col']),
  box: grab('layout', /export const CHAT_CHART_BOX_CLASS = '([^']+)'/, ['border']),
  bubbleWithChart: grab('layout', /export const MESSAGE_CONTENT_WITH_CHART_CLASS = '([^']+)'/),
};

type Shape = { bubble: string; box: string; boxStyle: string };
const NOW: Shape = { bubble: cn(CLS.bubble, CLS.bubbleWithChart), box: CLS.box, boxStyle: '' };
/** The box as it stood before this card: sized to the viewport, the bubble left `w-fit`. */
const BEFORE: Shape = {
  bubble: CLS.bubble,
  box: 'rounded-lg border bg-background p-3',
  boxStyle: 'width:min(520px, 80vw)',
};

const STAGES = ['Prospecting', 'Qualification', 'Proposal', 'Negotiation', 'Review', 'Closed won', 'Closed lost'];

/** The plain surface's tree for one assistant answer: a line of text, then the chart. */
const fixture = (shape: Shape, width: number) =>
  `<div id="root" class="${CLS.root}" style="width:${width}px">` +
  `<div class="${CLS.conversation}">` +
  `<div id="column" class="${cn(CLS.conversationContent, 'space-y-4', cn(CLS.column, CLS.gutter))}">` +
  `<div id="message" class="${cn(CLS.message, 'is-assistant', CLS.assistantWidth)}">` +
  `<div class="${cn(CLS.row, 'flex-col')}">` +
  `<div class="${CLS.body}">` +
  `<div id="bubble" class="${shape.bubble}">` +
  '<p>Here is the amount in each stage.</p>' +
  `<div class="${CLS.charts}">` +
  `<div id="box" class="${shape.box}" style="${shape.boxStyle}" data-answer-chart="">` +
  '<div style="margin-bottom:8px">Pipeline by stage</div>' +
  // recharts' ResponsiveContainer: `width:100%` of the box, bars sharing it.
  '<div id="plot" style="width:100%;height:280px;display:flex;align-items:flex-end;gap:4px">' +
  STAGES.map((s, i) => `<div id="bar-${i}" title="${s}" style="flex:1;height:${40 + i * 30}px;background:#888"></div>`).join('') +
  '</div>' +
  '</div>' +
  '</div>' +
  '<p>Closed won holds 1.2M and closed lost 0.4M.</p>' +
  '</div>' +
  '</div>' +
  '</div>' +
  '</div>' +
  '</div>' +
  '</div>' +
  '</div>';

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
  const candidates = [...Object.values(CLS), 'space-y-4', 'is-assistant', 'flex-col', BEFORE.box]
    .join(' ')
    .split(/\s+/)
    .filter(Boolean);
  css = compiler.build(candidates);
  if (!css.includes(':has(')) {
    throw new Error('Tailwind produced no `:has()` rule — the chart-carrying bubble would never widen.');
  }
});

type Box = { left: number; right: number; width: number };
type Reading = { column: Box; message: Box; bubble: Box; box: Box; plot: Box; lastBar: Box; firstBar: Box };

async function readChart(page: Page, opts: { viewport: number; width: number; shape?: Shape }): Promise<Reading> {
  await page.setViewportSize({ width: opts.viewport, height: 900 });
  await page.setContent(
    `<style>html,body{margin:0}body{font:14px sans-serif}${css}</style>${fixture(opts.shape ?? NOW, opts.width)}`,
    { waitUntil: 'load' },
  );
  await page.evaluate(() => document.fonts?.ready);
  return page.evaluate(() => {
    const round = (n: number) => Math.round(n * 100) / 100;
    const box = (id: string) => {
      const r = document.getElementById(id)!.getBoundingClientRect();
      return { left: round(r.left), right: round(r.right), width: round(r.width) };
    };
    // The column's CONTENT box: its padding is the gutter nothing may draw in.
    const col = document.getElementById('column')!;
    const cs = getComputedStyle(col);
    const r = col.getBoundingClientRect();
    const left = r.left + parseFloat(cs.paddingLeft);
    const right = r.right - parseFloat(cs.paddingRight);
    return {
      column: { left: round(left), right: round(right), width: round(right - left) },
      message: box('message'),
      bubble: box('bubble'),
      box: box('box'),
      plot: box('plot'),
      firstBar: box('bar-0'),
      lastBar: box('bar-6'),
    };
  });
}

/** Every check a chart in the chat column owes, with the column's width for the message. */
function expectInsideColumn(r: Reading) {
  expect(r.box.width, 'the chart box has no width — recharts would draw nothing').toBeGreaterThan(0);
  expect(r.box.left, 'the chart box starts left of the column').toBeGreaterThanOrEqual(r.column.left - 0.5);
  expect(r.box.right, 'the chart box runs past the bubble, which clips it').toBeLessThanOrEqual(r.bubble.right + 0.5);
  expect(r.bubble.right, 'the bubble runs past its message').toBeLessThanOrEqual(r.message.right + 0.5);
  expect(r.message.right, 'the message runs past the column').toBeLessThanOrEqual(r.column.right + 0.5);
  // All seven categories are drawn inside what the reader can see.
  expect(r.firstBar.left).toBeGreaterThanOrEqual(r.bubble.left - 0.5);
  expect(r.lastBar.right, 'the last category is clipped').toBeLessThanOrEqual(r.bubble.right + 0.5);
  // The box takes the message's whole width, up to the 520px it always had:
  // a DEFINITE width, never the shrink-to-fit bubble's, which a
  // ResponsiveContainer inside it would measure in a cycle.
  expect(r.box.width, 'the chart box does not fill its message').toBeCloseTo(Math.min(520, r.message.width), 0);
}

test.describe('a chart in an AI chat answer stays inside the chat column (objectstack#39749)', () => {
  test('the defect this pins: in a 419px dock at a 1280px viewport the viewport-sized box runs past the bubble', async ({ page }) => {
    // 419px dock − 2 × 16px gutter = the 387px column the card measured.
    const r = await readChart(page, { viewport: 1280, width: 419, shape: BEFORE });
    expect(r.column.width).toBeCloseTo(387, 0);
    expect(r.box.width).toBeCloseTo(520, 0);
    expect(r.box.right).toBeGreaterThan(r.bubble.right + 0.5);
    expect(r.lastBar.right, 'the last bar was not clipped under the old width').toBeGreaterThan(r.bubble.right + 0.5);
  });

  // The rail is `border-l` and border-box (`ChatDock.tsx`), so the chat inside
  // a rail of width W is W - 1 px wide. The card's 419px is the chat's own width.
  for (const [label, viewport, chat] of [
    [`the narrowest dock (${DOCK.min}px rail)`, 1280, DOCK.min - 1],
    [`the default dock (${DOCK.default}px rail)`, 1280, DOCK.default - 1],
    ["the card's dock (419px chat)", 1280, 419],
    [`the widest dock (${widestDock(1280)}px rail)`, 1280, widestDock(1280) - 1],
    [`the widest dock (${widestDock(1920)}px rail)`, 1920, widestDock(1920) - 1],
  ] as const) {
    test(`${label} at a ${viewport}px viewport keeps the chart and all seven bars inside the column`, async ({ page }) => {
      expectInsideColumn(await readChart(page, { viewport, width: chat }));
    });
  }

  test('a phone: the chat at 375px wide keeps the chart inside the column', async ({ page }) => {
    expectInsideColumn(await readChart(page, { viewport: 375, width: 375 }));
  });

  test('the full-page chat at 1280px keeps the 520px chart it had', async ({ page }) => {
    const now = await readChart(page, { viewport: 1280, width: 1184 });
    expectInsideColumn(now);
    expect(now.box.width).toBeCloseTo(520, 0);
    const before = await readChart(page, { viewport: 1280, width: 1184, shape: BEFORE });
    expect(now.box.width).toBeCloseTo(before.box.width, 0);
  });
});
