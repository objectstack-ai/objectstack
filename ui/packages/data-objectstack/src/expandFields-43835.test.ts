/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A list read that asks for part of each related record (`$expandFields`).
 * The GET names relations only, so it goes to `POST /data/:object/query`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FindDataRequestSchema } from '@objectstack/spec/api';
import type { HeldListAsk, QueryParams } from '@object-ui/types';
import { ObjectStackAdapter } from './index';
import { HeldListReadStore } from './heldListReads';
import { clearSharedDiscoveryCache } from './sharedDiscovery';

const ACCOUNT = { object: 'account', fields: ['id', 'name'] };
const LIST: QueryParams = {
  $top: 50, $select: ['id', 'name', 'account'], $expand: ['account'], $orderby: [{ field: 'name', order: 'asc' }],
};
const ROWS = [{ id: 'd1', name: 'Shelves', account: { id: 'a1', name: 'Acme' } }];

interface Sent { url: string; method: string; body?: Record<string, unknown> }

/** `refuse` answers a request with an error body instead of the rows. */
function makeAdapter(refuse: (request: Sent) => { code: string } | undefined = () => undefined) {
  const sent: Sent[] = [];
  const fetchImpl = vi.fn(async (input: unknown, init?: { method?: string; body?: string }) => {
    const url = String(input);
    if (url.includes('/api/v1/discovery')) {
      return new Response(JSON.stringify({ success: true, data: { version: 'v1', routes: {} } }));
    }
    const request: Sent = { url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body) : undefined };
    if (url.includes('/meta/')) {
      return new Response(JSON.stringify({ type: 'object', name: 'account', item: { name: 'account', fields: { name: { type: 'text' } } } }));
    }
    sent.push(request);
    const refusal = refuse(request);
    return refusal
      ? new Response(JSON.stringify({ error: 'refused', ...refusal }), { status: 400, headers: { 'content-type': 'application/json' } })
      : new Response(JSON.stringify({ object: 'deal', records: ROWS, total: 1, hasMore: false }), { headers: { 'content-type': 'application/json' } });
  });
  const adapter = new ObjectStackAdapter({
    baseUrl: 'http://localhost:3000', token: 't', autoReconnect: false, fetch: fetchImpl as unknown as typeof fetch,
  });
  return { adapter, sent };
}

beforeEach(() => clearSharedDiscoveryCache());

describe('find() for part of each related record', () => {
  it('asks the query door for the named fields, and the door reads them', async () => {
    const { adapter, sent } = makeAdapter();
    const result = await adapter.find('deal', { ...LIST, $expandFields: { account: ACCOUNT } });
    expect(result.data).toEqual(ROWS);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', url: 'http://localhost:3000/api/v1/data/deal/query' });
    expect(sent[0].body).not.toHaveProperty('populate');
    const parsed = FindDataRequestSchema.safeParse({ object: 'deal', query: { ...sent[0].body, object: 'deal' } });
    expect(parsed.error?.issues).toBeUndefined();
    expect(parsed.data!.query).toMatchObject({ limit: 50, expand: { account: ACCOUNT } });
  });

  it('brings a relation without fields whole, beside one with them', async () => {
    const { adapter, sent } = makeAdapter();
    await adapter.find('deal', {
      ...LIST, $expand: ['account', 'owner'], $expandFields: { account: ACCOUNT, owner: { object: 'sys_user' } },
    });
    expect(sent[0].body!.expand).toEqual({ account: ACCOUNT, owner: { object: 'sys_user' } });
  });

  it.each<[string, QueryParams]>([
    ['no field is named', { ...LIST, $expandFields: { account: { object: 'account' } } }],
    ['a relation is left out', { ...LIST, $expand: ['account', 'owner'], $expandFields: { account: ACCOUNT } }],
    ['CONTROL: nothing is said', LIST],
  ])('stays the GET for whole records when %s', async (_what, params) => {
    const { adapter, sent } = makeAdapter();
    await adapter.find('deal', params);
    expect(sent).toHaveLength(1);
    expect(sent[0].method).toBe('GET');
    expect(new URL(sent[0].url).searchParams.get('populate')).toBe(params.$expand!.join(','));
  });

  it('asks for whole records when the door refuses a field by name', async () => {
    const { adapter, sent } = makeAdapter((request) => (request.method === 'POST' ? { code: 'INVALID_FIELD' } : undefined));
    const result = await adapter.find('deal', { ...LIST, $expandFields: { account: ACCOUNT } });
    expect(result.data).toEqual(ROWS);
    expect(sent.map((request) => request.method)).toEqual(['POST', 'GET']);
  });

  it('hands on any other refusal, and one that is not about these fields', async () => {
    const other = makeAdapter(() => ({ code: 'PERMISSION_DENIED' }));
    await expect(other.adapter.find('deal', { ...LIST, $expandFields: { account: ACCOUNT } })).rejects.toThrow();
    expect(other.sent).toHaveLength(1);
    const column = makeAdapter(() => ({ code: 'INVALID_FIELD' }));
    await expect(column.adapter.find('deal', { ...LIST, $expandFields: { account: ACCOUNT } })).rejects.toThrow();
    expect(column.sent).toHaveLength(2);
  });
});

it('peekObjectSchema answers a definition once it was read, and sends nothing', async () => {
  const { adapter, sent } = makeAdapter();
  expect(adapter.peekObjectSchema('account')).toBeUndefined();
  const read = await adapter.getObjectSchema('account');
  expect(adapter.peekObjectSchema('account')).toBe(read);
  expect(sent).toHaveLength(0);
});

describe('rows held for a return to the list', () => {
  const ME = { user: 'u1' };
  const ask = ($expandFields?: QueryParams['$expandFields']): HeldListAsk => ({
    resource: 'deal', request: { ...LIST, ...($expandFields ? { $expandFields } : {}) }, scope: ME,
  });
  const taken = (held: HeldListAsk, asked: HeldListAsk) => {
    const store = new HeldListReadStore((request) => JSON.stringify(request));
    store.follow(() => {});
    store.hold(held, { rows: ROWS, total: 1, asked: 50, full: false, mark: store.mark() });
    return store.take(asked)?.rows;
  };
  const wider = { account: { object: 'account', fields: ['id', 'name', 'industry'] } };

  it('whole records serve a list that now asks for part of them', () => {
    expect(taken(ask(), ask({ account: ACCOUNT }))).toEqual(ROWS);
    expect(taken(ask({ account: { object: 'account' } }), ask({ account: ACCOUNT }))).toEqual(ROWS);
  });

  it('a part serves what it holds, and nothing more', () => {
    expect(taken(ask(wider), ask({ account: ACCOUNT }))).toEqual(ROWS);
    expect(taken(ask({ account: ACCOUNT }), ask(wider))).toBeUndefined();
    expect(taken(ask({ account: ACCOUNT }), ask())).toBeUndefined();
  });
});
