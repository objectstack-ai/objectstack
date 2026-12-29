/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42435 — a record page that opens on a related tab reads that
 * list once.
 *
 * Measured on staging `3ab071af` (director#1, comment 7890057505): one in-app
 * open of an account read its contacts twice — inside the follow-up `/page`
 * (`related: … top 3`, the compact rows every list was planned at) and as the
 * tab's own `GET /data/<child>?…&top=50`, whose 50-row window never matched
 * the 3-row seed.
 *
 * The follow-up now asks the list the page opens as a tab at the tab's window
 * (`RELATED_TAB_WINDOW`), and the tab's first window takes it from the seed.
 * Which tab: the address's `?related=`, else the tab the last open of the
 * object showed in the same face — a pinned page opens on its first tab
 * without the address naming it, and its follow-up goes out before the page
 * has laid out. Pinned below: no separate read of the tab's rows, the rows it
 * draws are the payload's, the other lists stay at the compact rows, and a
 * tab the reader opens after the open asks the page nothing again.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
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
import { _resetRecordPageShownTabs, askRecordPageFollowUp, openRecordPageTab, recordPageRelatedWithOpenTab, recordRouteFirstPaintRequestOf } from './recordPagePayload';

const BASE = 'http://test.local';
const OBJECT = 'os_42435_account';
const CHILDREN = ['os_42435_contact', 'os_42435_deal'];
const TAB = `${CHILDREN[0]}.account`;

const accountDef = {
  name: OBJECT,
  label: 'Account',
  fields: { id: { label: 'Id', type: 'text' }, name: { label: 'Name', type: 'text' } },
};
const childDef = (name: string) => ({
  name,
  label: name.replace('os_42435_', ''),
  fields: {
    id: { label: 'Id', type: 'text' },
    name: { label: 'Name', type: 'text' },
    account: { label: 'Account', type: 'lookup', reference: OBJECT },
  },
});
const ALL = [accountDef, ...CHILDREN.map(childDef)];
/** More rows than a compact card names, fewer than the tab's window. */
const TOTAL: Record<string, number> = { os_42435_contact: 7, os_42435_deal: 5 };

interface Req { method: string; path: string; body: any }

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

function pageAnswer(id: string, body: any) {
  return {
    success: true,
    data: {
      object: OBJECT,
      id,
      record: { id, name: `Account ${id}` },
      related: (body.related ?? []).map((r: any) => ({
        object: r.object,
        field: r.field,
        total: TOTAL[r.object] ?? 0,
        records: Array.from({ length: Math.min(r.top, TOTAL[r.object] ?? 0) }, (_, i) => ({ id: `${r.object}-${i}`, name: `${r.object} row ${i}`, account: id })),
      })),
      ...(body.fieldAccess ? { fieldAccess: { object: OBJECT, recordId: id, readable: ['name'], editable: ['name'], writable: true } } : {}),
      ...(body.explain ? { explain: Object.fromEntries(body.explain.map((op: string) => [op, { allowed: true, object: OBJECT, operation: op, record: { recordId: id, visible: true } }])) } : {}),
      ...(body.approvals ? { approvals: { requests: [], lock: { locked: false } } } : {}),
      ...(body.dataLock ? { dataLock: { locked: false } } : {}),
    },
  };
}

function answerFor(r: Req): unknown {
  const meta = /\/api\/v1\/meta\/object\/([^/?]+)/.exec(r.path);
  if (meta) return { success: true, data: ALL.find((o) => o.name === meta[1]) ?? null };
  const page = /\/api\/v1\/data\/[^/?]+\/([^/?]+)\/page$/.exec(r.path);
  if (page) return pageAnswer(page[1], r.body);
  const child = /\/api\/v1\/data\/(os_42435_[a-z]+)\?/.exec(r.path);
  if (child) {
    const n = TOTAL[child[1]] ?? 0;
    return { success: true, data: { records: Array.from({ length: n }, (_, i) => ({ id: `${child[1]}-${i}`, name: `${child[1]} own ${i}` })), total: n } };
  }
  return { success: true, data: { records: [], total: 0 } };
}

let requests: Req[] = [];
/** objectstack#42591 — while set, the first `/page` request (the record's) answers only when it settles. */
let firstPaintHeld: Promise<void> | null = null;

function transport() {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = decodeURIComponent(url.replace(BASE, ''));
    if (path.endsWith('/api/v1/discovery')) return json({ success: true, data: { capabilities: {}, routes: {} } });
    const r: Req = { method, path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined };
    requests.push(r);
    if (firstPaintHeld && isFirstPaint(r)) await firstPaintHeld;
    return json(answerFor(r));
  });
}

async function idle() {
  await act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); });
}

const isPage = (r: Req) => r.method === 'POST' && /\/page$/.test(r.path);
/** The open's first request: the record, without the follow-up's parts. */
const isFirstPaint = (r: Req) => isPage(r) && r.body?.approvals !== true;
const followUps = () => requests.filter((r) => isPage(r) && r.body?.approvals === true);
/** The child lists' own reads (`GET /data/<child>?…`), by child, with the rows they asked. */
const childReads = () => requests
  .filter((r) => r.method === 'GET' && /\/api\/v1\/data\/os_42435_[a-z]+\?/.test(r.path) && !/top=1\b/.test(r.path))
  .map((r) => /\/data\/([^?]+)\?/.exec(r.path)![1]);
const topsOf = (r: Req) => Object.fromEntries(r.body.related.map((l: any) => [l.object, l.top]));

let rootWidth = 1440;

beforeEach(() => {
  cleanup();
  requests = [];
  __clearRecordEditableCache();
  __resetRecordApprovalsStore();
  RelatedCountStore._reset();
  _resetRecordPageShownTabs();
  firstPaintHeld = null;
  rootWidth = 1440;
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 });
  const measure = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (!this.hasAttribute('data-record-page-root')) return measure.call(this);
    return { x: 0, y: 0, top: 0, left: 0, right: rootWidth, bottom: 800, width: rootWidth, height: 800, toJSON: () => ({}) } as DOMRect;
  });
  // objectstack#35890 — pinning reads the page content's own width.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => rootWidth);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function boot() {
  const fetch = transport();
  vi.stubGlobal('fetch', fetch);
  const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch, autoReconnect: false });
  await ds.connect();
  const metadata = {
    objects: ALL, pages: [], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
  } as never;
  const open = (rec: string, search = '', embedded = false) => render(
    <React.StrictMode>
      <MemoryRouter initialEntries={[`/apps/demo/${OBJECT}/record/${rec}${search}`]}>
        <MetadataCtx.Provider value={metadata}>
          <RecordDetailView dataSource={ds as never} objects={ALL as never} onEdit={() => {}} objectNameOverride={OBJECT} recordIdOverride={rec} embedded={embedded} />
        </MetadataCtx.Provider>
      </MemoryRouter>
    </React.StrictMode>,
  );
  return { open, ds };
}

const activeTab = (container: HTMLElement) =>
  container.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('data-record-tab')
  ?? container.querySelector('[role="tabpanel"][data-related-enlarged]')?.getAttribute('data-related-enlarged')
  ?? null;

describe('objectstack#42435 — the related tab a record page opens on is read once', () => {
  it('pinned: the next open of the object asks the first tab at the tab window and the tab reads nothing of its own', async () => {
    const { open } = await boot();
    // The first open of the object in this session, its record answered
    // before the page laid out: the follow-up has gone out before the page
    // shows a tab, so the tab still reads its own window (the limit named in
    // objectstack#42591's describe below).
    const first = open('a1');
    await idle();
    expect(activeTab(first.container)).toBe(TAB);
    expect(topsOf(followUps()[0])).toEqual({ os_42435_contact: 3, os_42435_deal: 3 });
    expect(childReads()).toEqual([CHILDREN[0]]);
    first.unmount();

    requests = [];
    RelatedCountStore._reset();
    const next = open('a2');
    await idle();
    expect(activeTab(next.container)).toBe(TAB);
    // The tab's list at the tab's window, every other list at a card's rows.
    expect(followUps()).toHaveLength(1);
    expect(topsOf(followUps()[0])).toEqual({ os_42435_contact: 50, os_42435_deal: 3 });
    // No separate read of the tab's first rows: one request fewer per open.
    expect(childReads()).toEqual([]);
    // The rows the tab draws are the payload's.
    const panel = next.container.querySelector(`[data-related-enlarged="${TAB}"]`)!;
    expect(panel.textContent).toContain('os_42435_contact row 6');
    expect(panel.textContent).not.toContain(`${CHILDREN[0]} own`);
    // The badge's count is the list's total either way.
    expect(RelatedCountStore.get(CHILDREN[0], 'account', 'a2')).toBe(TOTAL.os_42435_contact);
  });

  it('a tab the address names is asked at the tab window on the first open', async () => {
    rootWidth = 720; // not pinned (under 744 px): only the address opens a tab
    const { open } = await boot();
    const view = open('a1', `?related=${TAB}`);
    await idle();
    expect(activeTab(view.container)).toBe(TAB);
    expect(topsOf(followUps()[0])).toEqual({ os_42435_contact: 50, os_42435_deal: 3 });
    expect(childReads()).toEqual([]);
    expect(view.container.querySelector(`[data-related-enlarged="${TAB}"]`)!.textContent).toContain('os_42435_contact row 6');
  });

  it('a page that opens on its details asks every list at a card\'s rows, as before', async () => {
    rootWidth = 720;
    const { open } = await boot();
    open('a1');
    await idle();
    expect(topsOf(followUps()[0])).toEqual({ os_42435_contact: 3, os_42435_deal: 3 });
    open('a2');
    await idle();
    expect(topsOf(followUps()[1])).toEqual({ os_42435_contact: 3, os_42435_deal: 3 });
  });
});

describe('objectstack#42435 — recordPageRelatedWithOpenTab', () => {
  const list = (object: string, field: string, top = 3, filter?: unknown) => ({ object, field, top, ...(filter ? { filter } : {}) });
  it('asks the named list at the tab window and leaves the rest', () => {
    expect(recordPageRelatedWithOpenTab([list('a', 'p'), list('b', 'p')], 'a.p')).toEqual([list('a', 'p', 50), list('b', 'p')]);
  });
  it('leaves the plan when the tab names no list, several, or one asked at the window already', () => {
    const plan = [list('a', 'p'), list('b', 'p')];
    expect(recordPageRelatedWithOpenTab(plan, undefined)).toBe(plan);
    expect(recordPageRelatedWithOpenTab(plan, 'overview')).toBe(plan);
    const twice = [list('a', 'p', 3, ['x', '=', 1]), list('a', 'p', 3, ['x', '=', 2])];
    expect(recordPageRelatedWithOpenTab(twice, 'a.p')).toBe(twice);
    const wide = [list('a', 'p', 80)];
    expect(recordPageRelatedWithOpenTab(wide, 'a.p')).toBe(wide);
  });
});

describe('objectstack#42591 — the first open after a page load joins the follow-up when the page lays out first', () => {
  // A full reload of `/OBJ/record/ID`, and the first in-app open after the
  // list was loaded, open the object with nothing remembered: the page knows
  // the tab it opens on only once it has laid out. On staging it lays out
  // while the record is still out (director#1: the tab's own read at 203 ms,
  // the follow-up at 545 ms), so the follow-up, built when it goes out, asks
  // the laid-out tab's list at the tab's window and the tab joins it.

  async function opensOnTabWithoutOwnRead(view: { container: HTMLElement }, rec: string, release: () => void) {
    // Laid out on its first tab while the record is out: nothing read for it.
    expect(activeTab(view.container)).toBe(TAB);
    expect(followUps()).toHaveLength(0);
    expect(childReads()).toEqual([]);
    release();
    await idle();
    expect(followUps()).toHaveLength(1);
    expect(topsOf(followUps()[0])).toEqual({ os_42435_contact: 50, os_42435_deal: 3 });
    expect(childReads()).toEqual([]);
    // The tab still shows its rows: the follow-up's.
    const panel = view.container.querySelector(`[data-related-enlarged="${TAB}"]`)!;
    expect(panel.textContent).toContain('os_42435_contact row 6');
    expect(panel.textContent).not.toContain(`${CHILDREN[0]} own`);
    expect(RelatedCountStore.get(CHILDREN[0], 'account', rec)).toBe(TOTAL.os_42435_contact);
  }

  it('a full reload of the record page: the follow-up carries the tab the page laid out on', async () => {
    let release!: () => void;
    firstPaintHeld = new Promise<void>((done) => { release = done; });
    const { open } = await boot();
    const view = open('a1');
    await idle();
    await opensOnTabWithoutOwnRead(view, 'a1', release);
  });

  it('the first in-app open after a list load: the press asked the first request, still out when the page lays out', async () => {
    let release!: () => void;
    firstPaintHeld = new Promise<void>((done) => { release = done; });
    const { open, ds } = await boot();
    // The list's press (objectstack#42428) asks the route's first request.
    const request = recordRouteFirstPaintRequestOf({ objectName: OBJECT, objectDef: accountDef as never, perms: null, dataSource: ds });
    void ds.prefetchRecordPage(OBJECT, 'a1', request!);
    const view = open('a1');
    await idle();
    // The page joined the press's request: one first request in all.
    expect(requests.filter(isFirstPaint)).toHaveLength(1);
    await opensOnTabWithoutOwnRead(view, 'a1', release);
    expect(requests.filter(isFirstPaint)).toHaveLength(1);
  });

  it('the limit: a record that answered before the page laid out sends its follow-up first, and the tab reads its own window', async () => {
    const { open, ds } = await boot();
    const request = recordRouteFirstPaintRequestOf({ objectName: OBJECT, objectDef: accountDef as never, perms: null, dataSource: ds });
    await ds.prefetchRecordPage(OBJECT, 'a1', request!);
    const view = open('a1');
    await idle();
    expect(activeTab(view.container)).toBe(TAB);
    expect(topsOf(followUps()[0])).toEqual({ os_42435_contact: 3, os_42435_deal: 3 });
    expect(childReads()).toEqual([CHILDREN[0]]);
    expect(view.container.querySelector(`[data-related-enlarged="${TAB}"]`)!.textContent).toContain(`${CHILDREN[0]} own 6`);
  });
});

describe('objectstack#42591 — askRecordPageFollowUp', () => {
  const plan = {
    expand: [], explain: [], fieldAccess: false, approvals: true,
    related: [{ object: 'c', field: 'p', top: 3 }, { object: 'd', field: 'p', top: 3 }],
  };
  const answer = { object: 'a', id: 'r1', record: { id: 'r1' }, related: [] } as never;

  it('asks the tab laid out before the follow-up goes out at the tab window; one laid out after it changes nothing', async () => {
    let answerFirst!: (page: never) => void;
    const first = new Promise<never>((done) => { answerFirst = done; });
    const asked: Array<{ related: Array<{ top: number }> }> = [];
    const parts = askRecordPageFollowUp({ objectName: 'a', recordId: 'r1', plan, first, ask: async (request) => { asked.push(request as never); return answer; } });
    openRecordPageTab('a', 'r2', 'c.p'); // another record's tab: not this open's
    openRecordPageTab('a', 'r1', 'c.p');
    answerFirst(answer);
    await parts;
    expect(asked.map((r) => r.related.map((l) => l.top))).toEqual([[50, 3]]);
    openRecordPageTab('a', 'r1', 'd.p');
    expect(asked).toHaveLength(1);
  });

  it('asks nothing more for a record the first request answered no row for', async () => {
    const asked: unknown[] = [];
    const parts = askRecordPageFollowUp({ objectName: 'a', recordId: 'r1', plan, first: Promise.resolve(null), ask: async (request) => { asked.push(request); return answer; } });
    expect(await parts).toBeNull();
    expect(asked).toEqual([]);
  });
});
