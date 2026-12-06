// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39474] `recycleBin.overview`: the SDK door of `GET {data}/recycle-bin`,
 * the recycle-bin read across every object whose bin the caller manages. It
 * sends the door's closed query set as written (paging and the optional
 * `object` filter) and answers the envelope's `data`.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectStackClient } from './index';

const PAGE = {
  counts: [{ object: 'account', count: 2 }],
  entries: [{
    id: 'e1', object: 'account', recordId: 'a1', recordCount: 1, deletedBy: 'u_bob',
    deletedAt: '2026-11-03T00:00:00.000Z', retentionDays: 30, purgeAfter: '2026-12-03T00:00:00.000Z',
    rows: [{ object: 'account', id: 'a1', values: { id: 'a1', name: 'Acme' } }],
  }],
  hasMore: false,
};

function clientWith() {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    statusText: 'OK',
    json: async () => ({ success: true, data: PAGE }),
    headers: new Headers(),
  });
  return { client: new ObjectStackClient({ baseUrl: 'http://localhost:3000', fetch: fetchMock }), fetchMock };
}

describe('[#39474] recycleBin.overview', () => {
  it('GETs {data}/recycle-bin with no query when given none, and answers the page', async () => {
    const { client, fetchMock } = clientWith();
    await expect(client.recycleBin.overview()).resolves.toEqual(PAGE);
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.pathname).toBe('/api/v1/data/recycle-bin');
    expect([...url.searchParams.keys()]).toEqual([]);
    expect(fetchMock.mock.calls[0][1]?.method ?? 'GET').toBe('GET');
  });

  it('sends limit, offset and object as written', async () => {
    const { client, fetchMock } = clientWith();
    await client.recycleBin.overview({ limit: 50, offset: 100, object: 'account' });
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.pathname).toBe('/api/v1/data/recycle-bin');
    expect(Object.fromEntries(url.searchParams)).toEqual({ limit: '50', offset: '100', object: 'account' });
  });
});
