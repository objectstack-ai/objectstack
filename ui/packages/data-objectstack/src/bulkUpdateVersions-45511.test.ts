/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45511 — `bulkUpdate` answers the version each record ended at.
 *
 * The server's `updateMany` answers every written record, `updated_at`
 * included; the adapter kept the count and the refusals only, so the grid's
 * bulk Undo had no version to send. The adapter and `@objectstack/client` are
 * real here, only `fetch` is stubbed.
 */
import { describe, it, expect, vi } from 'vitest';
import { ObjectStackAdapter } from './index';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function adapterAnswering(results: unknown[], operation: 'update' | 'delete' = 'update') {
  const succeeded = results.filter((row) => (row as { success: boolean }).success).length;
  const fetch = vi.fn(async (input: RequestInfo | URL) =>
    String(input).endsWith('/api/v1/discovery')
      ? json(200, { success: true, data: { capabilities: {}, routes: {} } })
      : json(200, { success: true, operation, total: results.length, succeeded, failed: results.length - succeeded, results }));
  return new ObjectStackAdapter({ baseUrl: 'http://test.local', fetch, autoReconnect: false });
}

const AT = '2026-12-25T11:00:17.663Z';

describe('bulkUpdate answers the version each record ended at (objectstack#45511)', () => {
  it('names every written record, by id or by its place in the request, and no refused one', async () => {
    const adapter = adapterAnswering([
      { id: 'a', success: true, index: 0, data: { id: 'a', updated_at: AT } },
      { success: true, index: 1, data: { updated_at: '2026-12-25T11:00:18.000Z' } },
      { id: 'c', success: false, index: 2, errors: [{ code: 'X', message: 'Locked' }] },
    ]);

    expect(await adapter.bulkUpdate('task', ['a', 'b', 'c'], { done: true })).toEqual({
      succeeded: 2,
      errors: [{ id: 'c', error: 'Locked' }],
      versions: { a: AT, b: '2026-12-25T11:00:18.000Z' },
    });
  });

  it('leaves out a record answered without a version, and the member when there is none', async () => {
    const some = adapterAnswering([
      { id: 'a', success: true, index: 0, data: { id: 'a', updated_at: AT } },
      { id: 'b', success: true, index: 1 },
    ]);
    expect(await some.bulkUpdate('task', ['a', 'b'], {})).toEqual({ succeeded: 2, errors: [], versions: { a: AT } });

    const none = adapterAnswering([{ id: 'a', success: true, index: 0, data: { id: 'a' } }]);
    expect(await none.bulkUpdate('task', ['a'], {})).toEqual({ succeeded: 1, errors: [] });
  });

  it('a delete answers no version', async () => {
    const adapter = adapterAnswering([{ id: 'a', success: true, index: 0, data: { id: 'a', updated_at: AT } }], 'delete');
    expect(await adapter.bulkDelete('task', ['a'])).toEqual({ succeeded: 1, errors: [] });
  });

  it('keeps the versions when the client has no updateMany and the adapter writes one by one', async () => {
    const adapter = adapterAnswering([]);
    await adapter.connect();
    const data = (adapter as unknown as { client: { data: Record<string, unknown> } }).client.data;
    data.updateMany = undefined;
    data.update = vi.fn(async (_resource: string, id: string) => ({ object: 'task', id, record: { id, updated_at: `${id}-v2` } }));
    expect(await adapter.bulkUpdate('task', ['a', 'b'], {})).toEqual({
      succeeded: 2, errors: [], versions: { a: 'a-v2', b: 'b-v2' },
    });
  });
});
