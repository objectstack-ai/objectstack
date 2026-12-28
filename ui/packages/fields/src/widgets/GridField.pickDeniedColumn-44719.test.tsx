/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44719, objectstack#45309: a pick does not fill a field this person
 * may not write, whether or not a column draws it. The save leaves such a field
 * out, so a filled price would show a total the line does not get.
 */

import { describe, it, expect } from 'vitest';
import type { GridColumn } from './GridField';
import { planLookupAutofill, storedLineLock } from './GridField';

const PICKED = { id: 'p1', name: 'Widget', description: 'Standard widget', unit_price: 25, list_price: 30 };
const PRODUCT: GridColumn = { name: 'product', type: 'lookup', reference: 'product' };
const PRICE: GridColumn = { name: 'unit_price', type: 'number' };
const DESCRIPTION: GridColumn = { name: 'description', type: 'text' };
const mayWrite = (name: string) => name !== 'unit_price';
const LIST_PRICE = [{ source: 'list_price', target: 'unit_price' }];

describe('planLookupAutofill and a field the person may not write (objectstack#44719, objectstack#45309)', () => {
  it('the same-named copy leaves it alone and fills the others', () => {
    const { patch } = planLookupAutofill([PRODUCT, DESCRIPTION, PRICE], PRODUCT, PICKED, { row: {}, mayWrite });
    expect(patch).toEqual({ product: 'p1', description: 'Standard widget' });
  });

  it('a declared pair leaves it alone, and the copy does not step in for the pair', () => {
    const { patch } = planLookupAutofill([PRODUCT, DESCRIPTION, PRICE], PRODUCT, PICKED, { row: {}, pairs: LIST_PRICE, mayWrite });
    expect(patch).toEqual({ product: 'p1', description: 'Standard widget' });
  });

  it('a declared pair leaves a field with no column alone too', () => {
    const { patch } = planLookupAutofill([PRODUCT, DESCRIPTION], PRODUCT, PICKED, { row: {}, pairs: LIST_PRICE, mayWrite });
    expect(patch).toEqual({ product: 'p1', description: 'Standard widget' });
    const { patch: allowed } = planLookupAutofill([PRODUCT, DESCRIPTION], PRODUCT, PICKED, { row: {}, pairs: LIST_PRICE });
    expect(allowed).toEqual({ product: 'p1', description: 'Standard widget', unit_price: 30 });
  });

  it('a stored value stays, also when the picked record holds none', () => {
    const { patch } = planLookupAutofill(
      [PRODUCT, PRICE], PRODUCT, { id: 'p3', unit_price: null },
      { row: { id: 'l1', product: 'p1', unit_price: 25 }, previous: PICKED, mayWrite },
    );
    expect(patch).toEqual({ product: 'p3' });
  });

  it("a cell the author locked with `readonlyWhen: 'true'` is left alone on a stored line, by the copy and by a pair (objectstack#45719)", () => {
    const locked: GridColumn = { ...PRICE, readonlyWhen: 'true' };
    const isLocked = storedLineLock([PRODUCT, locked], undefined, (picked) => ({ id: 'l1', ...picked }), undefined);
    expect(planLookupAutofill([PRODUCT, locked], PRODUCT, PICKED, { row: { id: 'l1' }, isLocked }).patch).toEqual({ product: 'p1' });
    expect(planLookupAutofill([PRODUCT, locked], PRODUCT, PICKED, { row: { id: 'l1' }, pairs: LIST_PRICE, isLocked }).patch).toEqual({ product: 'p1' });
  });

  it("CONTROL: on a line that is not saved yet the same cell is filled, by the copy and by a pair", () => {
    const locked: GridColumn = { ...PRICE, readonlyWhen: 'true' };
    expect(planLookupAutofill([PRODUCT, locked], PRODUCT, PICKED, { row: {} }).patch).toEqual({ product: 'p1', unit_price: 25 });
    expect(planLookupAutofill([PRODUCT, locked], PRODUCT, PICKED, { row: {}, pairs: LIST_PRICE }).patch).toEqual({ product: 'p1', unit_price: 30 });
  });
});
