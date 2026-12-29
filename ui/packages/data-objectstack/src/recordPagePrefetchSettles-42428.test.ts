/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42428 — `prefetchRecordPage` answers when the read it asked has
 * settled, so a list that keeps one hover read on the wire knows when the next
 * may go. Through the REAL adapter and client over a held transport.
 *
 * Pins: it stays pending while the read is out and settles when it answers;
 * it settles (never rejects) on a failed read; a second ask for the same
 * arguments sends nothing and settles with the first; the open that follows
 * still takes the answer, with no second request.
 */
import { describe, it, expect, vi } from 'vitest';
import { ObjectStackAdapter } from './index';

const BASE = 'http://test.local';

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

const OBJECT = 'os_42428_lead';
const REQUEST = { expand: ['owner_id'], related: [] };
const pageReads = (held: HeldRequest[]) => held.filter((r) => r.method === 'POST' && r.path.endsWith('/page'));

/** Whether `promise` has settled by now. */
async function isSettled(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  void promise.then(() => { settled = true; }, () => { settled = true; });
  await drain();
  return settled;
}

describe('[#42428] prefetchRecordPage answers when its read settles', () => {
  it('pending while out, settled when answered; the open takes the answer with no second request', async () => {
    const { ds, held } = await heldAdapter();
    const asked = ds.prefetchRecordPage(OBJECT, 'L1', REQUEST);
    const again = ds.prefetchRecordPage(OBJECT, 'L1', REQUEST);
    await drain();
    expect(pageReads(held)).toHaveLength(1);
    expect(await isSettled(asked)).toBe(false);
    expect(await isSettled(again)).toBe(false);

    pageReads(held)[0].respond(200, { success: true, data: { record: { id: 'L1', name: 'L1' } } });
    expect(await isSettled(asked)).toBe(true);
    expect(await isSettled(again)).toBe(true);
    await expect(asked).resolves.toBeUndefined();

    await expect(ds.getRecordPage(OBJECT, 'L1', REQUEST)).resolves.toMatchObject({ record: { id: 'L1' } });
    expect(pageReads(held)).toHaveLength(1);
  });

  it('a failed read settles it without rejecting; the open sees the failure', async () => {
    const { ds, held } = await heldAdapter();
    const asked = ds.prefetchRecordPage(OBJECT, 'L2', REQUEST);
    await drain();
    pageReads(held)[0].respond(500, { success: false, error: { code: 'INTERNAL', message: 'boom' } });
    await expect(asked).resolves.toBeUndefined();
    await expect(ds.getRecordPage(OBJECT, 'L2', REQUEST)).rejects.toBeTruthy();
  });
});
