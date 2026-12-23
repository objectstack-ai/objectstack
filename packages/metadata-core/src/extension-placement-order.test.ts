// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44203, epic #35896] The PURE ordering of extension placements as a function
 * of a slot list and a set of placement jobs — no registry, no engine. This
 * pins the rule that `@objectstack/lint` imports to answer which of two groups
 * or lists with the same anchor a page takes; `@objectstack/objectql`'s
 * `applyExtensionPlacements` is the one caller that builds the jobs, and its
 * behaviour is pinned unchanged in
 * `packages/objectql/src/registry-extension-placement.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import {
  type PlacementJob,
  type Slot,
  anchorOf,
  anchorText,
  inPlacementOrder,
  placeInRounds,
  splice,
} from './extension-placement-order.js';

interface JobSpec {
  readonly name: string;
  readonly after?: string;
  readonly before?: string;
}

/** Run a set of placement jobs over one shared slot list, as the fold does. */
function run(initial: readonly string[], specs: readonly JobSpec[]): { order: string[]; anchored: Record<string, boolean> } {
  const slots: Slot<string>[] = initial.map((name) => ({ name, value: name }));
  const anchored: Record<string, boolean> = {};
  const jobs: PlacementJob<string>[] = specs.map((spec) => ({
    slots,
    name: spec.name,
    value: spec.name,
    after: spec.after,
    before: spec.before,
    endIndex: () => slots.length,
    placed: (ok) => {
      anchored[spec.name] = ok;
    },
  }));
  placeInRounds(jobs);
  return { order: slots.map((slot) => slot.name), anchored };
}

describe('inPlacementOrder', () => {
  it('orders by ascending priority, then package id', () => {
    const items = [
      { priority: 10, packageId: 'b' },
      { priority: 5, packageId: 'z' },
      { priority: 10, packageId: 'a' },
    ];
    expect(inPlacementOrder(items).map((item) => item.packageId)).toEqual(['z', 'a', 'b']);
  });

  it('treats a missing package id as the empty string, which sorts first', () => {
    const items = [
      { priority: 1, packageId: 'a' },
      { priority: 1, packageId: undefined },
    ];
    expect(inPlacementOrder(items).map((item) => item.packageId)).toEqual([undefined, 'a']);
  });

  it('breaks a full tie by input order, stably', () => {
    const items = [
      { priority: 1, packageId: 'p', tag: 'first' },
      { priority: 1, packageId: 'p', tag: 'second' },
      { priority: 1, packageId: 'p', tag: 'third' },
    ];
    expect(inPlacementOrder(items).map((item) => item.tag)).toEqual(['first', 'second', 'third']);
  });
});

describe('splice', () => {
  const end = (slots: Slot<string>[]) => () => slots.length;

  it('places after an existing anchor and reports it anchored', () => {
    const slots: Slot<string>[] = [{ name: 'main', value: 'main' }, { name: 'lines', value: 'lines' }];
    expect(splice(slots, 'x', 'x', 'main', undefined, end(slots))).toBe(true);
    expect(slots.map((s) => s.name)).toEqual(['main', 'x', 'lines']);
  });

  it('places before an existing anchor and reports it anchored', () => {
    const slots: Slot<string>[] = [{ name: 'main', value: 'main' }, { name: 'lines', value: 'lines' }];
    expect(splice(slots, 'x', 'x', undefined, 'lines', end(slots))).toBe(true);
    expect(slots.map((s) => s.name)).toEqual(['main', 'x', 'lines']);
  });

  it('falls through to the end and reports NOT anchored when a named anchor is absent', () => {
    const slots: Slot<string>[] = [{ name: 'main', value: 'main' }];
    expect(splice(slots, 'x', 'x', 'ghost', undefined, end(slots))).toBe(false);
    expect(slots.map((s) => s.name)).toEqual(['main', 'x']);
  });

  it('places at the end and reports anchored when no anchor is named', () => {
    const slots: Slot<string>[] = [{ name: 'main', value: 'main' }];
    expect(splice(slots, 'x', 'x', undefined, undefined, end(slots))).toBe(true);
    expect(slots.map((s) => s.name)).toEqual(['main', 'x']);
  });

  it('stacks two items after the same anchor in insertion order', () => {
    const slots: Slot<string>[] = [{ name: 'main', value: 'main' }, { name: 'lines', value: 'lines' }];
    splice(slots, 'a', 'a', 'main', undefined, end(slots));
    splice(slots, 'b', 'b', 'main', undefined, end(slots));
    expect(slots.map((s) => s.name)).toEqual(['main', 'a', 'b', 'lines']);
  });
});

describe('placeInRounds', () => {
  it('finds an anchor another job brings, whatever order the two are written in', () => {
    // `a` is written before `lines`, but `lines` is the anchor it names.
    const { order, anchored } = run(['main'], [
      { name: 'a', before: 'lines' },
      { name: 'lines' },
    ]);
    expect(order).toEqual(['main', 'a', 'lines']);
    expect(anchored.a).toBe(true);
  });

  it('sends a job whose anchor nobody brings to the end, named', () => {
    const { order, anchored } = run(['main'], [{ name: 'x', after: 'ghost' }]);
    expect(order).toEqual(['main', 'x']);
    expect(anchored.x).toBe(false);
  });

  it('keeps reading order for two placements at the same `after` anchor', () => {
    // The issue's case: two groups/lists with the same anchor — the earlier
    // job in placement order stands first at that anchor.
    const { order } = run(['main', 'lines'], [
      { name: 'g1', after: 'main' },
      { name: 'g2', after: 'main' },
    ]);
    expect(order).toEqual(['main', 'g1', 'g2', 'lines']);
  });

  it('keeps reading order for two placements at the same `before` anchor', () => {
    const { order } = run(['main', 'lines'], [
      { name: 'g1', before: 'lines' },
      { name: 'g2', before: 'lines' },
    ]);
    expect(order).toEqual(['main', 'g1', 'g2', 'lines']);
  });

  it('places a chain of anchors that resolve across rounds', () => {
    // `first` anchors on `second`, `second` on `third`, `third` has no anchor.
    const { order } = run(['main'], [
      { name: 'first', after: 'second' },
      { name: 'second', after: 'third' },
      { name: 'third' },
    ]);
    expect(order).toEqual(['main', 'third', 'second', 'first']);
  });
});

describe('anchorOf', () => {
  it('reads `after`', () => {
    expect(anchorOf({ after: 'main' })).toEqual({ after: 'main', before: undefined });
  });

  it('reads `before`', () => {
    expect(anchorOf({ before: 'lines' })).toEqual({ after: undefined, before: 'lines' });
  });

  it('drops an empty-string anchor', () => {
    expect(anchorOf({ after: '', before: '' })).toEqual({ after: undefined, before: undefined });
  });
});

describe('anchorText', () => {
  it('prefers `after` and quotes it', () => {
    expect(anchorText('main', undefined)).toBe("after 'main'");
  });

  it('falls back to `before`', () => {
    expect(anchorText(undefined, 'lines')).toBe("before 'lines'");
  });
});
