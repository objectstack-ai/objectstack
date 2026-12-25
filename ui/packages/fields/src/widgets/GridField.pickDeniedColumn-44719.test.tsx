/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44719: a pick does not fill a column this person may not write.
 * The save leaves such a field out, so a filled price would show a total the
 * line does not get.
 */

import { describe, it, expect } from 'vitest';
import type { GridColumn } from './GridField';
import { planLookupAutofill } from './GridField';

const PICKED = { id: 'p1', name: 'Widget', description: 'Standard widget', unit_price: 25, list_price: 30 };
const PRODUCT: GridColumn = { name: 'product', type: 'lookup', reference: 'product' };
const PRICE: GridColumn = { name: 'unit_price', type: 'number' };
const DESCRIPTION: GridColumn = { name: 'description', type: 'text' };
/** What `applyColumnPermissions` (`@object-ui/plugin-form`) makes of a refused column. */
const refused = (col: GridColumn) => ({ ...col, readonlyWhen: 'true', writeDenied: true }) as GridColumn;
const LIST_PRICE = [{ source: 'list_price', target: 'unit_price' }];

describe('planLookupAutofill and a column the person may not write (objectstack#44719)', () => {
  it('the same-named copy leaves it alone and fills the others', () => {
    const { patch } = planLookupAutofill([PRODUCT, DESCRIPTION, refused(PRICE)], PRODUCT, PICKED, { row: {} });
    expect(patch).toEqual({ product: 'p1', description: 'Standard widget' });
  });

  it('a declared pair leaves it alone, and the copy does not step in for the pair', () => {
    const { patch } = planLookupAutofill([PRODUCT, DESCRIPTION, refused(PRICE)], PRODUCT, PICKED, { row: {}, pairs: LIST_PRICE });
    expect(patch).toEqual({ product: 'p1', description: 'Standard widget' });
  });

  it('a stored value stays, also when the picked record holds none', () => {
    const { patch } = planLookupAutofill(
      [PRODUCT, refused(PRICE)], PRODUCT, { id: 'p3', unit_price: null },
      { row: { id: 'l1', product: 'p1', unit_price: 25 }, previous: PICKED },
    );
    expect(patch).toEqual({ product: 'p3' });
  });

  it("CONTROL: a cell the author locked with `readonlyWhen: 'true'` is still filled, by the copy and by a pair", () => {
    const locked: GridColumn = { ...PRICE, readonlyWhen: 'true' };
    expect(planLookupAutofill([PRODUCT, locked], PRODUCT, PICKED, { row: {} }).patch).toEqual({ product: 'p1', unit_price: 25 });
    expect(planLookupAutofill([PRODUCT, locked], PRODUCT, PICKED, { row: {}, pairs: LIST_PRICE }).patch).toEqual({ product: 'p1', unit_price: 30 });
  });
});
