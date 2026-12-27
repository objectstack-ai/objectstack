// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The identity-source stamp (`sys_user.source`) follows the stored account rows.
 *
 * Real `ObjectQL` over better-sqlite3 with this plugin's manifest, and a real
 * `AuthManager`.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AuthManager } from './auth-manager.js';
import { authIdentityObjects } from './manifest.js';
import { memoizeScrypt } from './__tests__/scrypt-memo.testkit';
// Paid at collection, not inside a clocked case: the source reaches these through dynamic imports.
import 'better-auth';
import 'better-auth/api';
import 'better-auth/plugins';
import '@objectstack/core/egress';

const SYSTEM = { context: { isSystem: true } } as never;

const scrypt = memoizeScrypt();
afterAll(scrypt.restore);

const engines: ObjectQL[] = [];
beforeEach(() => {
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) await engines.pop()!.destroy();
});

/** One user of `source`, who holds the accounts of `held`. */
async function deployment(source: string, held: string[] = []) {
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  await engine.syncSchemas();
  await engine.insert('sys_user', { id: 'u1', email: 'u1@example.com', name: 'U1', email_verified: true, source }, SYSTEM);
  for (const provider of held) {
    await engine.insert('sys_account', { id: `a_${provider}`, user_id: 'u1', provider_id: provider, account_id: 'u1' }, SYSTEM);
  }
  const manager = new AuthManager({
    secret: 'test-secret-at-least-32-chars-long-identity-source', baseUrl: 'http://localhost:3000', dataEngine: engine as never,
  } as never);
  return {
    link: async (providerId: string) => {
      const { internalAdapter } = (await manager.getAuthContext()) as any;
      await internalAdapter.linkAccount({ userId: 'u1', providerId, accountId: 'u1-linked' });
    },
    stamp: (providerId: string) =>
      (manager as unknown as { stampIdentitySource(account: unknown): Promise<void> }).stampIdentitySource({ userId: 'u1', providerId }),
    source: async () => ((await engine.find('sys_user', { where: { id: 'u1' } }, SYSTEM)) as any[])[0]?.source,
  };
}

describe('the identity-source stamp follows the stored account rows', () => {
  it.each([
    ['a stored federated account marks its user', 'env_native', [], 'okta', 'idp_provisioned'],
    ['a stored federated account beside a stored credential leaves its user', 'env_native', ['credential'], 'okta', 'env_native'],
    ['a stored credential marks its user', 'idp_provisioned', ['okta'], 'credential', 'env_native'],
  ])('%s', async (_name, before, held, linked, after) => {
    const t = await deployment(before, held);
    await t.link(linked);
    expect(await t.source()).toBe(after);
  });

  it.each([
    ['env_native', 'okta'],
    ['idp_provisioned', 'credential'],
  ])('an account the store does not hold leaves a user of source %s', async (source, provider) => {
    const t = await deployment(source);
    await t.stamp(provider);
    expect(await t.source()).toBe(source);
  });
});
