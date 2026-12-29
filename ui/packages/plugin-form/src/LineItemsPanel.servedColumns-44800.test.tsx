/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A `record:line_items` table leaves out a column whose field the reader is not
 * served (objectstack#44800).
 *
 * The case is a field guarded by its own `requiredPermissions`: the server takes
 * it out of the definition and the rows, and `/auth/me/permissions` names
 * nothing for it, so the field-level check answers "readable". The table used to
 * print the column empty, under its raw name, with a total of 0.
 *
 * Every row that expects a column gone also expects a column still there, so a
 * table that failed to draw cannot pass.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import React from 'react';

import { MePermissionsProvider } from '@object-ui/permissions';
import { registerAllFields } from '@object-ui/fields';
import { SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel, type LineItemsPanelSchema } from './LineItemsPanel';

registerAllFields();
afterEach(cleanup);

const CHILD = 'order_line';

const OPEN_FIELDS = {
  order: { name: 'order', type: 'master_detail', reference: 'order', label: 'Order' },
  item: { name: 'item', type: 'text', label: 'Item' },
  qty: { name: 'qty', type: 'number', label: 'Quantity' },
  unit: { name: 'unit', type: 'text', label: 'Unit', unitConfig: { unitMode: 'code' } },
};
const GUARDED_FIELDS = {
  price: { name: 'price', type: 'number', label: 'Unit price' },
  amount: { name: 'amount', type: 'number', label: 'Amount' },
};
const WHOLE = { name: CHILD, fields: { ...OPEN_FIELDS, ...GUARDED_FIELDS } };
/** What the server sends a reader without the capability the two fields ask for. */
const TRIMMED = { name: CHILD, fields: OPEN_FIELDS };

const SCHEMA: LineItemsPanelSchema = {
  childObject: CHILD,
  relationshipField: 'order',
  parentObject: 'order',
  parentId: 'O1',
  readonly: true,
  columns: [{ name: 'item' }, { name: 'qty' }, { name: 'unit' }, { name: 'price' }, { name: 'amount' }],
  amountField: 'amount',
};

function principal(systemPermissions: string[] | undefined, fields: Record<string, unknown> = {}): any {
  return {
    authenticated: true,
    userId: 'u1',
    tenantId: null,
    roles: [],
    permissionSets: [],
    ...(systemPermissions ? { systemPermissions } : {}),
    objects: { [CHILD]: { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true } },
    fields,
  };
}

async function show(
  served: { fields: Record<string, unknown> } | null,
  perms: any | null,
  schema: LineItemsPanelSchema = SCHEMA,
) {
  const row: Record<string, unknown> = { id: 'L1', item: 'Bearing', qty: 12, unit: 'H87', price: 5, amount: 60 };
  if (served) for (const name of Object.keys(row)) if (name !== 'id' && !(name in served.fields)) delete row[name];
  const dataSource = {
    getObjectSchema: vi.fn().mockResolvedValue(served),
    find: vi.fn().mockResolvedValue({ data: [row] }),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  } as any;
  const panel = (
    <SchemaRendererProvider dataSource={dataSource}>
      <LineItemsPanel schema={schema} />
    </SchemaRendererProvider>
  );
  const view = render(perms ? <MePermissionsProvider initialPermissions={perms}>{panel}</MePermissionsProvider> : panel);
  await waitFor(() => {
    expect(screen.queryByText('Bearing') ?? screen.queryByDisplayValue('Bearing')).toBeTruthy();
    // The definition has answered: an untyped column wears its field's label.
    if (served) expect(headings().some((h) => h.startsWith('Item'))).toBe(true);
  });
  return view;
}

/** The data columns' headings, without the row-number column. */
const headings = () =>
  screen.getAllByRole('columnheader').map((h) => h.textContent?.trim() ?? '').filter((h) => h !== '#' && h !== '');
/** The footer total's value, or `null` when the table draws no total line. */
const total = () => document.querySelector('tfoot tr')?.textContent?.replace('Total', '').trim() ?? null;

describe('record:line_items: a column on a field the reader is not served (objectstack#44800)', () => {
  it('leaves the guarded columns out, and the total over one of them', async () => {
    await show(TRIMMED, principal([]));
    expect(headings()).toEqual(['Item', 'Quantity', 'Unit']);
    expect(total()).toBeNull();
  });

  it('leaves a guarded column out when the author gave it a label and a type', async () => {
    await show(TRIMMED, principal([]), {
      ...SCHEMA,
      columns: [{ name: 'item' }, { name: 'price', label: 'Unit price', type: 'number' }],
    });
    expect(headings()).toEqual(['Item']);
  });

  it('CONTROL: a reader served every field sees every column and the total', async () => {
    await show(WHOLE, principal(['app.view_prices']));
    expect(headings()).toEqual(['Item', 'Quantity', 'Unit', 'Unit price', 'Amount']);
    expect(total()).toBe('60');
  });

  it('judges a computed column by what its expression reads', async () => {
    await show(TRIMMED, principal([]), {
      ...SCHEMA,
      columns: [
        { name: 'item' },
        { name: 'created_at', label: 'Created' },
        { name: 'dozens', label: 'Dozens', type: 'number', computed: true, expr: 'record.qty / 12' },
        { name: 'net', label: 'Net', type: 'number', computed: true, expr: 'qty * price' },
        { name: 'gross', label: 'Gross', type: 'number', computed: true, expr: 'net * 1.2' },
      ],
      amountField: 'gross',
    });
    expect(headings()).toEqual(['Item', 'Created', 'Dozens']);
    expect(total()).toBeNull();
  });

  it('shows the stored value of a readable column whose expression reads a refused field, and never works it out again', async () => {
    const amountOpen = { name: CHILD, fields: { ...OPEN_FIELDS, amount: GUARDED_FIELDS.amount } };
    const { container } = await show(amountOpen, principal([]), {
      ...SCHEMA,
      readonly: false,
      columns: [{ name: 'item' }, { name: 'qty' }, { name: 'amount', type: 'number', label: 'Amount', computed: true, expr: 'qty * price' }],
    });
    const amount = () => screen.getByLabelText('Amount') as HTMLInputElement;
    expect(headings()).toEqual(['Item', 'Quantity', 'Amount']);
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '7' } });
    expect(amount().value).toBe('60');
    expect(amount().disabled).toBe(true);
    expect(container.querySelector('tfoot')?.textContent).toContain('60');
  });

  it('draws no total over a column a permission set closes', async () => {
    await show(WHOLE, principal([], { [`${CHILD}.amount`]: { readable: false, editable: false } }));
    expect(headings()).toEqual(['Item', 'Quantity', 'Unit', 'Unit price']);
    expect(total()).toBeNull();
  });

  it.each(['studio.access', 'setup.access', 'manage_metadata'])(
    'shows a wrong column name to a holder of %s, who is served the whole definition',
    async (capability) => {
      await show(WHOLE, principal([capability]), { ...SCHEMA, columns: [{ name: 'item' }, { name: 'prise' }] });
      expect(headings()).toEqual(['Item', 'prise']);
    },
  );

  it.each([
    ['no permission provider', TRIMMED, null],
    ['capabilities not reported', TRIMMED, principal(undefined)],
    ['no definition served', null, principal([])],
  ] as const)('refuses nothing it cannot know: %s', async (_case, served, perms) => {
    await show(served as any, perms);
    expect(headings()).toHaveLength(5);
  });

  it('prints the name of a unit, not its code', async () => {
    await show(TRIMMED, principal([]));
    await waitFor(() => expect(screen.getByText('piece')).toBeTruthy());
    expect(screen.queryByText('H87')).toBeNull();
  });
});

/**
 * The rollup half: the sum of a column the reader is not served is 0, and used
 * to replace the parent's stored total when that reader saved any line.
 */
describe('record:line_items: saving as a reader who is not served the summed column (objectstack#44800)', () => {
  async function saveOneLine(served: { fields: Record<string, unknown> }, perms: any, withheld: string[] = []) {
    const parent = { id: 'O1', order_value: 10 };
    const line: Record<string, unknown> = { id: 'L1', order: 'O1', item: 'Bearing', qty: 12, unit: 'H87', price: 5, amount: 60 };
    for (const name of ['price', 'amount']) if (!(name in served.fields) || withheld.includes(name)) delete line[name];
    const dataSource = {
      getObjectSchema: vi.fn().mockResolvedValue(served),
      find: vi.fn(async () => ({ data: [{ ...line }] })),
      batchTransaction: vi.fn(async (ops: any[]) => {
        for (const op of ops) Object.assign(op.object === 'order' ? parent : line, op.data);
        return ops.map((op) => ({ id: op.id }));
      }),
    } as any;
    render(
      <SchemaRendererProvider dataSource={dataSource}>
        <MePermissionsProvider initialPermissions={perms}>
          <LineItemsPanel schema={{ ...SCHEMA, readonly: false, totalField: 'order_value' }} />
        </MePermissionsProvider>
      </SchemaRendererProvider>,
    );
    fireEvent.change(await screen.findByLabelText('Quantity'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dataSource.batchTransaction).toHaveBeenCalledTimes(1));
    return { parent, line };
  }

  it('saves the line and leaves the total of the parent as it was', async () => {
    const { parent, line } = await saveOneLine(TRIMMED, principal([]));
    expect(line.qty).toBe(7);
    expect(parent.order_value).toBe(10);
  });

  it('leaves it as it was too for a column a permission set closes (objectstack#45942)', async () => {
    const closed = { [`${CHILD}.amount`]: { readable: false, editable: false } };
    const { parent, line } = await saveOneLine(WHOLE, principal(['app.view_prices'], closed));
    expect(line.qty).toBe(7);
    expect(parent.order_value).toBe(10);
  });

  it('leaves it as it was for a reader served the whole definition but not the values (objectstack#45942)', async () => {
    const guarded = { requiredPermissions: ['app.view_prices'] };
    const definition = {
      name: CHILD,
      fields: {
        ...OPEN_FIELDS,
        price: { ...GUARDED_FIELDS.price, ...guarded },
        amount: { ...GUARDED_FIELDS.amount, expression: 'record.qty * record.price' },
      },
    };
    const { parent, line } = await saveOneLine(definition, principal(['setup.access']), ['price', 'amount']);
    expect(line.qty).toBe(7);
    expect(parent.order_value).toBe(10);
    expect(total()).toBeNull();
  });

  it('CONTROL: a reader served the column still writes the sum', async () => {
    const { parent } = await saveOneLine(WHOLE, principal(['app.view_prices']));
    expect(parent.order_value).toBe(60);
  });
});
