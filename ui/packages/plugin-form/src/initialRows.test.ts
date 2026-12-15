import { describe, expect, it } from 'vitest';
import { isUntouchedNewRow, UNTOUCHED_NEW_ROW } from '@object-ui/fields';
import { initialRowCount, initialRowsFor } from './initialRows';

/** objectstack#41374 — the starting lines of a create form's collection. */
describe('initialRows', () => {
  it('counts a whole number of at least 1, capped at maxRows', () => {
    expect(initialRowCount({ initialRows: 2 })).toBe(2);
    expect(initialRowCount({ initialRows: 3, maxRows: 2 })).toBe(2);
    expect(initialRowCount({ initialRows: 1, maxRows: 5 })).toBe(1);
  });

  it.each([undefined, 0, -1, 1.5, '2'])('starts no line for %s', (initialRows) => {
    expect(initialRowCount({ initialRows })).toBe(0);
  });

  it("starts no line for a collection drawn as a list with a per-row form ('form')", () => {
    expect(initialRowCount({ initialRows: 2, inlineMode: 'form' })).toBe(0);
    expect(initialRowCount({ initialRows: 2, inlineMode: 'grid' })).toBe(2);
  });

  it('each line holds every column empty, the defaults over them, and the untouched mark', () => {
    const rows = initialRowsFor({ initialRows: 2, columns: [{ name: 'name' }, { name: 'note' }] }, { note: 'Pending' });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ name: null, note: 'Pending', [UNTOUCHED_NEW_ROW]: true });
    expect(rows.every(isUntouchedNewRow)).toBe(true);
    expect(rows[0]).not.toBe(rows[1]);
  });

  it('without defaults the lines start blank', () => {
    expect(initialRowsFor({ initialRows: 1, columns: [{ name: 'qty' }] }, undefined)).toEqual([{ qty: null, [UNTOUCHED_NEW_ROW]: true }]);
  });
});
