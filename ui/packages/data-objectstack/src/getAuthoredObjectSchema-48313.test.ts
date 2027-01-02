// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48313 — `ObjectStackAdapter.getAuthoredObjectSchema` answers the
 * object in force with its authored labels, from the untranslated layers. The
 * import wizard reads the option labels from it.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectStackAdapter } from './index';

function adapterAnswering(status: number, body: unknown) {
  const fetchImpl = vi.fn(async (_input: RequestInfo | URL) => (
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  ));
  return { ds: new ObjectStackAdapter({ baseUrl: 'http://test.local', fetch: fetchImpl }), fetchImpl };
}

describe('ObjectStackAdapter.getAuthoredObjectSchema (objectstack#48313)', () => {
  it('reads /layers and answers the effective layer', async () => {
    const { ds, fetchImpl } = adapterAnswering(200, {
      code: { name: 'task', label: 'Task (code)' },
      overlay: { name: 'task', label: 'Task (overlay)' },
      overlayScope: 'env',
      effective: { name: 'task', label: 'Task (effective)' },
    });
    await expect(ds.getAuthoredObjectSchema('task')).resolves.toEqual({ name: 'task', label: 'Task (effective)' });
    expect(fetchImpl.mock.calls.map(([url]) => String(url))).toEqual(['http://test.local/api/v1/meta/object/task/layers']);
  });

  it('is null when nothing is stored under the name, and throws on a refused read', async () => {
    await expect(adapterAnswering(404, { error: 'not found' }).ds.getAuthoredObjectSchema('gone')).resolves.toBeNull();
    await expect(adapterAnswering(403, { error: { code: 'FORBIDDEN', message: 'no' } }).ds.getAuthoredObjectSchema('task'))
      .rejects.toMatchObject({ status: 403 });
  });
});
