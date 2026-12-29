/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A list read whose filter is too long for an address goes to
 * `POST /data/:object/query` with the same query in its body
 * (`find-request.ts`). The Reassign picker is the case that found it: it
 * leaves out everyone a step waits on, and 1,000 ids make a 41 KB address
 * that the server answers 431.
 *
 * Each long case carries its control: the same read with a short list stays
 * the GET it was.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { FindDataRequestSchema } from '@objectstack/spec/api';
import type { QueryParams } from '@object-ui/types';
import { ObjectStackAdapter } from './index';
import { MAX_LIST_READ_QUERY_LENGTH } from './find-request';
import { clearSharedDiscoveryCache } from './sharedDiscovery';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `usr_${String(i).padStart(28, '0')}`);
const ROWS = [{ id: 'u1', name: 'Ada' }];

interface Sent { url: string; method: string; body?: Record<string, unknown> }

function makeAdapter(answer: { status?: number; body?: unknown } = {}) {
  const sent: Sent[] = [];
  const { status = 200, body = { object: 'sys_user', records: ROWS, total: 7, hasMore: true } } = answer;
  const fetchImpl = vi.fn(async (input: unknown, init?: { method?: string; body?: string }) => {
    const url = String(input);
    if (url.includes('/api/v1/discovery')) {
      return new Response(JSON.stringify({ success: true, data: { version: 'v1', routes: {} } }));
    }
    sent.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  const adapter = new ObjectStackAdapter({
    baseUrl: 'http://localhost:3000', token: 't', autoReconnect: false, fetch: fetchImpl as unknown as typeof fetch,
  });
  return { adapter, sent };
}

async function send(params: QueryParams): Promise<Sent> {
  const { adapter, sent } = makeAdapter();
  await adapter.find('sys_user', params);
  expect(sent).toHaveLength(1);
  return sent[0];
}

/** What the door reads a body as; fails the test on a body it refuses. */
function readByTheDoor(body: Record<string, unknown> | undefined) {
  const parsed = FindDataRequestSchema.safeParse({ object: 'sys_user', query: { ...body, object: 'sys_user' } });
  expect(parsed.error?.issues).toBeUndefined();
  return parsed.data!.query as unknown as Record<string, unknown>;
}

describe('find() with a filter too long for an address', () => {
  beforeEach(() => clearSharedDiscoveryCache());

  it('sends a list of 1,000 ids in the body of the query door, whole', async () => {
    const people = ids(1000);
    const request = await send({ $top: 50, $filter: { id: { $nin: people } } });
    expect(request.method).toBe('POST');
    expect(request.url).toBe('http://localhost:3000/api/v1/data/sys_user/query');
    expect(readByTheDoor(request.body)).toMatchObject({ where: { id: { $nin: people } }, limit: 50 });
  });

  it('CONTROL: the same read with a short list stays a GET', async () => {
    const request = await send({ $top: 50, $filter: { id: { $nin: ids(20) } } });
    expect(request.method).toBe('GET');
    expect(JSON.parse(new URL(request.url).searchParams.get('filter')!)).toEqual(['id', 'nin', ids(20)]);
  });

  it('no list length puts a longer query in an address than the limit', async () => {
    const methods = new Set<string>();
    for (const n of [100, 130, 140, 145, 150, 160, 400]) {
      const request = await send({ $top: 50, $filter: { id: { $nin: ids(n) } } });
      methods.add(request.method);
      expect(new URL(request.url).search.length - 1).toBeLessThanOrEqual(MAX_LIST_READ_QUERY_LENGTH);
    }
    expect([...methods].sort()).toEqual(['GET', 'POST']);
  });

  it('carries everything else the read asked for, on the search and expand route too', async () => {
    const request = await send({
      $filter: { id: { $nin: ids(1000) } },
      $expand: ['manager'],
      $search: ' ada ',
      $searchFields: ['name', 'email'],
      $select: ['name'],
      $orderby: 'name desc, -created_at, email',
      $top: 50,
      $skip: 100,
      $count: false,
    });
    expect(request.method).toBe('POST');
    expect(readByTheDoor(request.body)).toMatchObject({
      expand: { manager: { object: 'manager' } },
      search: 'ada',
      searchFields: ['name', 'email'],
      fields: ['id', 'name'],
      orderBy: [
        { field: 'name', order: 'desc' },
        { field: 'created_at', order: 'desc' },
        { field: 'email', order: 'asc' },
      ],
      limit: 50,
      offset: 100,
      count: false,
    });
  });

  it('answers the rows, the total and hasMore as the GET does', async () => {
    const long = await makeAdapter().adapter.find('sys_user', { $top: 1, $filter: { id: { $nin: ids(1000) } } });
    const short = await makeAdapter().adapter.find('sys_user', { $top: 1, $filter: { id: { $nin: ids(2) } } });
    expect(long).toEqual(short);
    expect(long).toMatchObject({ data: ROWS, total: 7, hasMore: true });
  });

  it.each([
    ['a plain read', {}],
    ['a read that searches', { $search: 'ada' }],
  ])('%s carries the refusal the door gave', async (_name, extra) => {
    const { adapter } = makeAdapter({
      status: 400, body: { error: 'Unknown field', code: 'INVALID_FIELD', details: { field: 'nope' } },
    });
    await expect(adapter.find('sys_user', { ...extra, $filter: { nope: { $nin: ids(1000) } } }))
      .rejects.toMatchObject({ code: 'INVALID_FIELD', httpStatus: 400, details: { field: 'nope' } });
  });
});
