/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46624 — a record page asks for the record's lines in one order,
 * wherever they are drawn. A record route reads its objects by name and leaves
 * the object registry unread, so the blocks written on a page read the sort of
 * the lines' default list view off the page's own objects, from their first
 * read on, and a registry that loads later moves nothing.
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
// The page loads it on demand: paid here, outside any case's timeout.
import '@objectstack/formula/eval-permissions';
import { MetadataCtx, SchemaRendererProvider } from '@object-ui/react';
import { RelatedCountStore } from '@object-ui/components';
import '@object-ui/plugin-form';
import { RecordDetailView } from './RecordDetailView';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

// The page's own probes (access verdicts): answered empty for the whole file.
vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));

const PARENT = { name: 'sales_order', label: 'Order', fields: { name: { type: 'text', label: 'Name' } } };
const LINE = {
  name: 'order_line',
  label: 'Line',
  fields: {
    product: { type: 'text', label: 'Product' },
    position: { type: 'number', label: 'Position' },
    created_at: { type: 'datetime', label: 'Created At' },
    order: { type: 'master_detail', reference: 'sales_order', label: 'Order' },
  },
};
/** The lines as the page is handed them: the default list view merged in, which a read of the definition leaves out. */
const LISTED = { ...LINE, list: { sort: [{ field: 'product', order: 'desc' }] } };
const OBJECTS = [PARENT, LISTED];

const RELATED = { type: 'record:related_list', properties: { objectName: 'order_line', relationshipField: 'order', columns: ['product'] } };
const LINES = { type: 'record:line_items', properties: { childObject: 'order_line', relationshipField: 'order', columns: [{ name: 'product', label: 'Product', type: 'text' }] } };
const pageOf = (...components: unknown[]) => ({
  name: 'order_page', type: 'record', object: 'sales_order', isDefault: true, kind: 'full',
  regions: [{ name: 'main', components }],
});

type Asked = { $orderby?: Record<string, string> | Array<{ field: string; order: string }>; $top?: number };
const entriesOf = ({ $orderby }: Asked) => (
  Array.isArray($orderby) ? $orderby.map(({ field, order }) => [field, order]) : Object.entries($orderby ?? {})
);

async function open(page: unknown, payload = false) {
  const find = vi.fn(async (object: string, _query: Asked) => (
    { data: object === 'order_line' ? [{ id: 'l1', product: 'Anvil', position: 1, order: 'o1' }] : [], total: object === 'order_line' ? 1 : 0 }
  ));
  const getRecordPage = vi.fn(async (_object: string, id: string, _request: { related?: Array<{ object: string; sort?: unknown }> }) => (
    { object: 'sales_order', id, record: { id, name: 'SO-1' }, related: [] }
  ));
  const dataSource = {
    find, findOne: vi.fn(async (_object: string, id: string) => ({ id, name: 'SO-1' })),
    getObjectSchema: vi.fn(async (name: string) => (name === 'order_line' ? LINE : PARENT)),
    create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    ...(payload ? { getRecordPage } : {}),
  };
  const registryRead = vi.fn();
  /** The registry as a record route leaves it: `idle`, and a read of its list would start it. */
  const metadata = (status: 'idle' | 'loading' | 'ready') => ({
    get objects() { if (status !== 'ready') registryRead(); return status === 'ready' ? OBJECTS : []; },
    pages: page ? [page] : [], apps: [], dashboards: [], reports: [], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
    getTypeStatus: (type: string) => (type === 'object' ? status : 'ready'),
  });
  const tree = (status: Parameters<typeof metadata>[0]) => (
    <MemoryRouter initialEntries={['/apps/demo/sales_order/record/o1']}>
      <MetadataCtx.Provider value={metadata(status) as never}>
        <SchemaRendererProvider dataSource={dataSource as never}>
          <RecordDetailView dataSource={dataSource as never} objects={OBJECTS} onEdit={() => {}} objectNameOverride="sales_order" recordIdOverride="o1" />
        </SchemaRendererProvider>
      </MetadataCtx.Provider>
    </MemoryRouter>
  );
  const view = render(tree('idle'));
  return {
    view, getRecordPage, registryRead,
    /** Every order the lines' rows were asked in; a count probe carries none. */
    orders: () => find.mock.calls.filter(([object, query]) => object === 'order_line' && query?.$top !== 1).map(([, query]) => entriesOf(query)),
    registry: (status: Parameters<typeof metadata>[0]) => act(async () => { view.rerender(tree(status)); }),
  };
}

beforeEach(() => {
  RelatedCountStore._reset();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
});
afterEach(() => cleanup());

describe('the order a record page asks the record\'s lines in (objectstack#46624)', () => {
  it.each([['record:related_list', RELATED], ['record:line_items', LINES]])(
    'is the sort of their default list view in a %s written on the page, from its first read on',
    async (_type, block) => {
      const { view, orders, registry, registryRead } = await open(pageOf(block));
      await waitFor(() => expect([view.container.textContent, ...[...view.container.querySelectorAll('input')].map((input) => input.value)].join()).toContain('Anvil'));
      expect(orders()).toEqual([[['product', 'desc']]]);
      expect(registryRead).not.toHaveBeenCalled();
      // A row action or an open drawer loads the registry under the page.
      await registry('loading');
      await registry('ready');
      expect(orders()).toEqual([[['product', 'desc']]]);
    },
  );

  it('is asked in the page\'s one request, for a list written on the page and for a derived one', async () => {
    for (const page of [pageOf(RELATED), null]) {
      const { getRecordPage } = await open(page, true);
      const asked = () => getRecordPage.mock.calls.flatMap(([, , request]) => request.related ?? []).filter(({ object }) => object === 'order_line');
      await waitFor(() => expect(asked().length).toBeGreaterThan(0));
      for (const { sort } of asked()) expect(sort).toEqual(LISTED.list.sort);
      cleanup();
      RelatedCountStore._reset();
    }
  });
});
