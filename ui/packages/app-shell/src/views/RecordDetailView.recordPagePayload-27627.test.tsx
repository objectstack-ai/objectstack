/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#27627 — a record open is ONE data request.
 *
 * Measured on origin/main with this file's own transport (the default record
 * page over four related lists, StrictMode, the real adapter): a cold open sent
 * 13 requests in two waves — the record, the approval list, two access
 * verdicts and four related definitions, then the approval lock and four
 * `top=1` count probes — and a warm open 9, also in two waves.
 *
 * The page now asks `POST /data/{object}/{id}/page` once, before any reader's
 * effect runs, and every reader takes its part from it. Pinned here: one page
 * request per open, no count probe, no separate verdict / field-access /
 * approval / lock / record read, one wave of data requests; the badges draw the
 * payload's totals; and the record a drawer step shows next is asked ahead, so stepping to it
 * asks nothing for the record it opens.
 *
 * objectstack#27524: the 动态 panel leads the page's right column in every
 * tier, so the stream is on screen at open. objectstack#28470: its sources —
 * the record's comment thread and its activity — are parts of the payload, and
 * the mention list waits for the composer's focus, so the open reads none of
 * them on its own; pinned below as an empty list of stream reads
 * (`RecordDetailView.recordOpenOneRequest-28470.test.tsx` pins the rest).
 *
 * objectstack#37773 — the record's data lock (ADR-0162 D9) is a part of the
 * same payload (`dataLock: true`): a closed record's header draws Edit greyed
 * with the closed sentence from that one answer, and the open asks no lock
 * door of its own (the last describe block below).
 *
 * objectstack#41788 — the read is two requests of the same route: the first
 * carries the record, its field projection and its data lock, which is all the
 * first paint waits on, and goes out alone in the first wave; the follow-up
 * carries every other part and goes out once the first answered. Pinned below
 * as the two page requests of one open (`pagesOf`), and in the last describe
 * block: the fields draw off the first answer while the follow-up is held, and
 * the header's Edit stays disabled, with its reason, until the verdicts in the
 * follow-up arrive — never offered, then withdrawn.
 *
 * And once the app's metadata bundle is in (`loadAppBundle`, on app entry), the
 * object definitions the blocks read come from it: a record open in a warm
 * session asks the page and no metadata at all, and a cold one adds at most
 * the one bundle request.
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

import { AdapterCtx, MetadataCtx } from '@object-ui/react';
import { RelatedCountStore } from '@object-ui/components';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { __clearRecordEditableCache } from '../../../plugin-detail/src/useRecordEditable';
import { __resetRecordApprovalsStore } from '../hooks/useRecordApprovals';
import { RecordDetailView } from './RecordDetailView';
// The loader's `import()` target, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import { RecordDrawerUpcomingContext } from './recordDrawerStack';
import { recordRouteFirstPaintRequestOf } from './recordPagePayload';

const BASE = 'http://test.local';
const OBJECT = 'os_27627_contact';
const ACCOUNT = 'os_27627_account';
const CHILDREN = ['os_27627_task', 'os_27627_case', 'os_27627_deal', 'os_27627_event'];

const contactDef = {
  name: OBJECT,
  label: 'Contact',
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
  label: name.replace('os_27627_', ''),
  fields: {
    id: { label: 'Id', type: 'text' },
    name: { label: 'Name', type: 'text' },
    status: { label: 'Status', type: 'text' },
    contact: { label: 'Contact', type: 'lookup', reference: OBJECT },
  },
});
const ALL = [contactDef, accountDef, ...CHILDREN.map(childDef)];
/** Each related list's total, distinct per child so a badge names its own. */
const TOTAL: Record<string, number> = { os_27627_task: 7, os_27627_case: 4, os_27627_deal: 9, os_27627_event: 2 };

interface Held { wave: number; method: string; path: string; body: any; released: boolean; release: () => void }

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });

/** The data lock the page payload answers when asked (objectstack#37773); set per test. */
let servedDataLock: Record<string, unknown> = { locked: false };
/** objectstack#41788 — each operation's verdict the payload answers; set per test. */
let servedAllowed: Record<string, boolean> = {};
/** objectstack#41788 — the approval part the payload answers; set per test. */
let servedApprovals: Record<string, unknown> = { requests: [], lock: { locked: false } };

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
      ...(body.explain ? { explain: Object.fromEntries(body.explain.map((op: string) => {
        const allowed = servedAllowed[op] ?? true;
        return [op, { allowed, object: OBJECT, operation: op, record: { recordId: id, visible: allowed } }];
      })) } : {}),
      ...(body.approvals ? { approvals: servedApprovals } : {}),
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
  // The record's own verdict read, asked only with no payload behind the page.
  if (h.path === '/api/v1/security/explain' && h.body?.recordId) {
    const allowed = servedAllowed[h.body.operation] ?? true;
    return { allowed, object: h.body.object, operation: h.body.operation, record: { recordId: h.body.recordId, visible: allowed } };
  }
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

const isMeta = (h: Held) => h.path.startsWith('/api/v1/meta/');
const isPage = (h: Held) => h.method === 'POST' && /\/api\/v1\/data\/[^/?]+\/[^/?]+\/page$/.test(h.path);
/** The 动态 stream's own reads (objectstack#27524), which the payload now answers (objectstack#28470). */
const STREAM_SOURCES = ['sys_comment', 'sys_activity', 'sys_user'];
const isStreamRead = (h: Held) => h.method === 'GET' && STREAM_SOURCES.some((o) => h.path.startsWith(`/api/v1/data/${o}?`));
/** A stream read as `<object> <record>`, or `<object>` for the mention list, which names no record. */
const streamRead = (h: Held) => {
  const object = /\/api\/v1\/data\/([^/?]+)\?/.exec(h.path)![1];
  const rec = new RegExp(`${OBJECT}:([^"]+)"|"record_id","=","([^"]+)"`).exec(h.path);
  return rec ? `${object} ${rec[1] ?? rec[2]}` : object;
};
const streamReads = (held: Held[]) => held.filter(isStreamRead).map(streamRead).sort();
const dataRequests = (held: Held[]) => held.filter((h) => !isMeta(h) && !isStreamRead(h));
/** objectstack#41788 — the follow-up asks the approvals; the first paint's request never does. */
const isFollowUp = (h: Held) => isPage(h) && h.body?.approvals === true;
/** The page requests, as `<record> first` / `<record> follow-up`, in the order they were sent. */
const pagesOf = (held: Held[]) => held.filter(isPage)
  .map((h) => `${/\/([^/]+)\/page$/.exec(h.path)![1]} ${isFollowUp(h) ? 'follow-up' : 'first'}`);
const PAGE = (rec: string) => `POST /api/v1/data/${OBJECT}/${rec}/page`;

beforeEach(() => {
  cleanup();
  __clearRecordEditableCache();
  __resetRecordApprovalsStore();
  RelatedCountStore._reset();
  servedDataLock = { locked: false };
  servedAllowed = {};
  servedApprovals = { requests: [], lock: { locked: false } };
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/**
 * `adapter`: mount the adapter as the console's `AdapterProvider` does, which is
 * what lets the approvals hook send reads of its own (the lock doors among
 * them), so a lock read the open sent would show up here.
 */
async function boot(options: { adapter?: boolean } = {}) {
  const { fetch, held, state } = heldTransport();
  vi.stubGlobal('fetch', fetch);
  const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch, autoReconnect: false });
  await ds.connect();
  const metadata = {
    objects: ALL, pages: [], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
  } as never;
  const page = (rec: string, upcoming: string | readonly string[] | null, embedded: boolean) => (
    <MemoryRouter initialEntries={[`/apps/demo/${OBJECT}/record/${rec}`]}>
      <MetadataCtx.Provider value={metadata}>
        <RecordDrawerUpcomingContext.Provider value={[upcoming ?? []].flat().map((recordId) => ({ objectName: OBJECT, recordId }))}>
          <RecordDetailView dataSource={ds as never} objects={ALL as never} onEdit={() => {}} objectNameOverride={OBJECT} recordIdOverride={rec} embedded={embedded} />
        </RecordDrawerUpcomingContext.Provider>
      </MetadataCtx.Provider>
    </MemoryRouter>
  );
  const view = (rec: string, upcoming: string | readonly string[] | null, embedded: boolean) => (
    <React.StrictMode>
      {options.adapter
        ? <AdapterCtx.Provider value={ds as never}>{page(rec, upcoming, embedded)}</AdapterCtx.Provider>
        : page(rec, upcoming, embedded)}
    </React.StrictMode>
  );
  const open = (rec: string, upcoming: string | readonly string[] | null = null, embedded = false) => {
    const mounted = render(view(rec, upcoming, embedded));
    // The pane swaps the record in place (`recordDrawerStack`'s level key):
    // a step or a row click re-renders the same view with the next id.
    const step = (next: string, nextUpcoming: string | readonly string[] | null = null) =>
      mounted.rerender(view(next, nextUpcoming, embedded));
    return Object.assign(mounted, { step });
  };
  return { held, state, open, ds };
}

describe('objectstack#27627 — one request opens a record page', () => {
  it('a cold open sends its first-paint page request alone, then one follow-up, no count probe and no separate part read', async () => {
    const { held, state, open } = await boot();
    open('c1');
    await runWaves(held, state);

    const data = dataRequests(held);
    expect(data.map((h) => `${h.method} ${h.path}`)).toEqual([PAGE('c1'), PAGE('c1')]);
    expect(pagesOf(held)).toEqual(['c1 first', 'c1 follow-up']);
    expect(held.filter((h) => /[?&](\$?top)=1\b/.test(h.path))).toEqual([]);
    // The first paint's request goes out in the first wave, the follow-up in
    // the next, once the first answered (objectstack#41788). With no app
    // entered there is no metadata bundle, so the object definitions the
    // blocks read (`/meta/object/…`) are read by name beside the first; with
    // one, see below.
    expect(data.map((h) => h.wave)).toEqual([1, 2]);

    // objectstack#41788 — the first request asks the record with its
    // `$expand`, its field projection and its data lock, and nothing else.
    const [first, page] = data;
    expect(first.body).toEqual({ expand: ['account'], related: [], fieldAccess: true, dataLock: true, readBasis: true });

    // The follow-up names what else the page draws: its four related lists,
    // the header's verdicts (the contact carries an owner, so Change Owner's
    // `transfer` verdict rides the same read, objectstack#35403) and the
    // approval state — no `$expand`, projection or lock, which the first asked.
    expect(page.body).not.toHaveProperty('expand');
    expect(page.body).not.toHaveProperty('fieldAccess');
    expect(page.body).not.toHaveProperty('dataLock');
    expect(page.body).not.toHaveProperty('readBasis');
    expect(page.body.related.map((r: any) => [r.object, r.field])).toEqual(
      expect.arrayContaining(CHILDREN.map((c) => [c, 'contact'])),
    );
    expect(page.body.related).toHaveLength(CHILDREN.length);
    // objectstack#41787 — the verdicts alone: the readers seeded from them
    // read the bottom line, never the trace.
    expect(page.body).toMatchObject({ explain: ['update', 'delete', 'transfer'], explainForm: 'verdict', approvals: true });

    // Every badge's total is the payload's.
    for (const c of CHILDREN) expect(RelatedCountStore.get(c, 'contact', 'c1')).toBe(TOTAL[c]);

    // The 动态 panel's sources are the payload's parts (objectstack#28470):
    // the open reads none of them on its own, nor the mention list. The
    // activity part asks the panel's rows; the count is the payload's
    // `timeline` part (objectstack#28737).
    expect(page.body).toMatchObject({ discussion: true, activity: { top: 5 }, timeline: { discussion: true, activity: true } });
    expect(streamReads(held)).toEqual([]);
  });

  it('a warm open of another record sends the same two page requests', async () => {
    const { held, state, open } = await boot();
    const first = open('c1');
    await runWaves(held, state);
    first.unmount();
    held.length = 0;
    state.wave = 1;
    open('c2');
    await runWaves(held, state);
    expect(dataRequests(held).map((h) => `${h.method} ${h.path}`)).toEqual([PAGE('c2'), PAGE('c2')]);
    expect(pagesOf(held)).toEqual(['c2 first', 'c2 follow-up']);
    expect(held.filter(isMeta)).toEqual([]);
    expect(streamReads(held)).toEqual([]);
  });

  it("asks the record a drawer step shows next ahead, so stepping to it sends nothing", async () => {
    const { held, state, open } = await boot();
    const first = open('c1', 'c2');
    await runWaves(held, state);
    // objectstack#41788 — the next record's two requests, asked once this
    // record's follow-up answered.
    expect(pagesOf(held)).toEqual(['c1 first', 'c1 follow-up', 'c2 first', 'c2 follow-up']);
    // Each of the neighbour's requests is the one its own open sends.
    const asked = held.filter(isPage).map((h) => JSON.stringify(h.body));
    expect(asked[2]).toBe(asked[0]);
    expect(asked[3]).toBe(asked[1]);
    first.unmount();
    held.length = 0;
    open('c2', 'c3');
    await runWaves(held, state);
    // The step's own pages are the prefetched answers; only the next record's are asked.
    expect(pagesOf(held)).toEqual(['c3 first', 'c3 follow-up']);
    expect(dataRequests(held).filter((h) => !isPage(h))).toEqual([]);
    // Nor its 动态 stream: the prefetched payload carries it (objectstack#28470).
    expect(streamReads(held)).toEqual([]);
  });
  // Merge resolution with objectstack#27056 (#27636): in a drawer, that card
  // warms the next record's related counts; the payload's prefetch carries
  // them, so only one of the two runs.
  const countProbesFor = (held: Held[], rec: string) =>
    held.filter((h) => h.method === 'GET' && CHILDREN.some((c) => h.path.startsWith(`/api/v1/data/${c}?`)) && h.path.includes(`"contact","=","${rec}"`));

  it('in a drawer, an adapter that answers the payload asks the next record once, as a page, and sends no count warm-up', async () => {
    const { held, state, open } = await boot();
    open('c1', 'c2', true);
    await runWaves(held, state);
    expect(pagesOf(held)).toEqual(['c1 first', 'c1 follow-up', 'c2 first', 'c2 follow-up']);
    expect(countProbesFor(held, 'c2')).toEqual([]);
  });

  // Record pane v4 (objectstack#27545): the split pane beside the list and the
  // drawer draw the same embedded view, now handed BOTH neighbours, and a step,
  // ↑ ↓ or a click on another row swaps the record in place (maximize only
  // restyles the pane). Each neighbour is asked once, as a page, and the swap
  // to either one sends nothing for the record it opens.
  it('in the v4 pane, both neighbours are asked ahead as pages, and an in-place step to either opens from that answer', async () => {
    const { held, state, open } = await boot();
    const pane = open('c2', ['c3', 'c1'], true);
    await runWaves(held, state);
    expect(pagesOf(held)).toEqual([
      'c2 first', 'c2 follow-up',
      'c3 first', 'c3 follow-up',
      'c1 first', 'c1 follow-up',
    ]);
    expect(countProbesFor(held, 'c3')).toEqual([]);
    expect(countProbesFor(held, 'c1')).toEqual([]);

    // ↑ to c1 (or a click on its row): its page is the prefetched answer. The
    // one neighbour asked is the record just left, whose answer the open took.
    held.length = 0;
    await act(async () => { pane.step('c1', ['c0', 'c2']); });
    await runWaves(held, state);
    expect(pagesOf(held)).toEqual(['c0 first', 'c0 follow-up', 'c2 first', 'c2 follow-up']);
    expect(dataRequests(held).filter((h) => !isPage(h))).toEqual([]);
    // The swapped-in record's 动态 stream comes with its prefetched page (objectstack#28470).
    expect(streamReads(held)).toEqual([]);
  });

  it('a cold session, entering the app as the record opens, adds one bundle request and no by-name metadata read', async () => {
    const { held, state, open, ds } = await boot();
    void ds.loadAppBundle(APP);
    open('c1');
    await runWaves(held, state);
    expect(held.filter(isMeta).map((h) => `${h.method} ${h.path}`)).toEqual([`GET ${BUNDLE}`]);
    expect(pagesOf(held)).toEqual(['c1 first', 'c1 follow-up']);
    // The bundle and the first paint's request go out in the first wave:
    // neither waits on the other, and the 动态 stream reads nothing of its own
    // (objectstack#28470). The follow-up waits on the first (objectstack#41788).
    expect(streamReads(held)).toEqual([]);
    expect(held.filter((h) => !isFollowUp(h)).every((h) => h.wave === 1)).toBe(true);
    expect(held.filter(isFollowUp).map((h) => h.wave)).toEqual([2]);
  });

  it('a warm session opens a record with one page request and zero metadata requests', async () => {
    const { held, state, open, ds } = await boot();
    // The app was entered earlier in the session; no record was opened yet,
    // so no object definition was ever read by name.
    const entered = ds.loadAppBundle(APP);
    await runWaves(held, state);
    await entered;
    held.length = 0;
    state.wave = 1;
    open('c1');
    await runWaves(held, state);
    expect(held.filter(isMeta)).toEqual([]);
    expect(dataRequests(held).map((h) => `${h.method} ${h.path}`)).toEqual([PAGE('c1'), PAGE('c1')]);
    expect(pagesOf(held)).toEqual(['c1 first', 'c1 follow-up']);
    // Nothing else goes out: the 动态 stream is the payload's (objectstack#28470).
    expect(streamReads(held)).toEqual([]);
  });

  it('in a drawer, an adapter without the payload keeps the count warm-up: each of the next record\'s counts is asked once', async () => {
    const { held, state, open, ds } = await boot();
    Object.assign(ds, { getRecordPage: undefined, prefetchRecordPage: undefined });
    open('c1', 'c2', true);
    await runWaves(held, state);
    expect(held.filter(isPage)).toEqual([]);
    const warm = countProbesFor(held, 'c2').map((h) => /\/api\/v1\/data\/([^/?]+)/.exec(h.path)![1]).sort();
    expect(warm).toEqual([...CHILDREN].sort());
  });
});

describe('objectstack#37773 — the record page reads its data lock off the one request', () => {
  const isLockRead = (h: Held) => h.method === 'GET' && /\/lock$/.test(h.path);
  const CLOSED_SENTENCE = "This record can't be changed or deleted in its current status.";

  function headerEdit(): HTMLButtonElement | null {
    const bar = document.querySelector('[role="toolbar"]');
    if (!bar) return null;
    return (Array.from(bar.querySelectorAll('button'))
      .find((b) => (b.textContent ?? '').trim().toLowerCase() === 'edit') as HTMLButtonElement | undefined) ?? null;
  }

  it('a closed record: the first page request asks the lock, no lock read, and Edit greyed with the closed sentence', async () => {
    servedDataLock = { locked: true, lockSource: 'record', lockReason: 'closed_state' };
    const { held, state, open } = await boot({ adapter: true });
    open('c1');
    await runWaves(held, state);

    expect(pagesOf(held)).toEqual(['c1 first', 'c1 follow-up']);
    // objectstack#41788 — the lock rides the first request, the approvals the follow-up.
    expect(dataRequests(held)[0].body).toMatchObject({ dataLock: true });
    expect(dataRequests(held)[1].body).toMatchObject({ approvals: true });
    expect(held.filter(isLockRead)).toEqual([]);

    const edit = headerEdit();
    expect(edit).not.toBeNull();
    expect(edit).toBeDisabled();
    const chip = document.querySelector('[data-testid="record-closed-lock"]');
    expect(chip?.getAttribute('title')).toBe(CLOSED_SENTENCE);
    expect(document.body.textContent).not.toMatch(/in approval/i);
  });

  it('CONTROL: an unlocked record opens with the same two requests and a live Edit', async () => {
    const { held, state, open } = await boot({ adapter: true });
    open('c1');
    await runWaves(held, state);
    expect(pagesOf(held)).toEqual(['c1 first', 'c1 follow-up']);
    expect(held.filter(isLockRead)).toEqual([]);
    expect(headerEdit()).not.toBeDisabled();
    expect(document.querySelector('[data-testid="record-closed-lock"]')).toBeNull();
  });

  it('ablation: with no payload behind the page, the hook reads the lock itself, and the detector sees that read', async () => {
    servedDataLock = { locked: true, lockSource: 'record', lockReason: 'closed_state' };
    const { held, state, open, ds } = await boot({ adapter: true });
    Object.assign(ds, { getRecordPage: undefined, prefetchRecordPage: undefined });
    open('c1');
    await runWaves(held, state);
    expect(held.filter(isLockRead).map((h) => h.path)).toEqual([`/api/v1/data/${OBJECT}/c1/lock`]);
    expect(headerEdit()).toBeDisabled();
  });
});

describe('objectstack#41788 — the fields paint off the first request; the header waits for its verdicts', () => {
  function headerEdit(): HTMLButtonElement | null {
    const bar = document.querySelector('[role="toolbar"]');
    if (!bar) return null;
    return (Array.from(bar.querySelectorAll('button'))
      .find((b) => (b.textContent ?? '').trim().toLowerCase() === 'edit') as HTMLButtonElement | undefined) ?? null;
  }
  /** The reason a disabled header button gives: its accessible description. */
  const reasonOf = (button: HTMLElement) => {
    const id = button.getAttribute('aria-describedby');
    return id ? document.getElementById(id)?.textContent ?? null : null;
  };
  const CHECKING = 'Checking whether this record can be edited…';

  /** Answer every request but the follow-up, wave after wave, until only it is left on the wire. */
  async function answerAllButFollowUp(held: Held[], state: { wave: number }) {
    await idle();
    for (let round = 0; round < 12; round++) {
      const pending = held.filter((h) => !h.released && !isFollowUp(h));
      if (pending.length === 0) return;
      state.wave += 1;
      await act(async () => { for (const h of pending) h.release(); await new Promise((r) => setTimeout(r, 0)); });
      await idle();
    }
  }

  /**
   * Every state the header's Edit is drawn in, in order, as DOM mutations
   * draw it: `live`, `off` (disabled) or `absent`. A live Edit drawn for one
   * commit and withdrawn in the next is in this list.
   */
  function watchEdit(): { states: string[]; stop: () => void } {
    const states: string[] = [];
    const read = () => {
      const edit = headerEdit();
      const now = !edit ? 'absent' : edit.disabled ? 'off' : 'live';
      if (states[states.length - 1] !== now) states.push(now);
    };
    const observer = new MutationObserver(read);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    read();
    return { states, stop: () => observer.disconnect() };
  }

  it('the record\'s fields draw off the first answer while the follow-up is still on the wire', async () => {
    const { held, state, open } = await boot({ adapter: true });
    open('c1');
    await answerAllButFollowUp(held, state);

    // The follow-up was sent once the first answered, and is held.
    expect(pagesOf(held)).toEqual(['c1 first', 'c1 follow-up']);
    expect(held.filter((h) => isFollowUp(h) && !h.released)).toHaveLength(1);
    // The first paint is the first answer's record.
    expect(document.body.textContent).toContain('a@b.c');
    expect(document.body.textContent).toContain('Contact c1');
    // No reader of a follow-up part asked for it on its own meanwhile.
    expect(dataRequests(held).filter((h) => !isPage(h))).toEqual([]);
    expect(streamReads(held)).toEqual([]);
  });

  it('Edit is drawn disabled, with its reason, until the verdicts arrive, then live', async () => {
    const { held, state, open } = await boot({ adapter: true });
    const watch = watchEdit();
    open('c1');
    await answerAllButFollowUp(held, state);

    const checking = headerEdit();
    expect(checking).not.toBeNull();
    expect(checking).toBeDisabled();
    expect(reasonOf(checking!)).toBe(CHECKING);

    await runWaves(held, state);
    watch.stop();
    expect(headerEdit()).not.toBeDisabled();
    expect(watch.states).toEqual(['absent', 'off', 'live']);
  });

  it('a refused update verdict: Edit is never drawn live — disabled while it is asked, then not drawn', async () => {
    servedAllowed = { update: false };
    const { held, state, open } = await boot({ adapter: true });
    const watch = watchEdit();
    open('c1');
    await answerAllButFollowUp(held, state);
    expect(headerEdit()).toBeDisabled();

    await runWaves(held, state);
    watch.stop();
    expect(headerEdit()).toBeNull();
    expect(watch.states).toEqual(['absent', 'off', 'absent']);
  });

  it('an approval that locks the record: Edit is never drawn live, though its verdict allows it', async () => {
    servedApprovals = {
      requests: [{ id: 'ar1', status: 'pending', object: OBJECT, record_id: 'c1', lock_record: true }],
      lock: { locked: true, lockSource: 'record' },
    };
    servedDataLock = { locked: true, lockSource: 'record', lockReason: 'approval' };
    const { held, state, open } = await boot({ adapter: true });
    const watch = watchEdit();
    open('c1');
    await runWaves(held, state);
    watch.stop();
    expect(watch.states).not.toContain('live');
    expect(headerEdit()).toBeNull();
  });

  it('ablation control: with no payload behind the page, Edit waits on its own verdict read the same way', async () => {
    servedAllowed = { update: false };
    const { held, state, open, ds } = await boot({ adapter: true });
    Object.assign(ds, { getRecordPage: undefined, prefetchRecordPage: undefined });
    const watch = watchEdit();
    open('c1');
    await runWaves(held, state);
    watch.stop();
    expect(watch.states).not.toContain('live');
  });
});

/**
 * objectstack#41788 — the record route starts the page's first request before
 * the page mounts (`useRecordRouteFirstPaint` in `AppContent`), through the
 * adapter's `prefetchRecordPage`, built by `recordRouteFirstPaintRequestOf`.
 * The page's own first request must be that request byte for byte, so the
 * adapter hands the route's answer to the page and one first request goes out.
 * The route builds it off the same definition, permission answer (none here:
 * no provider, so nothing is filtered) and adapter.
 */
describe('objectstack#41788 — the page joins the first request the record route started', () => {
  const NO_PERMISSION_ANSWER = { isLoaded: false, checkField: () => true };

  it('one first request on the wire: the route asked it before the page mounted, and the page took it', async () => {
    const { held, state, open, ds } = await boot();
    const request = recordRouteFirstPaintRequestOf({ objectName: OBJECT, objectDef: contactDef, perms: NO_PERMISSION_ANSWER, dataSource: ds });
    expect(request).toEqual({ expand: ['account'], related: [], fieldAccess: true, dataLock: true, readBasis: true });
    ds.prefetchRecordPage(OBJECT, 'c1', request!);
    await idle();
    expect(pagesOf(held)).toEqual(['c1 first']);

    open('c1');
    await runWaves(held, state);
    // The page's first request is the route's: no second one, and the follow-up
    // went out once it answered.
    expect(pagesOf(held)).toEqual(['c1 first', 'c1 follow-up']);
    expect(held.filter(isPage)[0].wave).toBe(1);
  });

  it('CONTROL: a route request that differs from the page’s by one key is not joined, so the page sends its own', async () => {
    const { held, state, open, ds } = await boot();
    const request = recordRouteFirstPaintRequestOf({ objectName: OBJECT, objectDef: contactDef, perms: NO_PERMISSION_ANSWER, dataSource: ds });
    ds.prefetchRecordPage(OBJECT, 'c1', { ...request!, expand: [] });
    open('c1');
    await runWaves(held, state);
    expect(pagesOf(held)).toEqual(['c1 first', 'c1 first', 'c1 follow-up']);
  });

  it('an approval request’s page, and an adapter without the prefetch door, are asked nothing by the route', async () => {
    const { ds } = await boot();
    expect(recordRouteFirstPaintRequestOf({ objectName: 'sys_approval_request', objectDef: contactDef, perms: NO_PERMISSION_ANSWER, dataSource: ds })).toBeNull();
    expect(recordRouteFirstPaintRequestOf({ objectName: OBJECT, objectDef: contactDef, perms: NO_PERMISSION_ANSWER, dataSource: { getRecordPage: () => null } })).toBeNull();
  });

  it('a field the caller may not read leaves the route’s expand as it leaves the page’s', async () => {
    const { ds } = await boot();
    const perms = { isLoaded: true, checkField: (_o: string, f: string) => f !== 'account' };
    expect(recordRouteFirstPaintRequestOf({ objectName: OBJECT, objectDef: contactDef, perms, dataSource: ds })).toEqual({ related: [], fieldAccess: true, dataLock: true, readBasis: true });
  });
});
