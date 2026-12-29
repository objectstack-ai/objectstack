/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39085 — the threads door of the list page's comments column:
 * `queryCommentThreads` hands the request to the client's
 * `comments.queryThreads` (`POST /api/v1/comments/threads/query`) with its
 * filter normalised exactly as `find` normalises `$filter` (a filter `find`
 * refuses is refused here before any request), answers the client's answer,
 * and lets a refusal through as the client threw it, so the column can tell a
 * refused read from a failed one.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectStackAdapter } from './index';

function makeDS(queryThreads: (...args: unknown[]) => unknown) {
  const ds: any = new ObjectStackAdapter({
    baseUrl: 'http://test.local',
    fetch: vi.fn(async () => new Response(JSON.stringify({ success: true, data: { capabilities: {}, routes: {} } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })),
  });
  ds.connected = true;
  ds.connectionState = 'connected';
  ds.client = { comments: { queryThreads } };
  return ds;
}

describe('ObjectStackDataSource.queryCommentThreads (objectstack#39085)', () => {
  it('sends the request through comments.queryThreads and answers its answer', async () => {
    const answer = {
      threads: [{ comment: { id: 'c1', body: 'hi' }, record: { id: 'r1', name: 'Acme' }, replyCount: 2, repliers: [] }],
      nextCursor: 'next',
    };
    const queryThreads = vi.fn(async () => answer);
    const ds = makeDS(queryThreads);
    const request = { object: 'account', filter: { status: 'open' }, showResolved: true, limit: 25 };

    await expect(ds.queryCommentThreads(request)).resolves.toBe(answer);
    expect(queryThreads).toHaveBeenCalledTimes(1);
    const sent = (queryThreads.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(sent).toMatchObject({ object: 'account', showResolved: true, limit: 25 });
    expect(JSON.stringify(sent.filter)).toContain('open');
  });

  it('normalises the filter exactly as find does, and sends no filter for an empty one', async () => {
    const queryThreads = vi.fn(async () => ({ threads: [], nextCursor: null }));
    const ds = makeDS(queryThreads);
    // A view rule list in the object form `find` takes as `$filter`.
    const rules = [{ field: 'amount', operator: 'greater_than_or_equal', value: 10 }, { field: 'stage', operator: 'in', value: ['won', 'lost'] }];

    await ds.queryCommentThreads({ object: 'deal', filter: rules });
    await ds.queryCommentThreads({ object: 'deal', filter: [] });

    const sent = (queryThreads.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(sent.filter).not.toEqual(rules);
    expect(JSON.stringify(sent.filter)).toContain('>=');
    expect((queryThreads.mock.calls[1] as unknown[])[0]).toEqual({ object: 'deal' });
  });

  it('refuses a filter find refuses before any request', async () => {
    const queryThreads = vi.fn();
    const ds = makeDS(queryThreads);

    await expect(ds.queryCommentThreads({ object: 'deal', filter: { name: { $regex: '^A' } } })).rejects.toMatchObject({ code: 'INVALID_FILTER' });
    expect(queryThreads).not.toHaveBeenCalled();
  });

  it('lets a refusal through as the client threw it', async () => {
    const refusal = Object.assign(new Error('Comments are off'), { httpStatus: 403, code: 'FEEDS_DISABLED' });
    const ds = makeDS(vi.fn(async () => { throw refusal; }));

    await expect(ds.queryCommentThreads({ object: 'account' })).rejects.toBe(refusal);
  });
});
