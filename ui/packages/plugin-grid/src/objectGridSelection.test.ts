/**
 * ObjectStack
 * Copyright (c) 2025-present ObjectStack Inc.
 *
 * This source code is licensed under the license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect } from 'vitest';
import { pruneSelectionToRows } from './objectGridSelection';

describe('pruneSelectionToRows (objectstack#40303)', () => {
  it('returns the same array when every selected row is still held', () => {
    const a = { id: 'a' };
    const b = { id: 'b' };
    const selected = [a];
    expect(pruneSelectionToRows(selected, [a, b])).toBe(selected);
  });

  it('drops a selected row the grid no longer holds', () => {
    const a = { id: 'a' };
    const b = { id: 'b' };
    expect(pruneSelectionToRows([a, b], [b])).toEqual([b]);
    expect(pruneSelectionToRows([a], [b])).toEqual([]);
  });

  it("swaps in the grid's current row object for a re-read record", () => {
    const stale = { id: 'a', name: 'old' };
    const fresh = { id: 'a', name: 'new' };
    const next = pruneSelectionToRows([stale], [fresh]);
    expect(next).toEqual([fresh]);
    expect(next[0]).toBe(fresh);
  });

  it('matches `_id` rows and numeric ids by their string form', () => {
    expect(pruneSelectionToRows([{ _id: 3 }], [{ _id: '3' }])).toEqual([{ _id: '3' }]);
  });

  it('keeps a selected row that has no record id', () => {
    const anonymous = { name: 'x' };
    const selected = [anonymous];
    expect(pruneSelectionToRows(selected, [])).toBe(selected);
  });
});
