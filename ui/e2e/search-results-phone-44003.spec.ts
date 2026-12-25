import { test, expect } from '@playwright/test';
import { compile } from 'tailwindcss';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { uiRoot } from '../scripts/ui-root.mjs';

/**
 * GEOMETRY pin: on a phone every result of the search page stays inside the
 * screen, with its type badge (objectstack#44003).
 *
 * The results of a group stand in a grid. Its implicit column grew to the
 * longest text of the group, because a truncated line still counts at its full
 * length there: at 390 px one long menu name made every card of its group
 * 757 px wide, and the badge at the end of each card was off the screen.
 *
 * A Playwright spec and not a vitest test: jsdom has no layout engine. That the
 * page draws both kinds of result in such a grid is pinned on the real page in
 * `packages/app-shell/src/views/__tests__/SearchResultsPage.phoneWidth-44003.test.tsx`.
 *
 * REAL, read out of the sources at run time: the classes of the page, its two
 * grids, the card, the text and the badge, and Tailwind compiled from the
 * installed `tailwindcss` for exactly those candidates.
 * FIXTURE: the element tree, transcribed from the page.
 *
 * Not vacuous: the last test lays out the grids without their column limit and
 * requires the badge to leave the screen.
 */

const REPO_ROOT = uiRoot();
const PAGE = 'packages/app-shell/src/views/SearchResultsPage.tsx';
const CARD = 'packages/components/src/ui/card.tsx';
const BADGE = 'packages/components/src/ui/badge.tsx';

/** One capture out of a source; a capture missing a token throws, so a drifted match cannot pass. */
function grab(file: string, re: RegExp, mustContain: string[]): string {
  const m = readFileSync(path.join(REPO_ROOT, file), 'utf8').match(re);
  if (!m) throw new Error(`${file}: nothing matched ${re}`);
  for (const token of mustContain) {
    if (!m[1].split(/\s+/).includes(token)) {
      throw new Error(`${file}: ${re} matched "${m[1]}", which does not carry "${token}".`);
    }
  }
  return m[1];
}

const CLS = {
  page: grab(PAGE, /return \(\s*<div className="([^"]+)">\s*\{\/\* Header \*\/\}/, ['flex', 'p-4']),
  recordGrid: grab(PAGE, /<div className="([^"]+)">\s*\{group\.hits\.map/, ['grid']),
  entryGrid: grab(PAGE, /<div className="([^"]+)">\s*\{items\.map/, ['grid']),
  link: grab(PAGE, /<NavTargetLink [^>]*className="([^"]+)"/, ['rounded-lg']),
  card: grab(CARD, /const Card = [\s\S]*?cn\(\s*"([^"]+)"/, ['border']),
  content: grab(PAGE, /<CardContent className="([^"]+)">/, ['flex', 'p-3']),
  icon: grab(PAGE, /<div className=\{`(flex h-8 w-8 [^$]+)\$/, ['h-8', 'w-8']),
  text: grab(PAGE, /<div className="([^"]+)">\s*<p className="[^"]+">\{item\.label\}/, ['flex-1', 'min-w-0']),
  name: grab(PAGE, /<p className="([^"]+)">\{item\.label\}/, ['truncate']),
  description: grab(PAGE, /<p className="([^"]+)">\{item\.description\}/, ['truncate']),
  badgeBase: grab(BADGE, /"(inline-flex [^"]+)"/, ['whitespace-nowrap', 'border']),
  badge: grab(PAGE, /<Badge variant="outline" className="([^"]+)">/, ['shrink-0']),
};

type Entry = { name: string; description?: string; badge?: string };
const LONG = 'Supplier contracts and renewals for every region the company works in, reviewed each quarter';
const CASES: Record<string, { dir: 'ltr' | 'rtl'; entries: Entry[] }> = {
  'a long name': { dir: 'ltr', entries: [{ name: LONG, badge: 'object' }, { name: 'Accounts', badge: 'object' }] },
  'a long description': { dir: 'ltr', entries: [{ name: 'Contracts', description: LONG, badge: 'object' }, { name: 'Accounts', badge: 'object' }] },
  'one long word': {
    dir: 'ltr',
    entries: [{ name: 'Lieferantenvertragsverlaengerungsuebersichtsauswertungstabelle_2026_quartal_vier', badge: 'Objekt' }, { name: 'Konten', badge: 'Objekt' }],
  },
  Arabic: {
    dir: 'rtl',
    entries: [{ name: 'لوحة متابعة العقود والتجديدات لجميع المناطق التي تعمل فيها الشركة ومراجعتها كل ثلاثة أشهر', badge: 'كائن' }, { name: 'حسابات', badge: 'كائن' }],
  },
};

const card = ({ name, description, badge }: Entry) =>
  `<a href="#" class="${CLS.link}"><div data-part="card" class="${CLS.card}"><div class="${CLS.content}"><div class="${CLS.icon}"></div>` +
  `<div class="${CLS.text}"><p data-part="name" class="${CLS.name}">${name}</p>${description ? `<p data-part="description" class="${CLS.description}">${description}</p>` : ''}</div>` +
  `${badge ? `<div data-part="badge" class="${CLS.badgeBase} ${CLS.badge}">${badge}</div>` : ''}</div></div></a>`;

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
  css = compiler.build(Object.values(CLS).join(' ').split(/\s+/).filter(Boolean));
});

const WIDTH = 390;
const outside = async (page: import('@playwright/test').Page, grid: string, dir: 'ltr' | 'rtl', entries: Entry[]) => {
  await page.setViewportSize({ width: WIDTH, height: 844 });
  await page.setContent(
    `<html dir="${dir}"><style>html,body{margin:0}${css}</style><div class="${CLS.page}"><div><div><div class="${grid}">${entries.map(card).join('')}</div></div></div></div></html>`,
    { waitUntil: 'load' },
  );
  return page.evaluate((width) =>
    Array.from(document.querySelectorAll('[data-part]')).flatMap((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.left >= 0 && r.right <= width ? [] : [`${el.getAttribute('data-part')} "${el.textContent!.slice(-12)}"`];
    }), WIDTH);
};

for (const [kind, { dir, entries }] of Object.entries(CASES)) {
  test(`at ${WIDTH}px a search result with ${kind} stays inside the screen with its badge`, async ({ page }) => {
    expect(await outside(page, CLS.entryGrid, dir, entries), 'menu entries').toEqual([]);
    // A record found is the same card without a badge.
    expect(await outside(page, CLS.recordGrid, dir, entries.map(({ badge: _, ...entry }) => entry)), 'records').toEqual([]);
  });
}

test('without the column limit the same cards leave the screen, so the measurement above can fail', async ({ page }) => {
  for (const grid of [CLS.entryGrid, CLS.recordGrid]) {
    const open = grid.split(/\s+/).filter((cls) => !cls.startsWith('grid-cols-')).join(' ');
    expect((await outside(page, open, 'ltr', CASES['a long name'].entries)).filter((part) => part.startsWith('badge'))).toHaveLength(2);
  }
});
