// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46223] The boot passes that ask several independent questions send them together:
 * a store that answers only once every one of them has arrived still gets its boot.
 */
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { describe, expect, it } from 'vitest';
import { backfillOrgAdminGrants } from './auto-org-admin-grant.js';
import { echoStoredSecurityCatalogOverlays } from './security-catalog-echo.js';

/** The verdict on reads sent one after another: the one waiting never sees the rest. */
const apart = () => new Promise<never>((_resolve, reject) => {
  setTimeout(() => reject(new Error('the reads were not sent together')), 1_000);
});

/** A store whose reads all wait until `expected` of them are in flight. */
function meetingStore(expected: number, answer: (key: string) => unknown[] | Error) {
  const asked: string[] = [];
  let open: () => void = () => {};
  const met = new Promise<void>((resolve) => { open = resolve; });
  return {
    asked,
    registry: { listItems: () => [] },
    async find(object: string, query: { where?: Record<string, unknown> }): Promise<unknown[]> {
      const key = `${object}:${String(query?.where?.type ?? query?.where?.permission_set ?? '')}`;
      asked.push(key);
      if (asked.length === expected) open();
      await Promise.race([met, apart()]);
      const rows = answer(key);
      if (rows instanceof Error) throw rows;
      return rows;
    },
    async insert() { return {}; },
    async update(_object: string, data: Record<string, unknown>, options?: Record<string, unknown>) {
      assertEngineUpdateDispatch(data, options);
      return {};
    },
    async delete(_object: string, options?: Record<string, unknown>) {
      assertEngineDeleteDispatch(options);
      return {};
    },
  };
}

describe('[#46223] the security boot passes send independent reads together', () => {
  it('the org-admin backfill reads the members and both grant sets at once', async () => {
    const store = meetingStore(3, () => []);
    const summary = await backfillOrgAdminGrants(store);
    expect(summary).toEqual({ scanned: 0, granted: 0, revoked: 0, skipped: 0 });
    expect(store.asked).toHaveLength(3);
  });

  it('the catalog echo reads every spelling at once, and says which one failed', async () => {
    const warned: unknown[] = [];
    const store = meetingStore(4, (key) => key === 'sys_metadata:permission'
      ? new Error('disk I/O error')
      : []);
    await echoStoredSecurityCatalogOverlays(
      { getMetaItemLayered: async () => ({}) },
      { ql: store, metadata: undefined, logger: { warn: (_m: string, meta: unknown) => { warned.push(meta); }, info: () => {} } } as never,
    );
    expect([...store.asked].sort()).toEqual([
      'sys_metadata:permission', 'sys_metadata:permissions', 'sys_metadata:position', 'sys_metadata:positions',
    ]);
    expect(warned).toEqual([{ type: 'permission', error: 'disk I/O error' }]);
  });
});
