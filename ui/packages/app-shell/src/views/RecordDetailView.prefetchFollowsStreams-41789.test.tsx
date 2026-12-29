/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41789 — a pane step opens from the neighbour's prefetched page
 * even when a stream part of the page changes after the open.
 *
 * The history source of the 动态 stream (`timeline.fieldChanges`) is known
 * only once the object list naming `sys_audit_log` has loaded; on a slow link
 * that lands after the neighbours were prefetched. The step then asked a
 * different request than the one prefetched and read the page again. The
 * prefetch is keyed on the stream parts, so the neighbours are asked again
 * with the request their open sends, and the step asks nothing for its page.
 * The open's own payload is not asked again.
 *
 * Harness: `RecordDetailView.recordPagePayload-27627.test.tsx`'s (the real
 * adapter over a held transport, StrictMode), with the object list a prop the
 * test can grow.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
// The record page's expression provider loads this lazily; paid at collection, not inside a case.
import '@objectstack/formula/eval-permissions';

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
import { RecordDrawerUpcomingContext } from './recordDrawerStack';

const BASE = 'http://test.local';
const OBJECT = 'os_41789_contact';
const ACCOUNT = 'os_41789_account';
const CHILDREN = ['os_41789_task', 'os_41789_case', 'os_41789_deal', 'os_41789_event'];

const contactDef = {
  name: OBJECT,
  label: 'Contact',
  enable: { trackHistory: true },
  fields: {
    id: { label: 'Id', type: 'text' },
    name: { label: 'Name', type: 'text' },
    email: { label: 'Email', type: 'email' },
    account: { label: 'Account', type: 'lookup', reference: ACCOUNT },
  },
};
const accountDef = { name: ACCOUNT, label: 'Account', fields: { id: { label: 'Id', type: 'text' }, name: { label: 'Name', type: 'text' } } };
const childDef = (name: string) => ({
  name,
  label: name.replace('os_41789_', ''),
  fields: {
    id: { label: 'Id', type: 'text' },
    name: { label: 'Name', type: 'text' },
    status: { label: 'Status', type: 'text' },
    contact: { label: 'Contact', type: 'lookup', reference: OBJECT },
  },
});
const ALL = [contactDef, accountDef, ...CHILDREN.map(childDef)];
/** Each related list's total, distinct per child so a badge names its own. */
const TOTAL: Record<string, number> = { os_41789_task: 7, os_41789_case: 4, os_41789_deal: 9, os_41789_event: 2 };

interface Held { wave: number; method: string; path: string; body: any; released: boolean; release: () => void }

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });

/** The data lock the page payload answers when asked (objectstack#37773); set per test. */
let servedDataLock: Record<string, unknown> = { locked: false };

/** The page payload the route answers for `body`, for record `id`. */
function pageAnswer(id: string, body: any) {
  return {
    success: true,
    data: {
      object: OBJECT,
      id,
      record: { id, name: `Contact ${id}`, email: 'a@b.c', account: 'a1' },
      related: (body.related ?? []).map((r: any) => ({
        object: r.object,
        field: r.field,
        total: TOTAL[r.object] ?? 0,
        records: Array.from({ length: Math.min(r.top, TOTAL[r.object] ?? 0) }, (_, i) => ({ id: `${r.object}-${i}`, name: `${r.object} ${i}`, status: 'open' })),
      })),
      ...(body.fieldAccess ? { fieldAccess: { object: OBJECT, recordId: id, readable: ['name', 'email', 'account'], editable: ['name', 'email'], writable: true } } : {}),
      ...(body.explain ? { explain: Object.fromEntries(body.explain.map((op: string) => [op, { allowed: true, record: { recordId: id, visible: true } }])) } : {}),
      ...(body.approvals ? { approvals: { requests: [], lock: { locked: false } } } : {}),
      ...(body.dataLock ? { dataLock: servedDataLock } : {}),
    },
  };
}

const APP = 'demo';
const BUNDLE = `/api/v1/meta/app/${APP}/bundle`;

/** The bundle carries its per-caller validator, as the route serves a bundle it may be kept by. */
const BUNDLE_HEADERS = { ETag: 'W/"demo-bundle-1"', 'Cache-Control': 'private, no-cache' };

function answerFor(h: Held): unknown {
  if (h.path === BUNDLE) {
    const env = (type: string, item: { name: string }) => ({ type, name: item.name, item });
    return { app: env('app', { name: APP }), objects: ALL.map((o) => env('object', o)), views: [], pages: [], dashboards: [] };
  }
  const meta = /\/api\/v1\/meta\/object\/([^/?]+)/.exec(h.path);
  if (meta) return { success: true, data: ALL.find((o) => o.name === meta[1]) ?? null };
  const page = /\/api\/v1\/data\/[^/?]+\/([^/?]+)\/page$/.exec(h.path);
  if (page) return pageAnswer(page[1], h.body);
  // The data layer's lock door, asked only by a read with no payload behind it.
  if (/\/api\/v1\/data\/[^/?]+\/[^/?]+\/lock$/.test(h.path)) return { success: true, data: servedDataLock };
  // The record read of an adapter without the payload (`findOne`).
  const one = new RegExp(`/api/v1/data/${OBJECT}\\?.*\\["id","=","([^"]+)"\\]`).exec(h.path);
  if (one) return { success: true, data: { records: [{ id: one[1], name: `Contact ${one[1]}`, email: 'a@b.c', account: 'a1' }], total: 1 } };
  return { success: true, data: { records: [], total: 0 } };
}

function heldTransport() {
  const held: Held[] = [];
  const state = { wave: 1 };
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = decodeURIComponent(url.replace(BASE, ''));
    if (path.endsWith('/api/v1/discovery')) return Promise.resolve(json({ success: true, data: { capabilities: {}, routes: {} } }));
    return new Promise<Response>((resolve) => {
      const h: Held = {
        wave: state.wave, method, path,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        released: false,
        release: () => { if (h.released) return; h.released = true; resolve(json(answerFor(h), h.path === BUNDLE ? BUNDLE_HEADERS : {})); },
      };
      held.push(h);
    });
  });
  return { fetch, held, state };
}

async function idle() {
  await act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
}
async function runWaves(held: Held[], state: { wave: number }) {
  await idle();
  for (let round = 0; round < 12; round++) {
    const pending = held.filter((h) => !h.released);
    if (pending.length === 0) return;
    state.wave += 1;
    await act(async () => { for (const h of pending) h.release(); await new Promise((r) => setTimeout(r, 0)); });
    await idle();
  }
}

const isPage = (h: Held) => h.method === 'POST' && /\/api\/v1\/data\/[^/?]+\/[^/?]+\/page$/.test(h.path);

beforeEach(() => {
  cleanup();
  __clearRecordEditableCache();
  __resetRecordApprovalsStore();
  RelatedCountStore._reset();
  servedDataLock = { locked: false };
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const auditDef = { name: 'sys_audit_log', label: 'Audit log', fields: { id: { label: 'Id', type: 'text' } } };

async function boot() {
  const { fetch, held, state } = heldTransport();
  vi.stubGlobal('fetch', fetch);
  const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch, autoReconnect: false });
  await ds.connect();
  const view = (rec: string, upcoming: readonly string[], objects: readonly unknown[]) => (
    <React.StrictMode>
      <MemoryRouter initialEntries={[`/apps/demo/${OBJECT}/record/${rec}`]}>
        <MetadataCtx.Provider value={{
          objects, pages: [], loading: false, error: null,
          refresh: async () => {}, invalidate: () => {},
          ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
        } as never}>
          <RecordDrawerUpcomingContext.Provider value={upcoming.map((recordId) => ({ objectName: OBJECT, recordId }))}>
            <RecordDetailView dataSource={ds as never} objects={objects as never} onEdit={() => {}} objectNameOverride={OBJECT} recordIdOverride={rec} embedded />
          </RecordDrawerUpcomingContext.Provider>
        </MetadataCtx.Provider>
      </MemoryRouter>
    </React.StrictMode>
  );
  return { held, state, ds, view };
}

/** objectstack#41788 — the follow-up carries the stream parts (and the approvals); the first paint's request none. */
const isFollowUp = (h: Held) => isPage(h) && h.body?.approvals === true;
const recordOf = (h: Held) => h.path.split('/').slice(-2, -1)[0];
const pagesOf = (held: Held[]) => held.filter(isFollowUp).map((h) => `${recordOf(h)} fieldChanges=${h.body?.timeline?.fieldChanges}`);
/** The first paint's page requests, by record: they name no stream, so the history source moves none of them. */
const firstsOf = (held: Held[]) => held.filter((h) => isPage(h) && !isFollowUp(h)).map(recordOf);

describe('objectstack#41789 — the neighbour prefetch follows the page\'s stream parts', () => {
  it('the history source arriving after the open re-asks the neighbour, and the step to it asks nothing for its page', async () => {
    const { held, state, view } = await boot();
    const pane = render(view('c1', ['c2'], ALL));
    await runWaves(held, state);
    expect(pagesOf(held)).toEqual(['c1 fieldChanges=false', 'c2 fieldChanges=false']);
    expect(firstsOf(held)).toEqual(['c1', 'c2']);

    // The object list naming `sys_audit_log` lands: the history source is known.
    held.length = 0;
    const withAudit = [...ALL, auditDef];
    await act(async () => { pane.rerender(view('c1', ['c2'], withAudit)); });
    await runWaves(held, state);
    // The neighbour is asked again with the request its open sends; the open's own page is not.
    expect(pagesOf(held)).toEqual(['c2 fieldChanges=true']);
    expect(firstsOf(held)).toEqual([]);

    held.length = 0;
    await act(async () => { pane.rerender(view('c2', ['c1', 'c3'], withAudit)); });
    await runWaves(held, state);
    const asked = pagesOf(held);
    expect(asked).not.toContain('c2 fieldChanges=true');
    expect(asked.filter((p) => p.startsWith('c2 '))).toEqual([]);
    expect(firstsOf(held)).not.toContain('c2');
  });

  it('CONTROL: with the history source known at open, the neighbour is asked once and the step asks nothing for its page', async () => {
    const { held, state, view } = await boot();
    const withAudit = [...ALL, auditDef];
    const pane = render(view('c1', ['c2'], withAudit));
    await runWaves(held, state);
    expect(pagesOf(held)).toEqual(['c1 fieldChanges=true', 'c2 fieldChanges=true']);
    expect(firstsOf(held)).toEqual(['c1', 'c2']);
    held.length = 0;
    await act(async () => { pane.rerender(view('c2', ['c1', 'c3'], withAudit)); });
    await runWaves(held, state);
    expect(pagesOf(held).filter((p) => p.startsWith('c2 '))).toEqual([]);
    expect(firstsOf(held)).not.toContain('c2');
  });
});
