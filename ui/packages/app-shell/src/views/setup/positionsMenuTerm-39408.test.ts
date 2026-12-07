// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39408 — the Setup page a Chinese admin reaches from the
 * navigation entry for a position's people uses the entry's own term.
 *
 * The navigation names the entry by its label in the platform's zh-CN pack
 * (`nav_position_holders`), and keeps the older term only as a search keyword.
 * The page it opens is drawn from two places: the page frame's
 * `setupAssignments.positions*` strings in the console's zh-Hans pack, and the
 * holder list (`PositionHoldersSection`), which carries its own zh copy. Both
 * used the older term after the navigation was renamed, so an admin clicking
 * one name landed on a page with another.
 *
 * The menu's label is the authority here: the page's title equals it, and no
 * string on the page uses the retired term. The label is written out below
 * rather than read from the platform pack, because a Console test that reads a
 * file under `packages/` must also be named in the Test UI path filter, and
 * this pin is not worth widening that filter for. A rename of the menu term
 * therefore changes {@link MENU_TERM} in the same edit.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import zhHans from '@object-ui/i18n/locales/zh-Hans';
import zhHant from '@object-ui/i18n/locales/zh-Hant';

/** The term the navigation retired for this entry; it stays a search keyword. */
const RETIRED_TERM = '持有人';

/** The navigation entry's zh-CN label (`nav_position_holders` in the platform's zh-CN pack). */
const MENU_TERM = '岗位成员';

/** The zh copy object of `PositionHoldersSection`'s `useCopy()`, as source text. */
function sectionZhCopy(): string {
  const source = readFileSync(new URL('../metadata-admin/PositionHoldersSection.tsx', import.meta.url), 'utf8');
  const start = source.indexOf('zh\n        ? {');
  const end = source.indexOf('        : {', start);
  if (start < 0 || end < 0) throw new Error('PositionHoldersSection has no zh copy block where this test reads it');
  return source.slice(start, end);
}

describe('the position people page uses the navigation term (objectstack#39408)', () => {
  const term = MENU_TERM;

  it("titles the page frame with the navigation's label", () => {
    expect(zhHans.setupAssignments.positionsTitle).toBe(term);
  });

  it('uses no retired term in the page frame strings', () => {
    const positions = Object.entries(zhHans.setupAssignments).filter(([key]) => key.startsWith('positions'));
    expect(positions.length).toBeGreaterThan(0);
    expect(positions.filter(([, text]) => String(text).includes(RETIRED_TERM))).toEqual([]);
  });

  it("titles the holder list with the navigation's label and uses no retired term in it", () => {
    const copy = sectionZhCopy();
    expect(copy).toContain(`title: '${term}',`);
    expect(copy).not.toContain(RETIRED_TERM);
  });
});

/**
 * The Setup assignment pages are titled with their navigation entries' labels
 * in both Chinese packs.
 *
 * The navigation labels live in the platform's zh-CN and zh-Hant app packs
 * (`nav_position_holders`, `nav_permission_set_assignment`); the page titles
 * are `setupAssignments.positionsTitle` / `setsTitle` in the console's packs.
 * The menu took 「权限集授权」 / 「權限集授權」 when Setup's navigation was
 * renamed while the page kept 「权限集分配」. The zh-Hant pack is generated
 * from zh-Hans (`gen:zh-hant`), so its titles are whatever the conversion
 * makes of the zh-Hans ones: both titles follow, the position title through
 * the converter's 岗位 → 職位 phrase rule (the zh-Hant word the platform's
 * hand-written bundles use; OpenCC alone renders 崗位, and the page would not
 * read as its menu). The labels are written out below for the
 * reason the header above gives; a rename of a menu label changes
 * {@link MENU_LABELS} in the same edit.
 */
const MENU_LABELS = {
  'zh-Hans': { positionsTitle: '岗位成员', setsTitle: '权限集授权' },
  'zh-Hant': { positionsTitle: '職位成員', setsTitle: '權限集授權' },
} as const;

describe('the Setup assignment pages are titled with their navigation labels', () => {
  const packs = { 'zh-Hans': zhHans, 'zh-Hant': zhHant } as const;

  it.each(Object.keys(MENU_LABELS) as Array<keyof typeof MENU_LABELS>)('%s: the page titles read as the menu', (pack) => {
    const expected: Record<string, string> = MENU_LABELS[pack];
    const titles = packs[pack].setupAssignments as Record<string, string>;
    const actual = Object.fromEntries(Object.keys(expected).map((key) => [key, titles[key]]));
    expect({ pack, ...actual }).toEqual({ pack, ...expected });
  });
});
