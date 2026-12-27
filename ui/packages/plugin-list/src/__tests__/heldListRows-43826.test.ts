// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** objectstack#43826 — which held answer a list asks for, and what a failed read does to it. */

import { describe, expect, it, vi } from 'vitest';
import type { HeldListAnswer, HeldListAsk, HeldListReads } from '@object-ui/types';
import { failureKeepsRows, heldListAsk, holdRows, sameRows, takeHeldRows } from '../heldListRows';

const PERMS = {};
const rows = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: `r${from + i}` }));
const answer = (over: Partial<HeldListAnswer> = {}): HeldListAnswer =>
  ({ rows: rows(0, 50), total: 120, asked: 50, full: true, mark: { at: 1000, writes: 3 }, ...over });

function reads(held?: HeldListAnswer) {
  let kept = held;
  const store: HeldListReads = {
    mark: () => ({ at: 9000, writes: 3 }),
    hold: vi.fn((_ask: HeldListAsk, next: HeldListAnswer) => { kept = next; }),
    take: () => kept,
    follow: () => {},
    drop: () => {},
    clear: () => {},
  };
  return { store, kept: () => kept };
}

describe('the ask', () => {
  const params = { $top: 50, $skip: 100, $orderby: [{ field: 'name', order: 'asc' }] };
  it('names the page of a list with a pager, and not the window of one that scrolls', () => {
    expect(heldListAsk('crm_contact', params, false, PERMS).request).toEqual(params);
    expect(heldListAsk('crm_contact', params, true, PERMS).request).toEqual({ $top: 50, $orderby: params.$orderby });
  });
});

describe('taking and holding windows', () => {
  const ask = heldListAsk('crm_contact', { $top: 50 }, true, PERMS);

  it('gives the rows asked for: all, the first of more, never fewer', () => {
    const { store } = reads(answer({ rows: rows(0, 100), asked: 100, full: true }));
    expect(takeHeldRows(store, ask, 100)?.rows).toHaveLength(100);
    expect(takeHeldRows(store, ask, 50)).toMatchObject({ rows: rows(0, 50), total: 120, asked: 50, full: true });
    expect(takeHeldRows(store, ask, 150)).toBeUndefined();
  });

  it('a short list held for more windows is the whole list for fewer', () => {
    const { store } = reads(answer({ rows: rows(0, 30), total: 30, asked: 100, full: false }));
    expect(takeHeldRows(store, ask, 50)).toMatchObject({ rows: rows(0, 30), full: false });
  });

  it('one more window joins the held ones before it, under their age', () => {
    const { store, kept } = reads(answer());
    holdRows(store, ask, answer({ rows: rows(50, 20), full: false, mark: { at: 8000, writes: 5 } }), 50);
    expect(kept()).toEqual({ rows: rows(0, 70), total: 120, asked: 100, full: false, mark: { at: 1000, writes: 5 } });
  });

  it('a window whose predecessors are not held is not held alone', () => {
    const { store } = reads();
    holdRows(store, ask, answer({ rows: rows(50, 50) }), 50);
    const gap = reads(answer({ rows: rows(0, 49) }));
    holdRows(gap.store, ask, answer({ rows: rows(50, 50) }), 50);
    expect(store.hold).not.toHaveBeenCalled();
    expect(gap.store.hold).not.toHaveBeenCalled();
  });
});

describe('the read behind', () => {
  it('says the same rows only when every value and the order agree', () => {
    expect(sameRows(rows(0, 3), rows(0, 3))).toBe(true);
    expect(sameRows(rows(0, 3), rows(0, 2))).toBe(false);
    expect(sameRows([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'a' }])).toBe(false);
    expect(sameRows([{ id: 'a', n: 1 }], [{ id: 'a', n: 2 }])).toBe(false);
  });

  it.each([
    ['no answer', new TypeError('Failed to fetch'), true],
    ['a failing server', { httpStatus: 503 }, true],
    ['signed out', { httpStatus: 401 }, false],
    ['no permission', { httpStatus: 403 }, false],
    ['a rejected query', { httpStatus: 400 }, false],
    ['an object that is gone', { httpStatus: 404, code: 'OBJECT_NOT_FOUND' }, false],
  ])('a failure keeps the rows only when it says nothing about them: %s', (_, err, keeps) => {
    expect(failureKeepsRows(err)).toBe(keeps);
  });
});
