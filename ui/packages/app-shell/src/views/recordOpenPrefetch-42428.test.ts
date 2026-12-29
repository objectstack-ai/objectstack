// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42428 — a list starts the record page's first request when a
 * pointer presses a record's link, or a mouse rests on it, before the click.
 *
 * Pins:
 *   (a) a press asks the route's own first request at once — through the REAL
 *       adapter over a held transport, one `/page` goes out, and the record
 *       route's ask and the page's read that follow send none; each ask also
 *       starts the route's metadata read (`warmRoute`);
 *   (b) a hover asks only after the dwell, and a mouse that leaves first asks
 *       nothing;
 *   (c) a sweep over many rows keeps at most one hover read on the wire; the
 *       newest row the mouse rests on waits, replacing older waiting rows, and
 *       is asked when the one out answers — not if the mouse left it;
 *   (e) the route's presence read the press starts names what the record
 *       route asks while its page list is pending (lookup targets, stream
 *       objects, the reaction object), and nothing before the definition is
 *       held;
 *   (d) the list's host value tells the prefetcher only of its own object's
 *       records it opens, and a list that opens nothing publishes no member.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import {
  createRecordOpenPrefetcher,
  RECORD_OPEN_HOVER_DWELL_MS,
  type RecordOpenPrefetchInputs,
} from './recordOpenPrefetch.js';
import { recordRouteFirstPaintRequestOf, recordPageFirstPaintRequestOf } from './recordPagePayload.js';
import { listRecordActionsValue } from './objectViewRecordLinks.js';
import { warmRecordRouteObjects } from '../console/appObjectScope.js';

const BASE = 'http://test.local';
const OBJECT = 'os_42428_account';
const DEF = { name: OBJECT, fields: { name: { type: 'text' }, owner: { type: 'lookup', reference: 'sys_user' } } };
const PERMS = { isLoaded: false, checkField: () => true };

interface HeldRequest {
  method: string;
  path: string;
  respond: (status: number, body: unknown) => void;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function heldAdapter() {
  const held: HeldRequest[] = [];
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.endsWith('/api/v1/discovery')) {
      return Promise.resolve(json(200, { success: true, data: { capabilities: {}, routes: {} } }));
    }
    return new Promise<Response>((resolve) => {
      held.push({ method, path: url.replace(BASE, ''), respond: (status, body) => resolve(json(status, body)) });
    });
  });
  const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch, autoReconnect: false });
  await ds.connect();
  return { ds, held };
}

async function drain() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

const pageReads = (held: HeldRequest[], id?: string) =>
  held.filter((r) => r.method === 'POST' && (id ? r.path.endsWith(`/${id}/page`) : r.path.endsWith('/page')));
const payload = (id: string) => ({ success: true, data: { record: { id, name: id } } });

/** A manual clock for the dwell timer. */
function manualTimers() {
  let next = 1;
  const pending = new Map<number, () => void>();
  return {
    set: (run: () => void) => {
      const id = next++;
      pending.set(id, run);
      return id;
    },
    clear: (id: unknown) => {
      pending.delete(id as number);
    },
    /** Fire every timer set so far. */
    fire() {
      const runs = [...pending.values()];
      pending.clear();
      for (const run of runs) run();
    },
    get count() {
      return pending.size;
    },
  };
}

/** A host double whose reads stay out until the test answers them. */
function heldHost() {
  const asks: Array<{ id: string; answer: () => void }> = [];
  const dataSource = {
    getRecordPage: vi.fn(),
    prefetchRecordPage: vi.fn((_object: string, id: string) =>
      new Promise<void>((resolve) => {
        asks.push({ id, answer: resolve });
      }),
    ),
  };
  return { dataSource, asks };
}

afterEach(() => vi.restoreAllMocks());

describe('[#42428] a press on a record link starts its page before the click', () => {
  it('(a) one /page for the press; the route ask and the page read join it', async () => {
    const { ds, held } = await heldAdapter();
    const inputs: RecordOpenPrefetchInputs = { dataSource: ds, objectName: OBJECT, objectDef: DEF, perms: PERMS };
    const prefetcher = createRecordOpenPrefetcher(() => inputs);

    prefetcher.anticipate('A1', 'press');
    await drain();
    expect(pageReads(held, 'A1')).toHaveLength(1);

    // The click navigates: the record route asks its first request
    // (`useRecordRouteFirstPaint`), then the page reads it (`getRecordPage`).
    const routeRequest = recordRouteFirstPaintRequestOf({ objectName: OBJECT, objectDef: DEF, perms: PERMS, dataSource: ds })!;
    expect(routeRequest).not.toBeNull();
    ds.prefetchRecordPage(OBJECT, 'A1', routeRequest);
    const pageRead = ds.getRecordPage(OBJECT, 'A1', routeRequest);
    await drain();
    expect(pageReads(held)).toHaveLength(1);

    pageReads(held, 'A1')[0].respond(200, payload('A1'));
    await expect(pageRead).resolves.toMatchObject({ record: { id: 'A1' } });
    expect(pageReads(held)).toHaveLength(1);
  });

  it('(a) the press asks the request the page itself sends, byte for byte', () => {
    const { dataSource } = heldHost();
    const prefetcher = createRecordOpenPrefetcher(() => ({ dataSource, objectName: OBJECT, objectDef: DEF, perms: PERMS }));
    prefetcher.anticipate('A1', 'press');
    expect(dataSource.prefetchRecordPage).toHaveBeenCalledTimes(1);
    const [object, id, request] = dataSource.prefetchRecordPage.mock.calls[0] as unknown as [string, string, unknown];
    expect([object, id]).toEqual([OBJECT, 'A1']);
    expect(request).toEqual(
      recordPageFirstPaintRequestOf({ expand: ['owner'], related: [], explain: [], fieldAccess: false, approvals: false, dataLock: true, readBasis: true }),
    );
  });

  it('(a) each ask also starts the route\'s metadata read; a resting mouse that left starts nothing', () => {
    const { dataSource } = heldHost();
    const warmRoute = vi.fn();
    const timers = manualTimers();
    const prefetcher = createRecordOpenPrefetcher(() => ({ dataSource, objectName: OBJECT, objectDef: DEF, perms: PERMS, warmRoute }), timers);
    prefetcher.anticipate('A1', 'hover');
    prefetcher.anticipate('A1', 'leave');
    timers.fire();
    expect(warmRoute).not.toHaveBeenCalled();
    prefetcher.anticipate('A1', 'press');
    expect(warmRoute).toHaveBeenCalledTimes(1);
    prefetcher.anticipate('A2', 'hover');
    timers.fire();
    expect(warmRoute).toHaveBeenCalledTimes(2);
  });

  it('(a) CONTROL: an adapter without the page doors is asked nothing', () => {
    const dataSource = { prefetchRecordPage: vi.fn() };
    const prefetcher = createRecordOpenPrefetcher(() => ({ dataSource, objectName: OBJECT, objectDef: DEF, perms: PERMS }));
    prefetcher.anticipate('A1', 'press');
    expect(dataSource.prefetchRecordPage).not.toHaveBeenCalled();
  });
});

describe('[#42428] hovers keep one read on the wire', () => {
  it('(b) a hover asks after the dwell; a mouse that leaves first asks nothing', () => {
    const { dataSource } = heldHost();
    const timers = manualTimers();
    const prefetcher = createRecordOpenPrefetcher(() => ({ dataSource, objectName: OBJECT, objectDef: DEF, perms: PERMS }), timers);

    prefetcher.anticipate('A1', 'hover');
    prefetcher.anticipate('A1', 'leave');
    timers.fire();
    expect(dataSource.prefetchRecordPage).not.toHaveBeenCalled();

    prefetcher.anticipate('A2', 'hover');
    expect(dataSource.prefetchRecordPage).not.toHaveBeenCalled();
    timers.fire();
    expect(dataSource.prefetchRecordPage).toHaveBeenCalledTimes(1);
    expect(dataSource.prefetchRecordPage.mock.calls[0][1]).toBe('A2');
    expect(RECORD_OPEN_HOVER_DWELL_MS).toBe(150);
  });

  it('(b) the dwell is real time: nothing before 150 ms, the read at it', () => {
    vi.useFakeTimers();
    try {
      const { dataSource } = heldHost();
      const prefetcher = createRecordOpenPrefetcher(() => ({ dataSource, objectName: OBJECT, objectDef: DEF, perms: PERMS }));
      prefetcher.anticipate('A1', 'hover');
      vi.advanceTimersByTime(RECORD_OPEN_HOVER_DWELL_MS - 1);
      expect(dataSource.prefetchRecordPage).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(dataSource.prefetchRecordPage).toHaveBeenCalledTimes(1);
      prefetcher.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('(c) a sweep over many rows: one read out, the newest resting row waits and goes next', async () => {
    const { dataSource, asks } = heldHost();
    const timers = manualTimers();
    const prefetcher = createRecordOpenPrefetcher(() => ({ dataSource, objectName: OBJECT, objectDef: DEF, perms: PERMS }), timers);

    // The first row the mouse rests on goes out.
    prefetcher.anticipate('R0', 'hover');
    timers.fire();
    expect(asks.map((a) => a.id)).toEqual(['R0']);

    // It sweeps on, resting on each of 10 rows in turn while R0 is out.
    for (let i = 1; i <= 10; i++) {
      prefetcher.anticipate(`R${i - 1}`, 'leave');
      prefetcher.anticipate(`R${i}`, 'hover');
      timers.fire();
    }
    expect(asks.map((a) => a.id)).toEqual(['R0']);

    // R0 answers: only the row the mouse rests on now (R10) goes out.
    asks[0].answer();
    await drain();
    expect(asks.map((a) => a.id)).toEqual(['R0', 'R10']);
  });

  it('(c) a waiting row the mouse has left is not asked when the read out answers', async () => {
    const { dataSource, asks } = heldHost();
    const timers = manualTimers();
    const prefetcher = createRecordOpenPrefetcher(() => ({ dataSource, objectName: OBJECT, objectDef: DEF, perms: PERMS }), timers);

    prefetcher.anticipate('R0', 'hover');
    timers.fire();
    prefetcher.anticipate('R0', 'leave');
    prefetcher.anticipate('R1', 'hover');
    timers.fire();
    prefetcher.anticipate('R1', 'leave');
    asks[0].answer();
    await drain();
    expect(asks.map((a) => a.id)).toEqual(['R0']);
  });

  it('(c) a press is never held back by a hover read out', () => {
    const { dataSource, asks } = heldHost();
    const timers = manualTimers();
    const prefetcher = createRecordOpenPrefetcher(() => ({ dataSource, objectName: OBJECT, objectDef: DEF, perms: PERMS }), timers);
    prefetcher.anticipate('R0', 'hover');
    timers.fire();
    prefetcher.anticipate('R1', 'press');
    expect(asks.map((a) => a.id)).toEqual(['R0', 'R1']);
  });

  it('(c) dispose drops the dwell timer and asks nothing after', () => {
    const { dataSource } = heldHost();
    const timers = manualTimers();
    const prefetcher = createRecordOpenPrefetcher(() => ({ dataSource, objectName: OBJECT, objectDef: DEF, perms: PERMS }), timers);
    prefetcher.anticipate('R0', 'hover');
    prefetcher.dispose();
    expect(timers.count).toBe(0);
    prefetcher.anticipate('R1', 'press');
    expect(dataSource.prefetchRecordPage).not.toHaveBeenCalled();
  });
});

describe('[#42428] the list host value', () => {
  const pathname = () => '/apps/crm/os_42428_account';

  it('(d) tells its own object\'s records, and nothing for another object or an empty id', () => {
    const anticipate = vi.fn();
    const value = listRecordActionsValue(OBJECT, vi.fn(), pathname, undefined, anticipate);
    value.anticipateRecordOpen!(OBJECT, 7, 'press');
    value.anticipateRecordOpen!('sys_user', 'u1', 'press');
    value.anticipateRecordOpen!(OBJECT, '', 'hover');
    expect(anticipate.mock.calls).toEqual([['7', 'press']]);
  });

  it('(d) a list that opens nothing publishes no member', () => {
    const value = listRecordActionsValue(OBJECT, vi.fn(), pathname);
    expect(value.anticipateRecordOpen).toBeUndefined();
  });
});

describe('[#42428] the record route\'s presence read, started by the list', () => {
  const scopeDouble = (held: unknown[]) => {
    const calls: unknown[] = [];
    const read = (scope: unknown) => {
      calls.push(scope);
      return { objects: held, served: held, settled: true } as any;
    };
    return { read, calls };
  };

  it('(e) asks lookup targets, the audit log of a tracked object and the reaction object in one batched read', () => {
    const def = { name: OBJECT, enable: { trackHistory: true }, fields: { owner: { type: 'lookup', reference: 'sys_user' } } };
    const { read, calls } = scopeDouble([def]);
    warmRecordRouteObjects(read as any, OBJECT);
    expect(calls).toEqual([
      { names: [OBJECT] },
      { names: ['sys_user', 'sys_audit_log', 'sys_comment_reaction'], views: false, batch: true },
    ]);
  });

  it('(e) asks nothing more while the scope does not hold the definition', () => {
    const { read, calls } = scopeDouble([]);
    warmRecordRouteObjects(read as any, OBJECT);
    expect(calls).toEqual([{ names: [OBJECT] }]);
    warmRecordRouteObjects(undefined, OBJECT);
    expect(calls).toHaveLength(1);
  });
});
