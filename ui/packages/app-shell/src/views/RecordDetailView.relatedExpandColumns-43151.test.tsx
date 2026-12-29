/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43151 — a related list that names its columns asks, in the record
 * page's follow-up, the lookups those columns draw and no other, and the page
 * reads no name for the lookups it left out. Through the real adapter under
 * StrictMode, on a page the console composes and on one an author wrote.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, waitFor, type RenderResult } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(),
    warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));

import { MetadataCtx } from '@object-ui/react';
import { RelatedCountStore } from '@object-ui/components';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { __clearRecordEditableCache } from '../../../plugin-detail/src/useRecordEditable';
import { __resetRecordApprovalsStore } from '../hooks/useRecordApprovals';
import { RecordDetailView } from './RecordDetailView';
// The loader's `import()` target, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

const BASE = 'http://test.local';
const ORDER = 'os_43151_order';
const LINE = 'os_43151_line';
const TARGETS = ['os_43151_product', 'os_43151_warehouse', 'os_43151_carrier'];

const text = (label: string) => ({ label, type: 'text' });
const target = (name: string) => ({ name, label: name, nameField: 'name', fields: { id: text('Id'), name: text('Name') } });
const lineDef = {
  name: LINE,
  label: 'Line',
  nameField: 'name',
  fields: {
    id: text('Id'),
    name: text('Name'),
    order: { label: 'Order', type: 'lookup', reference: ORDER },
    product: { label: 'Product', type: 'lookup', reference: TARGETS[0] },
    warehouse: { label: 'Warehouse', type: 'lookup', reference: TARGETS[1] },
    carrier: { label: 'Carrier', type: 'lookup', reference: TARGETS[2] },
  },
};
const orderDef = (columns?: string[]) => ({
  name: ORDER,
  label: 'Order',
  nameField: 'name',
  fields: { id: text('Id'), name: text('Name') },
  ...(columns ? { relatedLists: [{ list: LINE, columns }] } : {}),
});
const authoredPage = (columns: string[]) => ({
  name: 'os_43151_order_page',
  label: 'Order',
  type: 'record',
  object: ORDER,
  kind: 'full',
  template: 'default',
  isDefault: true,
  regions: [{
    name: 'main',
    width: 'large',
    components: [{ type: 'record:related_list', id: 'lines', properties: { objectName: LINE, relationshipField: 'order', columns, limit: 10 } }],
  }],
});

interface Sent { method: string; path: string; body: any }

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

/** The whole row, as the route answers it: an asked lookup is its record, any other its bare id. */
const lineRow = (expand: readonly string[] = []) => ({
  id: 'l1',
  name: 'First line',
  order: 'o1',
  ...Object.fromEntries(['product', 'warehouse', 'carrier'].map((f) => [f, expand.includes(f) ? { id: `${f}-1`, name: `The ${f}` } : `${f}-1`])),
});

function answerFor(h: Sent): unknown {
  if (isPage(h)) {
    return {
      success: true,
      data: {
        object: ORDER,
        id: 'o1',
        record: { id: 'o1', name: 'Order one' },
        related: (h.body.related ?? []).map((r: any) => ({ object: r.object, field: r.field, total: 1, records: [lineRow(r.expand)] })),
        ...(h.body.explain ? { explain: Object.fromEntries(h.body.explain.map((op: string) => [op, { allowed: true, record: { recordId: 'o1', visible: true } }])) } : {}),
        ...(h.body.approvals ? { approvals: { requests: [], lock: { locked: false } } } : {}),
      },
    };
  }
  if (h.path.startsWith(`/api/v1/data/${LINE}?`)) {
    const expand = new URLSearchParams(h.path.slice(h.path.indexOf('?'))).get('populate')?.split(',');
    return { success: true, data: { records: [lineRow(expand)], total: 1 } };
  }
  return { success: true, data: { records: [], total: 0 } };
}

function answeringTransport() {
  const sent: Sent[] = [];
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = decodeURIComponent(url.replace(BASE, ''));
    if (path.endsWith('/api/v1/discovery')) return Promise.resolve(json({ success: true, data: { capabilities: {}, routes: {} } }));
    const request: Sent = { method, path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined };
    sent.push(request);
    return Promise.resolve(json(answerFor(request)));
  });
  return { fetch, sent };
}

const isPage = (h: Sent) => h.method === 'POST' && h.path === `/api/v1/data/${ORDER}/o1/page`;
/** The follow-up's lookups for the lines, `undefined` where it names none. */
const askedOf = (sent: Sent[]) => sent.filter(isPage).flatMap((h) => h.body.related ?? []).map((r: any) => [r.object, r.expand]);
/** The reads of the objects the lines point at: a name the payload did not carry. */
const nameReads = (sent: Sent[]) => sent.filter((h) => TARGETS.some((t) => h.path.startsWith(`/api/v1/data/${t}`))).map((h) => h.path);

/** The rows are on screen, and every effect that commit started has run: a name read would be in `sent` by now. */
async function drawn(view: RenderResult, ...texts: string[]) {
  await waitFor(() => { for (const t of texts) expect(view.container.textContent).toContain(t); });
  await act(async () => {});
}

async function open(order: ReturnType<typeof orderDef>, pages: unknown[] = [], search = '') {
  const { fetch, sent } = answeringTransport();
  vi.stubGlobal('fetch', fetch);
  const objects = [order, lineDef, ...TARGETS.map(target)];
  const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch, autoReconnect: false });
  await ds.connect();
  (ds as unknown as { getObjectSchema: (n: string) => Promise<unknown> }).getObjectSchema = async (n: string) =>
    objects.find((o) => o.name === n) ?? null;
  const metadata = {
    objects, pages, loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType: async () => pages, getItem: async () => null, getItemsByType: () => pages,
  } as never;
  const view = render(
    <React.StrictMode>
      <MemoryRouter initialEntries={[`/apps/demo/${ORDER}/record/o1${search}`]}>
        <MetadataCtx.Provider value={metadata}>
          <RecordDetailView dataSource={ds as never} objects={objects as never} onEdit={() => {}} objectNameOverride={ORDER} recordIdOverride="o1" />
        </MetadataCtx.Provider>
      </MemoryRouter>
    </React.StrictMode>,
  );
  return { sent, view };
}

beforeEach(() => {
  cleanup();
  __clearRecordEditableCache();
  __resetRecordApprovalsStore();
  RelatedCountStore._reset();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  window.localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear(); });

describe('objectstack#43151 — the follow-up asks the lookups a related list draws', () => {
  it('a list whose columns are declared asks those lookups, and no name is read for the others', async () => {
    // Opened on the list's tab, which takes its rows from the follow-up.
    const { sent, view } = await open(orderDef(['name', 'product']), [], `?related=${LINE}.order`);
    await drawn(view, 'First line', 'The product');
    expect(askedOf(sent)).toEqual([[LINE, ['product']]]);
    expect(sent.filter((h) => h.path.startsWith(`/api/v1/data/${LINE}?`))).toEqual([]);
    expect(nameReads(sent)).toEqual([]);
  });

  it('a list on an authored page asks the lookups among its columns', async () => {
    const { sent, view } = await open(orderDef(), [authoredPage(['name', 'warehouse'])]);
    await drawn(view, 'First line', 'The warehouse');
    expect(askedOf(sent)).toEqual([[LINE, ['warehouse']]]);
    expect(nameReads(sent)).toEqual([]);
  });

  it('a list with no declared column asks every lookup, as before', async () => {
    const { sent, view } = await open(orderDef(), [], `?related=${LINE}.order`);
    await drawn(view, 'First line', 'The product', 'The warehouse', 'The carrier');
    expect(askedOf(sent)).toEqual([[LINE, ['product', 'warehouse', 'carrier']]]);
    expect(nameReads(sent)).toEqual([]);
  });
});
