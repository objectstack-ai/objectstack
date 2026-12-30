/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47048 — a record page read ahead of its open is taken only while
 * it is fresh: 30 seconds, counted from the moment it answered. Somebody
 * else's write tells this adapter nothing, so an older answer is read again.
 *
 * Through the REAL adapter and client over a held transport, on a fake clock.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ObjectStackAdapter } from './index';
import { clearSharedDiscoveryCache } from './sharedDiscovery';

const FRESH_MS = 30_000;
const OBJECT = 'os_47048_product';
const REQUEST = { expand: ['owner_id'], related: [] };

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  clearSharedDiscoveryCache();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function heldAdapter() {
  /** The page reads sent, each `answer`ed with a price by the test. */
  const sent: Array<{ id: string; answer: (price: number) => void }> = [];
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const page = /\/([^/]+)\/page$/.exec(url);
    if (page) {
      const id = page[1];
      return new Promise<Response>((resolve) => {
        sent.push({ id, answer: (price) => resolve(json({ success: true, data: { record: { id, price } } })) });
      });
    }
    if (init?.method === 'PATCH' || init?.method === 'DELETE') {
      return Promise.resolve(json({ success: true, data: { id: 'P1', success: true } }));
    }
    return Promise.resolve(json({ success: true, data: { capabilities: {}, routes: {} } }));
  });
  const ds = new ObjectStackAdapter({ baseUrl: 'http://test.local', fetch, autoReconnect: false });
  await ds.connect();
  /** A page read ahead of its open, answered with `price`. */
  const readAhead = async (id: string, price: number) => {
    void ds.prefetchRecordPage(OBJECT, id, REQUEST);
    await pass(0);
    sent[sent.length - 1].answer(price);
    await pass(0);
  };
  /** Opens the record; `price` answers the read the open sends, if it sends one. */
  const open = async (id: string, price: number) => {
    const before = sent.length;
    const page = ds.getRecordPage(OBJECT, id, REQUEST);
    await pass(0);
    const asked = sent.length - before;
    if (asked) sent[sent.length - 1].answer(price);
    return { asked, price: ((await page)?.record as { price?: number } | undefined)?.price };
  };
  return { ds, sent, readAhead, open };
}

describe('[#47048] a record page read ahead is taken only while it is fresh', () => {
  it('an open reads the record again once the answer is as old as the limit', async () => {
    const { readAhead, open } = await heldAdapter();
    await readAhead('P1', 10);
    await pass(FRESH_MS);
    expect(await open('P1', 77)).toEqual({ asked: 1, price: 77 });
  });

  it('just before the limit the open takes the answer and sends nothing', async () => {
    const { sent, readAhead, open } = await heldAdapter();
    await readAhead('P1', 10);
    await pass(FRESH_MS - 1);
    expect(await open('P1', 77)).toEqual({ asked: 0, price: 10 });
    expect(sent).toHaveLength(1);
  });

  it('counts from the answer, not from the ask: a read slower than the limit is still taken', async () => {
    const { ds, sent, open } = await heldAdapter();
    void ds.prefetchRecordPage(OBJECT, 'P1', REQUEST);
    await pass(FRESH_MS + 10_000);
    const joined = ds.getRecordPage(OBJECT, 'P1', REQUEST);
    void ds.prefetchRecordPage(OBJECT, 'P2', REQUEST);
    await pass(FRESH_MS + 10_000);
    expect(sent.map((s) => s.id)).toEqual(['P1', 'P2']);
    sent[0].answer(10);
    sent[1].answer(20);
    await expect(joined).resolves.toMatchObject({ record: { price: 10 } });
    await pass(FRESH_MS - 1);
    expect(await open('P2', 77)).toEqual({ asked: 0, price: 20 });
  });

  it('a second hover past the limit reads ahead again, and the open takes that answer', async () => {
    const { sent, readAhead, open } = await heldAdapter();
    await readAhead('P1', 10);
    await pass(FRESH_MS);
    await readAhead('P1', 77);
    expect(sent).toHaveLength(2);
    expect(await open('P1', 0)).toEqual({ asked: 0, price: 77 });
  });

  it('answers past the limit are let go when another record is asked', async () => {
    const { ds, readAhead } = await heldAdapter();
    for (const id of ['P1', 'P2', 'P3']) await readAhead(id, 10);
    await pass(FRESH_MS);
    await readAhead('P4', 10);
    const { prefetchedRecordPages } = ds as unknown as { prefetchedRecordPages: Map<string, unknown> };
    expect(prefetchedRecordPages.size).toBe(1);
  });

  it.each([
    ['a save', (ds: ObjectStackAdapter) => ds.update(OBJECT, 'P1', { price: 77 })],
    ['a delete', (ds: ObjectStackAdapter) => ds.delete(OBJECT, 'P2')],
    ['a change of session or organization', async (ds: ObjectStackAdapter) => ds.clearCache()],
  ])('%s drops a fresh answer', async (_what, act) => {
    const { ds, readAhead, open } = await heldAdapter();
    await readAhead('P1', 10);
    await act(ds);
    expect(await open('P1', 77)).toEqual({ asked: 1, price: 77 });
  });

  it('nor does an open after a change of session join a read sent before it', async () => {
    const { ds, sent, open } = await heldAdapter();
    void ds.prefetchRecordPage(OBJECT, 'P1', REQUEST);
    await pass(0);
    ds.clearCache();
    expect(await open('P1', 77)).toEqual({ asked: 1, price: 77 });
    expect(sent).toHaveLength(2);
  });
});
