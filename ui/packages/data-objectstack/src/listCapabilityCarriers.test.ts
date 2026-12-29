/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `ObjectStackAdapter.listCapabilityCarriers`: the sets that grant one
 * capability and the positions that grant one of those sets, as the server
 * says they are in force (`GET /api/v1/meta/permission?include=usage`).
 */
import { describe, it, expect, vi } from 'vitest';
import { ObjectStackAdapter } from './index';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let seq = 0;

function makeAdapter(meta: () => Response) {
  const baseUrl = `http://capability-carriers-${++seq}.local`;
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
    String(input).endsWith('/api/v1/discovery') ? json(200, { success: true, data: {} }) : meta(),
  );
  return { adapter: new ObjectStackAdapter({ baseUrl, fetch: fetchImpl }), fetchImpl };
}

const serving = (items: unknown) => () => json(200, { success: true, data: { type: 'permission', items } });

describe('ObjectStackAdapter.listCapabilityCarriers', () => {
  it('names the sets that grant the capability in force, and the positions that grant them', async () => {
    const { adapter, fetchImpl } = makeAdapter(
      serving([
        { name: 'builder', _packageId: 'com.a', systemPermissions: ['manage_metadata'], _usedByPositions: ['ops', 'it'] },
        { name: 'sales', systemPermissions: ['manage_users'], _usedByPositions: ['rep'] },
        { name: 'bare' },
        // The organization turned it on in an app's set: the item stays the app's original.
        { name: 'added', systemPermissions: [], _usedByPositions: ['ops'], _adjustment: { status: 'adjusted', composed: { systemPermissions: ['manage_metadata'] } } },
        // ...turned it off in another, and a set whose adjustment cannot be read grants nothing.
        { name: 'dropped', systemPermissions: ['manage_metadata'], _usedByPositions: ['x'], _adjustment: { status: 'adjusted', composed: { objects: {} } } },
        { name: 'unreadable', systemPermissions: ['manage_metadata'], _usedByPositions: ['y'], _adjustment: { status: 'unreadable' } },
        { name: 'untouched', systemPermissions: ['manage_metadata'], _adjustment: { status: 'none' } },
      ]),
    );
    await expect(adapter.listCapabilityCarriers('manage_metadata')).resolves.toEqual({
      permissionSets: [{ name: 'builder', packageId: 'com.a' }, { name: 'added' }, { name: 'untouched' }],
      positions: ['ops', 'it'],
    });
    expect(fetchImpl.mock.calls.some(([u]) => String(u).endsWith('/api/v1/meta/permission?include=usage'))).toBe(true);
  });

  it('rejects on a refusal and on an answer without a list', async () => {
    await expect(makeAdapter(() => json(403, { error: { code: 'FORBIDDEN', message: 'no' } })).adapter.listCapabilityCarriers('manage_metadata')).rejects.toBeTruthy();
    await expect(makeAdapter(serving(undefined)).adapter.listCapabilityCarriers('manage_metadata')).rejects.toThrow(/items list/);
  });
});
