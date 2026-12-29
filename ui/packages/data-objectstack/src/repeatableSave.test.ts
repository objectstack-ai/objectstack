/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44545 — a save whose answer is lost is stored once.
 *
 * Over a small server behind `fetch` that keeps receipts as `POST /batch` does:
 * the same key and content is answered with the ids alone, the same key with
 * other content with 422.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSaveAlreadyStored, isSaveNotConfirmed, newRepeatableSave } from '@object-ui/core';
import type { BatchTransactionOperation, DataSourceMutationEvent } from '@object-ui/types';
import { ObjectStackAdapter } from './index';
import { clearSharedDiscoveryCache } from './sharedDiscovery';

type Fault =
  | 'lost after storing'
  | 'lost before storing'
  | 'gateway'
  | 'busy'
  | 'too long'
  | 'unsupported'
  | 'signed out';

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function server({ idempotentBatch = true } = {}) {
  const state = {
    capabilities: { transactionalBatch: { enabled: true }, idempotentBatch: { enabled: idempotentBatch } } as Record<string, unknown>,
    /** What goes wrong with the next batches, in order. */
    faults: [] as Array<Fault | undefined>,
    orders: [] as Array<Record<string, unknown>>,
    batches: 0,
    discoveries: 0,
  };
  const receipts = new Map<string, { content: string; ids: string[] }>();
  const store = (data: Record<string, unknown>) => {
    const record = { ...data, id: `o${state.orders.length + 1}`, updated_at: `v${state.orders.length + 1}` };
    state.orders.push(record);
    return record;
  };

  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/discovery')) {
      state.discoveries += 1;
      return answer(200, { success: true, data: { capabilities: state.capabilities, routes: { data: '/api/v1/data' } } });
    }
    if (url.endsWith('/api/v1/batch')) {
      state.batches += 1;
      const fault = state.faults.shift();
      if (fault === 'lost before storing') throw new TypeError('Failed to fetch');
      if (fault === 'gateway') return new Response('<html>Bad gateway</html>', { status: 502 });
      if (fault === 'busy') return answer(409, { error: 'busy', code: 'ERR_TRANSACTION_BUSY', retryable: true, retryAfterSeconds: 2 });
      if (fault === 'too long') return answer(409, { error: 'limit', code: 'ERR_TRANSACTION_TIME_LIMIT' });
      if (fault === 'unsupported') return answer(501, { error: 'no', code: 'NOT_IMPLEMENTED' });
      if (fault === 'signed out') return answer(401, { error: 'Sign in', code: 'UNAUTHORIZED' });
      const content = String(init?.body);
      const key = new Headers(init?.headers).get('Idempotency-Key');
      const seen = key && idempotentBatch ? receipts.get(key) : undefined;
      if (seen && seen.content !== content) return answer(422, { error: 'reused', code: 'ERR_IDEMPOTENCY_KEY_REUSED' });
      let results: unknown[];
      if (seen) results = seen.ids.map((id) => ({ id }));
      else {
        const stored = JSON.parse(content).operations.map((op: BatchTransactionOperation) => store(op.data ?? {}));
        if (key) receipts.set(key, { content, ids: stored.map((r: { id: string }) => r.id) });
        results = stored;
      }
      if (fault === 'lost after storing') throw new TypeError('Failed to fetch');
      return answer(200, { results });
    }
    if (init?.method === 'POST' && url.endsWith('/data/order')) {
      return answer(201, { object: 'order', record: store(JSON.parse(String(init.body))) });
    }
    return answer(200, { object: 'order', records: state.orders, total: state.orders.length });
  });
  const adapter = new ObjectStackAdapter({ baseUrl: 'http://test.local', fetch: fetch as typeof globalThis.fetch });
  return { state, adapter };
}

const order = (name: string): BatchTransactionOperation[] => [{ object: 'order', action: 'create', data: { name } }];

describe('a save whose answer is lost (objectstack#44545)', () => {
  beforeEach(() => {
    clearSharedDiscoveryCache();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 });
  });
  afterEach(() => vi.useRealTimers());

  it('is asked about once, and ends saved with the stored record', async () => {
    const { state, adapter } = server();
    state.faults = ['lost after storing'];
    const events: DataSourceMutationEvent[] = [];
    adapter.onMutation((e) => { events.push(e); });
    const onConfirming = vi.fn();
    const save = newRepeatableSave();
    const { key } = save;

    const { results } = await adapter.batchTransaction(order('A'), { save, onConfirming });

    expect(state.orders).toHaveLength(1);
    expect(onConfirming).toHaveBeenCalledTimes(1);
    // The version the next save of this record sends comes with it.
    expect(results).toEqual([{ id: 'o1', name: 'A', updated_at: 'v1' }]);
    expect(events).toHaveLength(1);
    // What the form sends next is another save.
    expect(save.key).not.toBe(key);
    expect(save.unconfirmed).toEqual([]);
  });

  it.each(['lost before storing', 'gateway'] as const)('is stored by the repeat when it had not landed (%s)', async (fault) => {
    const { state, adapter } = server();
    state.faults = [fault];
    await adapter.batchTransaction(order('A'));
    expect(state.orders).toHaveLength(1);
  });

  it('is never repeated where the server does not store one save per key', async () => {
    const { state, adapter } = server({ idempotentBatch: false });
    state.faults = ['lost after storing'];
    const onConfirming = vi.fn();
    await expect(adapter.batchTransaction(order('A'), { save: newRepeatableSave(), onConfirming })).rejects.toThrow('Failed to fetch');
    expect(state.batches).toBe(1);
    expect(onConfirming).not.toHaveBeenCalled();
  });

  it('stays one document when it is sent again after an unknown outcome', async () => {
    const { state, adapter } = server();
    state.faults = ['lost after storing', 'lost before storing'];
    const save = newRepeatableSave();
    await expect(adapter.batchTransaction(order('A'), { save })).rejects.toSatisfy(isSaveNotConfirmed);
    expect(state.batches).toBe(2);

    const { results } = await adapter.batchTransaction(order('A'), { save });
    expect(results[0].id).toBe('o1');
    expect(state.orders).toHaveLength(1);
  });

  it('edited after an unknown outcome that had landed: says so, with the stored record', async () => {
    const { state, adapter } = server();
    state.faults = ['lost after storing', 'lost before storing'];
    const save = newRepeatableSave();
    await expect(adapter.batchTransaction(order('A'), { save })).rejects.toSatisfy(isSaveNotConfirmed);

    const err = await adapter.batchTransaction(order('B'), { save }).catch((e) => e);
    expect(isSaveAlreadyStored(err)).toBe(true);
    expect(err.results).toEqual([{ id: 'o1', name: 'A', updated_at: 'v1' }]);
    expect(state.orders.map((o) => o.name)).toEqual(['A']);
  });

  it('edited after an unknown outcome that had not landed: the edited one is stored', async () => {
    const { state, adapter } = server();
    state.faults = ['lost before storing', 'gateway'];
    const save = newRepeatableSave();
    await expect(adapter.batchTransaction(order('A'), { save })).rejects.toSatisfy(isSaveNotConfirmed);
    await adapter.batchTransaction(order('B'), { save });
    expect(state.orders.map((o) => o.name)).toEqual(['B']);
  });

  it('keeps its key through a refusal that does not say what became of it', async () => {
    const { state, adapter } = server();
    state.faults = ['lost after storing', 'busy', 'signed out'];
    const save = newRepeatableSave();
    await expect(adapter.batchTransaction(order('A'), { save })).rejects.toSatisfy(isSaveNotConfirmed);
    await expect(adapter.batchTransaction(order('A'), { save })).rejects.toMatchObject({ httpStatus: 401 });
    expect(save.unconfirmed).toHaveLength(1);
    await adapter.batchTransaction(order('A'), { save });
    expect(state.orders).toHaveLength(1);
    expect(save.unconfirmed).toEqual([]);
  });

  it('a caller without a save of its own is told that nobody knows, also when the repeat is refused', async () => {
    const { state, adapter } = server();
    state.faults = ['lost after storing', 'signed out'];
    await expect(adapter.batchTransaction(order('A'))).rejects.toSatisfy(isSaveNotConfirmed);
    expect(state.orders).toHaveLength(1);
  });
});

describe('a save the server refuses for now (objectstack#44545)', () => {
  beforeEach(() => {
    clearSharedDiscoveryCache();
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 });
  });
  afterEach(() => vi.useRealTimers());

  it('is sent once more while others are saving, then refused as busy', async () => {
    const { state, adapter } = server();
    state.faults = ['busy'];
    await adapter.batchTransaction(order('A'));
    expect(state.orders).toHaveLength(1);

    state.faults = ['busy', 'busy'];
    state.batches = 0;
    await expect(adapter.batchTransaction(order('B'))).rejects.toMatchObject({ code: 'ERR_TRANSACTION_BUSY' });
    expect(state.batches).toBe(2);
    expect(state.orders).toHaveLength(1);
  });

  it('is not repeated past the time limit', async () => {
    const { state, adapter } = server();
    state.faults = ['too long'];
    await expect(adapter.batchTransaction(order('A'))).rejects.toMatchObject({ code: 'ERR_TRANSACTION_TIME_LIMIT' });
    expect(state.batches).toBe(1);
  });

  it('reads discovery again on a 501, and saves row by row only when the server took its word back', async () => {
    const { state, adapter } = server();
    state.faults = ['unsupported'];
    await expect(adapter.batchTransaction(order('A'))).rejects.toMatchObject({ httpStatus: 501 });
    expect(state.discoveries).toBe(2);

    state.faults = ['unsupported'];
    state.capabilities = {};
    await adapter.batchTransaction(order('A'));
    expect(state.orders).toHaveLength(1);
  });

  it('sends nothing without a key when the server took its word back after an attempt nobody could confirm', async () => {
    const { state, adapter } = server();
    const save = newRepeatableSave();
    state.faults = ['lost after storing', 'lost before storing'];
    await expect(adapter.batchTransaction(order('A'), { save })).rejects.toSatisfy(isSaveNotConfirmed);
    // Another save on the page learns that the server no longer saves a batch whole.
    state.faults = ['unsupported'];
    state.capabilities = {};
    await adapter.batchTransaction(order('B'));
    const { batches } = state;
    await expect(adapter.batchTransaction(order('A'), { save })).rejects.toMatchObject({ name: 'SaveNotConfirmedError', canAskAgain: false });
    expect(state.batches).toBe(batches);
    expect(state.orders).toHaveLength(2);
  });

  it('learns from the 501 to its own repeat that asking again can no longer tell', async () => {
    const { state, adapter } = server();
    const save = newRepeatableSave();
    state.faults = ['lost after storing', 'unsupported'];
    state.capabilities = { ...state.capabilities };
    const sent = adapter.batchTransaction(order('A'), { save });
    await vi.waitFor(() => expect(state.batches).toBe(1));
    state.capabilities = {};
    await expect(sent).rejects.toMatchObject({ name: 'SaveNotConfirmedError', canAskAgain: false });
    expect(state.orders).toHaveLength(1);
  });

  it('does not save row by row while an earlier attempt may be stored', async () => {
    const { state, adapter } = server();
    state.faults = ['lost after storing', 'unsupported'];
    state.capabilities = { ...state.capabilities };
    await expect(adapter.batchTransaction(order('A'))).rejects.toSatisfy(isSaveNotConfirmed);
    expect(state.orders).toHaveLength(1);
  });
});
