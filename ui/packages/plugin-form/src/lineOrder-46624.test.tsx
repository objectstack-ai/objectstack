/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46624 — reading, editing and printing a document ask its lines
 * in one order. The `record:line_items` panel sent no sort, so the database
 * chose the order: four lines entered 0, 1, 2, 3 came back 3, 1, 0, 2. The one
 * difference left is by design: the sort of the lines' default list view orders
 * the panel, never the grids people drag lines in.
 *
 * Measured on the request each block sends.
 */
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { MetadataCtx, RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { LineItemsPanel } from './LineItemsPanel';
import { MasterDetailForm } from './MasterDetailForm';
import { RecordBodyTableEditor, RecordEditSessionContext, type RecordEditSession } from './RecordBodyTableEditor';

registerAllFields();
afterEach(() => cleanup());

const PARENT = { name: 'invoice', fields: { ref: { type: 'text', label: 'Ref' } } };
const line = (position: boolean) => ({
  name: 'invoice_line',
  fields: {
    invoice: { type: 'master_detail', reference: 'invoice', label: 'Invoice' },
    ...(position ? { position: { type: 'number', label: 'Position' } } : {}),
    item: { type: 'text', label: 'Item' },
    created_at: { type: 'datetime', label: 'Created At', system: true },
  },
});
const COLUMNS = [{ name: 'item', label: 'Item', type: 'text' as const }];
const session: RecordEditSession = { register: () => () => {}, reportDirty: () => {}, saving: false };

const surfaces: Record<string, (ds: never, sort?: unknown) => React.ReactElement> = {
  'the record:line_items panel': (ds, sort) => (
    <SchemaRendererProvider dataSource={ds}>
      <LineItemsPanel
        schema={{ type: 'record:line_items', childObject: 'invoice_line', relationshipField: 'invoice', parentId: 'i1', columns: COLUMNS, sort } as never}
      />
    </SchemaRendererProvider>
  ),
  'the edit form': (ds) => (
    <MasterDetailForm
      schema={{ type: 'object-master-detail-form', objectName: 'invoice', mode: 'edit', recordId: 'i1', details: [{ childObject: 'invoice_line', relationshipField: 'invoice' }] } as never}
      dataSource={ds}
    />
  ),
  'the lines in a record page\'s edit state': (ds) => (
    <RecordContextProvider objectName="invoice" recordId="i1" data={{ id: 'i1' }} objectSchema={PARENT} dataSource={ds}>
      <RecordEditSessionContext.Provider value={session}>
        <RecordBodyTableEditor objectName="invoice_line" relationshipField="invoice" />
      </RecordEditSessionContext.Provider>
    </RecordContextProvider>
  ),
};

/** Each order the lines were asked in, as `[field, direction]` pairs, whichever way it is spelled. */
async function ordersAsked(draw: (typeof surfaces)[string], position: boolean, sort?: unknown, listSort?: unknown) {
  const find = vi.fn(async (_object: string, _query: { $orderby?: Record<string, string> | Array<{ field: string; order: string }> }) => (
    { data: [{ id: 'l1', invoice: 'i1', item: 'Bolt' }] }
  ));
  const ds = {
    find,
    findOne: vi.fn(async () => ({ id: 'i1', ref: 'INV-1' })),
    getObjectSchema: vi.fn(async (name: string) => (name === 'invoice_line' ? line(position) : PARENT)),
    onMutation: () => () => {},
  };
  const metadata = {
    apps: [], objects: listSort ? [PARENT, { ...line(position), list: { sort: listSort } }] : [], dashboards: [], reports: [], pages: [], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
  };
  const view = render(<MetadataCtx.Provider value={metadata as never}>{draw(ds as never, sort)}</MetadataCtx.Provider>);
  await waitFor(() => expect([...view.container.querySelectorAll('input')].map((i) => i.value)).toContain('Bolt'));
  return find.mock.calls.filter(([object]) => object === 'invoice_line').map(([, { $orderby }]) => (
    Array.isArray($orderby) ? $orderby.map(({ field, order }) => [field, order]) : Object.entries($orderby ?? {})
  ));
}

describe.each(Object.entries(surfaces))('%s', (_name, draw) => {
  it.each([[true, 'position'], [false, 'created_at']])('asks the lines in order (position field: %s)', async (position, field) => {
    const orders = await ordersAsked(draw, position);
    expect(orders.length).toBeGreaterThan(0);
    // The last read is the one on screen.
    expect(orders.at(-1)).toEqual([[field, 'asc'], ['id', 'asc']]);
  });
});

describe('lines whose default list view has a sort', () => {
  const listSort = [{ field: 'item', order: 'desc' }];
  it('come by it in the record:line_items panel, in one read, and by their position where people drag them', async () => {
    for (const [name, draw] of Object.entries(surfaces)) {
      const orders = await ordersAsked(draw, true, undefined, listSort);
      if (name === 'the record:line_items panel') expect(orders).toEqual([[['item', 'desc']]]);
      else expect(orders.at(-1)).toEqual([['position', 'asc'], ['id', 'asc']]);
      cleanup();
    }
  });
});

describe('the record:line_items panel', () => {
  /** The panel over a registry in `status`, and what it asked the lines in. */
  async function panel(status: 'loading' | 'ready', child: object, listed: object[] = []) {
    let landed = false;
    const find = vi.fn(async (_object: string, _query: { $orderby?: Record<string, string> }) => {
      return { data: [{ id: 'l1', invoice: 'i1', item: 'Bolt' }] };
    });
    const ds = { find, findOne: vi.fn(async () => ({ id: 'i1' })), getObjectSchema: vi.fn(async () => child), onMutation: () => () => {} };
    const tree = (now: typeof status) => {
      landed ||= now === 'ready';
      return (
        <MetadataCtx.Provider value={{
          apps: [], objects: landed ? listed : [], dashboards: [], reports: [], pages: [], loading: false, error: null,
          refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
          getTypeStatus: () => now,
        } as never}>
          {surfaces['the record:line_items panel'](ds as never)}
        </MetadataCtx.Provider>
      );
    };
    const view = render(tree(status));
    return {
      asked: () => find.mock.calls.map(([, { $orderby }]) => Object.entries($orderby ?? {})),
      becomes: (next: typeof status) => act(async () => { view.rerender(tree(next)); }),
    };
  }

  it('waits for the list views on the wire, so the lines come once and keep their order', async () => {
    const child = line(true);
    const { asked, becomes } = await panel('loading', child, [{ ...child, list: { sort: [{ field: 'item', order: 'desc' }] } }]);
    await act(async () => {});
    expect(asked()).toEqual([]);
    await becomes('ready');
    await waitFor(() => expect(asked()).toEqual([[['item', 'desc']]]));
    // Read again later, the registry still answers with what it holds.
    await becomes('loading');
    await becomes('ready');
    expect(asked()).toHaveLength(1);
  });

  it('loads the lines by their creation when the server refuses to sort by the position field', async () => {
    const child = line(true);
    const { asked } = await panel('ready', { ...child, fields: { ...child.fields, position: { type: 'formula', label: 'Position' } } });
    await waitFor(() => expect(asked()).toEqual([[['created_at', 'asc'], ['id', 'asc']]]));
  });
});

describe('the record:line_items panel with a `sort` of its own', () => {
  it('asks that order, and the line order for an empty one', async () => {
    const draw = surfaces['the record:line_items panel'];
    expect(await ordersAsked(draw, true, [{ field: 'item', order: 'desc' }])).toEqual([[['item', 'desc']]]);
    cleanup();
    expect(await ordersAsked(draw, true, [])).toEqual([[['position', 'asc'], ['id', 'asc']]]);
  });
});
