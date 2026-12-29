/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40029 — `MetadataClient.listResponse` loads the spec schemas
 * only when the answer carries a `registrations` or `changedAt` entry to judge,
 * and a list whose request succeeded never fails because that load failed: it
 * answers with its items and leaves both maps out, which is what an entry the
 * client cannot judge already means.
 *
 * The tests run in order: the first proves no load happens, the second makes
 * the load fail.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';

const state = vi.hoisted(() => ({ loads: 0, fail: false }));

vi.mock('./specApiSchemas', async (importOriginal) => {
  state.loads += 1;
  if (state.fail) throw new Error('FIXTURE: the schema chunk did not load');
  return importOriginal();
});

import { MetadataClient } from './metadata-client';

function clientAnswering(body: unknown) {
  const fetchImpl = vi.fn(
    async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }),
  ) as unknown as typeof fetch;
  return new MetadataClient({ baseUrl: 'http://localhost:3000', fetch: fetchImpl });
}

const ITEMS = [{ name: 'a' }, { name: 'b' }];

afterEach(() => {
  vi.restoreAllMocks();
});

describe('MetadataClient.listResponse — the answer schemas load only when needed (objectstack#40029)', () => {
  it('a list with no registrations or changedAt entries answers without loading the schemas', async () => {
    const plain = await clientAnswering({ type: 'object', items: ITEMS }).listResponse('object');
    expect(plain).toEqual({ items: ITEMS });

    const empty = await clientAnswering({ type: 'flow', items: ITEMS, registrations: {}, changedAt: {} }).listResponse('flow');
    expect(empty).toEqual({ items: ITEMS, registrations: {}, changedAt: {} });

    expect(state.loads).toBe(0);
  });

  it('when the schemas cannot load, the list still answers with its items and leaves both maps out', async () => {
    state.fail = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const answer = await clientAnswering({
      type: 'flow',
      items: ITEMS,
      registrations: { a: { state: 'registered' } },
      changedAt: { a: '2026-01-02T03:04:05.000Z' },
    }).listResponse('flow');

    expect(state.loads).toBeGreaterThan(0);
    expect(answer).toEqual({ items: ITEMS });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not load the list answer schemas'), expect.any(Error));
  });
});
