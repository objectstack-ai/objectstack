/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record page's body-table editor draws a totals line only where the
 * parent's field group placing the child declares one (`amountField`; the
 * child FK's `inlineAmountField` before spec 19.1.0, objectstack#41414),
 * never one derived from the
 * columns (ruling 7720512413): a currency column, an `amount`-named column and
 * a computed column are each present here and none of them is a total.
 *
 * Measured through the REAL `RecordBodyTableEditor` and `GridField`.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { RecordContextProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { RecordBodyTableEditor, RecordEditSessionContext, type RecordEditSession } from './RecordBodyTableEditor';

registerAllFields();
afterEach(() => cleanup());

const PARENT = 'sales_order';
const CHILD = 'sales_order_line';
const LINES = [
  { id: 'L1', order: 'SO1', qty: 3, unit_price: 5, amount: 15, line_total: 15 },
  { id: 'L2', order: 'SO1', qty: 1, unit_price: 7, amount: 7, line_total: 7 },
];

const childSchema = (fk: Record<string, unknown>) => ({
  name: CHILD,
  fields: {
    order: { type: 'master_detail', reference: PARENT, label: 'Order', ...fk },
    qty: { type: 'number', label: 'Qty' },
    unit_price: { type: 'currency', label: 'Unit Price' },
    amount: { type: 'currency', label: 'Amount' },
    line_total: { type: 'currency', label: 'Line Total', expression: 'record.qty * record.unit_price' },
  },
});

function mount(fk: Record<string, unknown> = {}, parentFieldGroups?: unknown[]) {
  const ds = {
    getObjectSchema: vi.fn(async (obj: string) => (obj === CHILD ? childSchema(fk) : null)),
    find: vi.fn(async () => ({ data: LINES })),
    onMutation: () => () => {},
  };
  const session: RecordEditSession = { register: () => () => {}, reportDirty: () => {}, saving: false };
  return render(
    <RecordContextProvider
      objectName={PARENT}
      recordId="SO1"
      data={{ id: 'SO1' }}
      objectSchema={{ name: PARENT, fields: {}, ...(parentFieldGroups ? { fieldGroups: parentFieldGroups } : {}) }}
      dataSource={ds as never}
    >
      <RecordEditSessionContext.Provider value={session}>
        <RecordBodyTableEditor objectName={CHILD} relationshipField="order" />
      </RecordEditSessionContext.Provider>
    </RecordContextProvider>,
  );
}

const linesLoaded = () => waitFor(() => expect(screen.getAllByLabelText('Qty')).toHaveLength(2));

describe('RecordBodyTableEditor draws a totals line only where the placing group declares amountField', () => {
  const footOf = (view: ReturnType<typeof mount>) => waitFor(() => {
    const el = view.container.querySelector('tfoot');
    expect(el).not.toBeNull();
    return el!;
  });

  it('no declaration: no totals line, though currency, amount-named and computed columns are present', async () => {
    const view = mount();
    await linesLoaded();
    expect(view.container.querySelector('tfoot')).toBeNull();
  });

  it('declared: the totals line sums the declared column', async () => {
    const view = mount({}, [{ key: 'lines', label: 'Lines', relatedList: CHILD, amountField: 'unit_price' }]);
    await linesLoaded();
    const foot = await footOf(view);
    // 5 + 7 from `unit_price`, the declared column, not 22 from `amount`.
    expect(foot.textContent).toContain('12');
    expect(foot.textContent).not.toContain('22');
  });

  it('a group naming the FK (`child.field`) declares it too', async () => {
    const view = mount({}, [{ key: 'lines', label: 'Lines', relatedList: `${CHILD}.order`, amountField: 'amount' }]);
    await linesLoaded();
    // 15 + 7 from `amount`, the group's column.
    expect((await footOf(view)).textContent).toContain('22');
  });

  it('a group placing another list declares nothing for this one', async () => {
    const view = mount({}, [{ key: 'other', label: 'Other', relatedList: 'other_child', amountField: 'amount' }]);
    await linesLoaded();
    expect(view.container.querySelector('tfoot')).toBeNull();
  });
});

describe('the child FK\'s inlineAmountField is not read (retired in spec 19.1.0, objectstack#41414)', () => {
  it('a stored FK declaration alone draws no totals line', async () => {
    const view = mount({ inlineAmountField: 'unit_price' });
    await linesLoaded();
    expect(view.container.querySelector('tfoot')).toBeNull();
  });

  it('beside a group declaration, the group\'s column is the one summed', async () => {
    const view = mount({ inlineAmountField: 'unit_price' }, [{ key: 'lines', label: 'Lines', relatedList: CHILD, amountField: 'amount' }]);
    await linesLoaded();
    const foot = await waitFor(() => {
      const el = view.container.querySelector('tfoot');
      expect(el).not.toBeNull();
      return el!;
    });
    expect(foot.textContent).toContain('22');
    expect(foot.textContent).not.toContain('12');
  });
});
