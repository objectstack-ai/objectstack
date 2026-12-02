/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39085 — the threads door of the list page's comments column:
 * `queryCommentThreads` hands the request to the client's
 * `comments.queryThreads` (`POST /api/v1/comments/threads/query`) as it is,
 * answers the client's answer, and lets a refusal through as the client threw
 * it, so the column can tell a refused read from a failed one.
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
  it('sends the request through comments.queryThreads as it is and answers its answer', async () => {
    const answer = {
      threads: [{ comment: { id: 'c1', body: 'hi' }, record: { id: 'r1', name: 'Acme' }, replyCount: 2, repliers: [] }],
      nextCursor: 'next',
    };
    const queryThreads = vi.fn(async () => answer);
    const ds = makeDS(queryThreads);
    const request = { object: 'account', filter: { status: 'open' }, showResolved: true, limit: 25 };

    await expect(ds.queryCommentThreads(request)).resolves.toBe(answer);
    expect(queryThreads).toHaveBeenCalledTimes(1);
    expect(queryThreads).toHaveBeenCalledWith(request);
  });

  it('lets a refusal through as the client threw it', async () => {
    const refusal = Object.assign(new Error('Comments are off'), { httpStatus: 403, code: 'FEEDS_DISABLED' });
    const ds = makeDS(vi.fn(async () => { throw refusal; }));

    await expect(ds.queryCommentThreads({ object: 'account' })).rejects.toBe(refusal);
  });
});
