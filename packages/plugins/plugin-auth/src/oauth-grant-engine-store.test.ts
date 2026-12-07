// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39905] The OAuth grant store over the data engine: the provider's own
 * model and field names in, the provider's object and column names out, and
 * rows answered back in the provider's field names. The withdraw doors read
 * and delete through it whether or not the provider is mounted; the real-plugin
 * pins are in `authorized-clients-read.real-plugin.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { createMemoryEngine } from './impersonation-bearer-rotation.test';
import { oauthGrantEngineStore } from './oauth-grant-engine-store';

const seed = async () => {
  const engine: any = createMemoryEngine();
  await engine.insert('sys_oauth_consent', { id: 'c1', client_id: 'cl_a', user_id: 'u1', reference_id: 'org_1' });
  await engine.insert('sys_oauth_consent', { id: 'c2', client_id: 'cl_a', user_id: 'u2' });
  await engine.insert('sys_oauth_refresh_token', { id: 'r1', client_id: 'cl_a', user_id: 'u1', token: 't1' });
  await engine.insert('sys_oauth_refresh_token', { id: 'r2', client_id: 'cl_a', user_id: 'u1', token: 't2' });
  await engine.insert('sys_oauth_access_token', { id: 'a1', refresh_id: 'r1', token: 'at1' });
  await engine.insert('sys_oauth_access_token', { id: 'a2', refresh_id: 'r9', token: 'at2' });
  return { engine, store: oauthGrantEngineStore(engine) };
};

const ids = (engine: any, table: string) => ((engine.tables.get(table) ?? []) as any[]).map((row) => row.id);

describe('[#39905] oauthGrantEngineStore', () => {
  it('reads a model in the provider\'s field names, filtered on the mapped columns', async () => {
    const { store } = await seed();
    const row: any = await store.findOne({
      model: 'oauthConsent',
      where: [
        { field: 'id', value: 'c1' },
        { field: 'userId', value: 'u1' },
      ],
    });
    expect(row).toMatchObject({ id: 'c1', clientId: 'cl_a', userId: 'u1', referenceId: 'org_1' });
    expect(row).not.toHaveProperty('user_id');
    expect(await store.findOne({ model: 'oauthConsent', where: [{ field: 'id', value: 'c1' }, { field: 'userId', value: 'u2' }] })).toBeNull();
    const many = await store.findMany({ model: 'oauthConsent', where: [{ field: 'clientId', value: 'cl_a' }] });
    expect((many as any[]).map((r) => r.userId).sort()).toEqual(['u1', 'u2']);
  });

  it('deletes one row, and many by an "in" clause, touching nothing else', async () => {
    const { engine, store } = await seed();
    await store.delete({ model: 'oauthConsent', where: [{ field: 'id', value: 'c1' }] });
    expect(ids(engine, 'sys_oauth_consent')).toEqual(['c2']);
    expect(
      await store.deleteMany({ model: 'oauthAccessToken', where: [{ field: 'refreshId', operator: 'in', value: ['r1', 'r2'] }] }),
    ).toBe(1);
    expect(ids(engine, 'sys_oauth_access_token')).toEqual(['a2']);
    expect(await store.deleteMany({ model: 'oauthRefreshToken', where: [{ field: 'id', operator: 'in', value: ['r1', 'r2'] }] })).toBe(2);
    expect(ids(engine, 'sys_oauth_refresh_token')).toEqual([]);
  });

  it('refuses a model the provider does not declare, and an operator other than eq and in, before reading', async () => {
    const { engine, store } = await seed();
    await expect(store.findMany({ model: 'user', where: [] })).rejects.toThrow(/OAuth provider's own models/);
    await expect(
      store.deleteMany({ model: 'oauthConsent', where: [{ field: 'userId', operator: 'ne', value: 'u1' }] }),
    ).rejects.toThrow(/"eq" and "in" only/);
    await expect(
      store.deleteMany({ model: 'oauthConsent', where: [{ field: 'userId', operator: 'in', value: 'u1' }] }),
    ).rejects.toThrow(/array of values/);
    expect(ids(engine, 'sys_oauth_consent')).toEqual(['c1', 'c2']);
  });
});
