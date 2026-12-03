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
 * string on the page uses the retired term.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import zhHans from '@object-ui/i18n/locales/zh-Hans';

/** The term the navigation retired for this entry; it stays a search keyword. */
const RETIRED_TERM = '持有人';

/** The navigation entry's zh-CN label, read from the platform pack's source. */
function menuTerm(): string {
  const pack = readFileSync(
    new URL('../../../../../../packages/platform-objects/src/apps/translations/zh-CN.ts', import.meta.url),
    'utf8',
  );
  const match = /nav_position_holders:\s*\{\s*label:\s*'([^']+)'/.exec(pack);
  if (!match) throw new Error('nav_position_holders has no zh-CN label in the platform pack');
  return match[1];
}

/** The zh copy object of `PositionHoldersSection`'s `useCopy()`, as source text. */
function sectionZhCopy(): string {
  const source = readFileSync(new URL('../metadata-admin/PositionHoldersSection.tsx', import.meta.url), 'utf8');
  const start = source.indexOf('zh\n        ? {');
  const end = source.indexOf('        : {', start);
  if (start < 0 || end < 0) throw new Error('PositionHoldersSection has no zh copy block where this test reads it');
  return source.slice(start, end);
}

describe('the position people page uses the navigation term (objectstack#39408)', () => {
  const term = menuTerm();

  it('reads a navigation label that is not the retired term', () => {
    expect(term).not.toContain(RETIRED_TERM);
  });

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
