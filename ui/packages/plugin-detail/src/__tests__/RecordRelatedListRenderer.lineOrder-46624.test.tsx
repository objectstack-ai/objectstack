/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46624 — an authored `record:related_list` that declares no `sort`
 * asks for the record's own lines by the sort of their default list view, else
 * by their position, else in the order they were created in, and asks once.
 */

import * as React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MetadataCtx, RecordContextProvider, SchemaRenderer } from '@object-ui/react';
import '@object-ui/components';
import '../index';

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(() => cleanup());

const LINE = (type: string, position = true) => ({
  name: 'order_line',
  fields: {
    product: { type: 'text', label: 'Product' },
    ...(position ? { position: { type: 'number', label: 'Position' } } : {}),
    created_at: { type: 'datetime', label: 'Created At' },
    order: { type, label: 'Order', reference: 'sales_order' },
  },
});

async function draw(child: ReturnType<typeof LINE>, props: Record<string, unknown> = {}, objects?: unknown[]) {
  const find = vi.fn(async (_object: string, _query: { $orderby?: unknown }) => ({ data: [{ id: 'r1', product: 'Anvil', position: 1 }], total: 1 }));
  const node = { type: 'record:related_list', properties: { objectName: 'order_line', relationshipField: 'order', columns: ['product'], ...props } };
  let tree = <SchemaRenderer schema={node as never} />;
  if (objects) {
    const metadata = {
      apps: [], objects, dashboards: [], reports: [], pages: [], loading: false, error: null,
      refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
    };
    tree = <MetadataCtx.Provider value={metadata as never}>{tree}</MetadataCtx.Provider>;
  }
  const view = render(
    <RecordContextProvider objectName="sales_order" recordId="o1" objectSchema={{ name: 'sales_order', fields: {} }} data={{ id: 'o1' }}
      dataSource={{ find, getObjectSchema: vi.fn(async () => child) } as never}>
      {tree}
    </RecordContextProvider>,
  );
  await waitFor(() => expect(view.container.textContent).toContain('Anvil'));
  const reads = find.mock.calls.filter(([object]) => object === 'order_line');
  expect(reads).toHaveLength(1);
  return { asked: reads[0][1].$orderby, container: view.container };
}
const orderAsked = async (...args: Parameters<typeof draw>) => (await draw(...args)).asked;

const byPosition = [{ field: 'position', order: 'asc' }, { field: 'id', order: 'asc' }];

describe('the order an authored related list asks a document\'s lines in', () => {
  it('is their position, whether the page knows the child already or not', async () => {
    expect(await orderAsked(LINE('master_detail'))).toEqual(byPosition);
    cleanup();
    expect(await orderAsked(LINE('master_detail'), {}, [LINE('master_detail')])).toEqual(byPosition);
  });

  it('is the sort of the child\'s default list view before their position', async () => {
    const sort = [{ field: 'product', order: 'desc' }];
    expect(await orderAsked(LINE('master_detail'), {}, [{ ...LINE('master_detail'), list: { sort } }])).toEqual(sort);
    cleanup();
    expect(await orderAsked(LINE('lookup'), {}, [{ ...LINE('lookup'), list: { sort } }])).toBeUndefined();
  });

  it('shows on the position\'s header as the one order it is, without the number of a second', async () => {
    const { container } = await draw(LINE('master_detail'), { columns: ['product', 'position'] });
    const header = [...container.querySelectorAll('th')].find((th) => th.dataset.columnKey === 'position')!;
    expect(header.querySelector('.lucide-chevron-up')).not.toBeNull();
    expect(header).toHaveTextContent(/^Position$/);
  });

  it('is the order of creation for lines without a position', async () => {
    expect(await orderAsked(LINE('master_detail', false))).toEqual([{ field: 'created_at', order: 'asc' }, { field: 'id', order: 'asc' }]);
  });

  it('is the list\'s own `sort` where it declares one', async () => {
    const sort = [{ field: 'product', order: 'desc' }];
    expect(await orderAsked(LINE('master_detail'), { sort })).toEqual(sort);
    cleanup();
    expect(await orderAsked(LINE('master_detail'), { sort: [] })).toEqual(byPosition);
  });

  it('CONTROL — is left as it was for a `lookup` child', async () => {
    expect(await orderAsked(LINE('lookup'))).toBeUndefined();
  });
});
