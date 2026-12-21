// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The superseded-fixture table of the artifact door, shared by the two suites
 * that replay the released step-18 fixtures through it
 * (`artifact-forward-conversion.test.ts`, the definition's own collections, and
 * `artifact-forward-conversion-package-body.test.ts`, each package body). One
 * table, so a change to a fixture cannot leave one suite's copy stale.
 *
 * `packages/spec`'s `conversions.test.ts` states the same rule for the whole
 * conversion table (`SUPERSEDED_FIXTURES`) and keeps its own copy, because a
 * shared source across the two packages would need a new published export of
 * `@objectstack/spec`. The two copies are held together by a rule instead of an
 * import: each row must equal {@link derivedRetiringIds} for its fixture, and
 * both suites assert that, so a fixture change that moves the derived list
 * turns both red at once and names the row.
 *
 * Test support only: neither `index.ts` nor `testing.ts` imports it, so it is
 * not in the published build.
 */

import { expect } from 'vitest';
import { ALL_CONVERSIONS } from '@objectstack/spec';

/**
 * [ADR-0159 D7, ADR-0049] Released step-18 fixtures whose surface a LATER
 * major's retired entry rewrites or deletes, where this door replays that entry in the same window: its
 * `retiredAfter` is at or above the artifact's floor, so the per-entry half
 * opens it beside the step. The fixture is a released major's and is never
 * edited. The rule is the one `packages/spec`'s `conversions.test.ts` states
 * for the whole table (`SUPERSEDED_FIXTURES`): the expected result is the
 * retiring entries applied, in the order listed, to the fixture's `after`,
 * and every notice beyond the fixture's own is one of theirs, at the site
 * they report. Each of these authors its form in `views[]`, which the
 * major-19 form move, replayed at this door, moves to `forms[]`; one also
 * carries the form's `subforms` list, which `form-view-subforms-removed`
 * (protocol 19) deletes from the moved form. The order is the registry's.
 */
export const SUPERSEDED_AT_THIS_DOOR: Readonly<Record<string, readonly string[]>> = {
  'form-view-option-default-removed': ['view-forms-to-form-items'],
  'view-item-owner-hidden-removed': ['view-forms-to-form-items'],
  'view-overlay-owner-hidden-removed': ['view-forms-to-form-items'],
  'form-layout-inline-grid-to-vertical': ['view-forms-to-form-items'],
  'view-list-tabs-removed': ['view-forms-to-form-items'],
  'form-view-subform-columns-canonicalized': ['view-forms-to-form-items', 'form-view-subforms-removed'],
  'form-field-public-picker-removed': ['view-forms-to-form-items'],
  'view-list-filterable-fields-removed': ['view-forms-to-form-items'],
  'form-view-presentation-types-removed': ['view-forms-to-form-items'],
  'form-view-buttons-reset-removed': ['view-forms-to-form-items'],
  'form-view-drawer-keys-removed': ['view-forms-to-form-items'],
  // [#41414] The relationship field's `inlineColumns` this fixture respells
  // moves to the parent's placing field group in 19.1 (at rest, with no parent
  // in the fixture, it is deleted with the notice naming the group key).
  // [#41415] Its `relatedListColumns` moves to the parent's layout in 19.1
  // (at rest, the parent `showcase_project` not beside it, it is deleted with
  // the notice naming the place entry). Registry order: 6.8 before 7.
  'field-column-lists-canonicalized': ['field-related-list-columns-to-parent', 'field-inline-grid-keys-to-placing-group'],
};

/**
 * The retiring entries a fixture's row must list, read off the registry: every
 * entry of a later major, in registry order, that changes what it is handed
 * when the ones before it in this list have been applied to the fixture's
 * `after`. `packages/spec`'s `conversions.test.ts` derives its rows the same
 * way, so the two tables cannot disagree on a fixture.
 */
export function derivedRetiringIds(entry: {
  id: string;
  toMajor: number;
  fixture: { after: Record<string, unknown> };
}): string[] {
  const ids: string[] = [];
  let stack: Record<string, unknown> = structuredClone(entry.fixture.after);
  for (const later of ALL_CONVERSIONS) {
    if (later.toMajor <= entry.toMajor) continue;
    let fired = false;
    // This door is a data-at-rest seam, so each entry is asked in that context.
    const next = later.apply(structuredClone(stack), () => { fired = true; }, { atRest: true });
    if (!fired) continue;
    ids.push(later.id);
    stack = next;
  }
  return ids;
}

/**
 * A fixture's `after` as this door leaves it: its retiring entries applied in
 * the order listed, and the site each one reports (`ID at PATH`, the path
 * relative to the fixture). Every listed entry must be a registered,
 * load-retired entry of a later major that changes what it is handed; one that
 * stopped firing means its row above is stale and must go. An entry with no
 * row comes back as given, with no site.
 */
export function afterRetiringEntries(
  entry: { id: string; toMajor: number },
  after: Record<string, unknown>,
): { stack: Record<string, unknown>; sites: string[] } {
  const sites: string[] = [];
  let stack = after;
  for (const id of SUPERSEDED_AT_THIS_DOOR[entry.id] ?? []) {
    const retiring = ALL_CONVERSIONS.find((c) => c.id === id);
    expect(retiring, `${id} must be registered`).toBeDefined();
    expect(retiring!.retiredFromLoadPath, `${id} must be retired from the load path, or this door never opens it`).toBe(true);
    expect(retiring!.toMajor, `${id}: a superseding entry comes from a LATER major`).toBeGreaterThan(entry.toMajor);
    const reported = sites.length;
    stack = retiring!.apply(stack, (detail) => { sites.push(`${id} at ${detail.path}`); }, { atRest: true });
    expect(sites.length, `${id} must change what it is handed of this fixture's \`after\``).toBeGreaterThan(reported);
  }
  return { stack, sites };
}
