// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#11553 — the items that belong to no package, as Studio reads
 * them: the predicates that decide which served items and draft headers
 * belong to no package, and the address such an item opens on.
 *
 * The package-less scope's own segment and where its addresses land are
 * pinned in `studioOrgScopeRetired.test.ts` (objectstack#38150).
 */

import { describe, expect, it } from 'vitest';
import { isPackageLessDraft, isPackageLessItem, packageLessItemPath } from './studioScope';

describe('packageLessItemPath: where an item of no package opens', () => {
  it('is the item page on the cross-package leg, whatever the type', () => {
    expect(packageLessItemPath({ type: 'flow', name: 'qa_urgent_alert_clone' })).toBe(
      '/studio/~all/metadata/flow/qa_urgent_alert_clone',
    );
    expect(packageLessItemPath({ type: 'object', name: 'loose_thing' })).toBe('/studio/~all/metadata/object/loose_thing');
  });

  it('names no package and carries no query: the leg binds none', () => {
    const url = new URL(packageLessItemPath({ type: 'flow', name: 'nightly_digest' }), 'http://x');
    expect([...url.searchParams.keys()]).toEqual([]);
    expect(decodeURIComponent(url.pathname.split('/').pop()!)).toBe('nightly_digest');
  });
});

describe('package-less predicates', () => {
  /** A served list row, typed as the loaders hold one. */
  const row = (r: Record<string, unknown>): Record<string, unknown> => r;

  it('a served item with no owning package is package-less; a packaged one is not', () => {
    expect(isPackageLessItem(row({ name: 'clone' }))).toBe(true);
    expect(isPackageLessItem(row({ name: 'clone', _packageId: '' }))).toBe(true);
    expect(isPackageLessItem(row({ name: 'base', _packageId: 'com.example.showcase' }))).toBe(false);
  });

  it('the DB-authored pseudo-package names no package Studio can open', () => {
    expect(isPackageLessItem(row({ name: 'x', _packageId: 'sys_metadata' }))).toBe(true);
  });

  it('a draft header bound to no package is package-less', () => {
    expect(isPackageLessDraft({ packageId: null })).toBe(true);
    expect(isPackageLessDraft({})).toBe(true);
    expect(isPackageLessDraft({ packageId: 'com.acme.app' })).toBe(false);
  });
});
