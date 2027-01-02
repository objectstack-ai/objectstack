/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48354: a recall that the flow did not follow to its end is not
 * read as a plain success. The approvals route answers its result bare.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectStackAdapter } from './index';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

function recallAnswering(answer: unknown) {
  const fetchImpl = vi.fn(async (input: unknown) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith('/recall')) return json(answer);
    if (url.includes('/approvals/requests?')) return json({ data: [{ id: 'req1', status: 'pending' }] });
    return json({});
  });
  return new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', fetch: fetchImpl as never, autoReconnect: false })
    .cancelPendingApproval('expense_report', 'r1');
}

describe('cancelPendingApproval', () => {
  const request = { id: 'req1', status: 'recalled' };

  it.each([
    ['bare', { request, resumed: false, outcome: 'continuation_failed' }],
    ['in `data`', { data: { request, resumed: false, outcome: 'continuation_failed' } }],
  ])('says so when the steps after the recall did not all run (answer %s)', async (_, answer) => {
    await expect(recallAnswering(answer)).resolves.toEqual({ requestId: 'req1', status: 'recalled', incomplete: true });
  });

  it('says nothing more after a recall that went through', async () => {
    await expect(recallAnswering({ request, resumed: true })).resolves.toEqual({ requestId: 'req1', status: 'recalled' });
  });
});
