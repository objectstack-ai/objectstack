// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A membership that ends revokes the person's API keys of that organization,
 * and a return does not bring them back.
 *
 * Real `ObjectQL` over sqlite with the plugin's own objects, the hooks
 * `auth-plugin.ts` registers for these writes, and better-auth's own
 * `remove-member` and `leave` routes through a real `AuthManager`. A key's
 * verdict is the resolver's (`resolveAuthzContext`), which the transports ask:
 * it judges the key row and the owner's membership together.
 */

import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { hashApiKey, resolveApiKeyAdmission, resolveAuthzContext } from '@objectstack/core';
import '@objectstack/core/egress';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL } from '@objectstack/objectql';
import 'better-auth';
import 'better-auth/plugins/organization';
import { AuthManager } from './auth-manager';
import { inviteForAudienceGate } from './audience-gate-test-support';
import { registerApiKeyRestoreGuard } from './api-key-restore-guard';
import { registerIdentityWriteGuard, registerManagedUpdateWhitelist } from './identity-write-guard';
import { MANAGED_EXTENSION_EDITABLE_FIELDS } from './managed-extension-fields';
import { authIdentityObjects } from './manifest';
import {
  MEMBERSHIP_ENDED_REVOKE_REASON,
  registerMembershipEndedSessionTrigger,
  revokeApiKeysOfEndedMembership,
} from './membership-ended-session';
import { SCIM_DEACTIVATION_REVOKE_REASON } from './scim-deactivation-key-revocation';
import { sqliteEnginePool, type BootedSqliteEngine } from './__tests__/sqlite-engine-pool.testkit';

const BASE = 'http://localhost:3000/api/v1/auth';
const PASSWORD = 'S3cure!Passw0rd-43876';
const SYS = { context: { isSystem: true } } as const;
const ORG_A = 'org_a';
const ORG_B = 'org_b';
const ENDED = { revoked: true, revoked_reason: MEMBERSHIP_ENDED_REVOKE_REASON };
const LIVE = { revoked: false, revoked_reason: null };

/** The two grant tables the resolver reads beside the membership, empty here: plugin-security owns them. */
const grantTable = (name: string, set: string) => ({
  name,
  label: name,
  fields: Object.fromEntries(['id', 'user_id', set, 'organization_id', 'valid_from', 'valid_until', 'reason', 'granted_by']
    .map((field) => [field, { name: field, type: field.startsWith('valid_') ? 'datetime' : 'text', primaryKey: field === 'id' }])),
});

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

async function bootEngine(): Promise<BootedSqliteEngine> {
  const engine = new ObjectQL();
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  engine.registerDriver(driver, true);
  await engine.init();
  for (const object of [
    ...authIdentityObjects, grantTable('sys_user_position', 'position'), grantTable('sys_user_permission_set', 'permission_set'),
  ]) {
    engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
  }
  await engine.syncSchemas();
  await engine.insert('sys_organization', { id: ORG_A, name: 'Alpha', slug: 'default' }, SYS);
  await engine.insert('sys_organization', { id: ORG_B, name: 'Beta', slug: 'beta' }, SYS);
  for (const [object, fields] of Object.entries(MANAGED_EXTENSION_EDITABLE_FIELDS)) {
    registerManagedUpdateWhitelist(object, fields);
  }
  registerIdentityWriteGuard(engine, { packageId: 'test.identity-write-guard' });
  registerApiKeyRestoreGuard(engine, { packageId: 'test.api-key-restore-guard' });
  registerMembershipEndedSessionTrigger(engine as never, { packageId: 'test.membership-ended', logger });
  return { engine, driver };
}

const pool = sqliteEnginePool(bootEngine, { keepBootOrganizations: true });
afterEach(() => {
  pool.release();
  vi.restoreAllMocks();
  for (const fn of Object.values(logger)) fn.mockClear();
});
afterAll(pool.destroy);

async function person(engine: ObjectQL, id: string, ...orgs: string[]): Promise<string> {
  await engine.insert('sys_user', { id, email: `${id}@keys.example`, name: id, email_verified: true, banned: false }, SYS);
  for (const org of orgs) await join(engine, id, org);
  return id;
}

const join = (engine: ObjectQL, userId: string, org: string) =>
  engine.insert('sys_member', { id: `${userId}_${org}`, user_id: userId, organization_id: org, role: 'member' }, SYS);

const endMembership = (engine: ObjectQL, userId: string, org: string) =>
  engine.delete('sys_member', { where: { id: `${userId}_${org}` }, ...SYS } as never);

/** Mint a key the way `POST /api/v1/keys` writes the row (system context, hash only). */
async function mint(engine: ObjectQL, id: string, userId: string, org?: string, extra: object = {}): Promise<string> {
  const raw = `osk_${id}_${'x'.repeat(24)}`;
  await engine.insert('sys_api_key', {
    id, name: id, key: hashApiKey(raw), prefix: raw.slice(0, 12), user_id: userId, revoked: false,
    ...(org ? { active_organization_id: org } : {}), ...extra,
  }, SYS);
  return raw;
}

async function keyRow(engine: ObjectQL, id: string): Promise<{ revoked: boolean; revoked_reason: string | null }> {
  const row = (await engine.findOne('sys_api_key', { where: { id }, fields: ['id', 'revoked', 'revoked_reason'] }, SYS)) as Record<string, unknown>;
  return { revoked: row.revoked === true || row.revoked === 1, revoked_reason: (row.revoked_reason as string | null) ?? null };
}

/** The user the resolver admits the key as; `undefined` when it admits nobody, or the code it refuses the key with. */
async function admitted(engine: ObjectQL, raw: string): Promise<string | undefined> {
  try {
    return (await resolveAuthzContext({
      // No auth service holds this engine's policies, so there is no gate or key lifetime to bind.
      ql: engine as never, headers: { 'x-api-key': raw }, userAuthGates: undefined, apiKeyLifecycle: undefined,
    })).userId;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'API_KEY_REVOKED') return code;
    throw e;
  }
}

describe('better-auth\'s own routes', () => {
  async function deployment() {
    const engine = await pool.take();
    const manager = new AuthManager({
      secret: 'test-secret-at-least-32-chars-long-43876',
      baseUrl: 'http://localhost:3000',
      dataEngine: engine as never,
      plugins: { organization: true },
      logger,
    } as never);
    const post = (path: string, body: unknown, cookie?: string) => manager.handleRequest(new Request(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }));
    const signUp = async (name: string, role: string) => {
      const email = `${name}@keys.example`;
      const invitationId = await inviteForAudienceGate(manager, email);
      const res = await post('/sign-up/email', { email, password: PASSWORD, name, invitationId });
      expect(res.status, await res.clone().text()).toBe(200);
      const userId = String(((await res.json()) as { user: { id: string } }).user.id);
      await engine.insert('sys_member', { id: `${name}_a`, user_id: userId, organization_id: ORG_A, role }, SYS);
      const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
      return { userId, cookie };
    };
    return { engine, post, owner: await signUp('olga', 'owner'), member: await signUp('mia', 'member') };
  }

  it.each(['remove-member', 'leave'])('%s revokes the key; after a return the old key stays refused and a new one works', async (door) => {
    const { engine, post, owner, member } = await deployment();
    const old = await mint(engine, 'key_old', member.userId, ORG_A);
    const owners = await mint(engine, 'key_owner', owner.userId, ORG_A);
    expect(await admitted(engine, old)).toBe(member.userId);

    const res = door === 'leave'
      ? await post('/organization/leave', { organizationId: ORG_A }, member.cookie)
      : await post('/organization/remove-member', { memberIdOrEmail: 'mia_a', organizationId: ORG_A }, owner.cookie);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await keyRow(engine, 'key_old')).toEqual(ENDED);
    expect(await admitted(engine, old)).toBe('API_KEY_REVOKED');

    await join(engine, member.userId, ORG_A);
    expect(await admitted(engine, old), 'a return re-arms no key').toBe('API_KEY_REVOKED');
    expect(await admitted(engine, await mint(engine, 'key_new', member.userId, ORG_A))).toBe(member.userId);

    // Control: nobody else's key moved.
    expect(await admitted(engine, owners)).toBe(owner.userId);
    expect(logger.error).not.toHaveBeenCalled();
  });
});

describe('which keys the end of a membership revokes', () => {
  it('the keys of that organization, never those of another one, nor another person\'s', async () => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_A, ORG_B);
    await person(engine, 'usr_bob', ORG_A);
    await mint(engine, 'ann_a', 'usr_ann', ORG_A);
    const elsewhere = await mint(engine, 'ann_b', 'usr_ann', ORG_B);
    await mint(engine, 'bob_a', 'usr_bob', ORG_A);

    await endMembership(engine, 'usr_ann', ORG_A);
    expect(await keyRow(engine, 'ann_a')).toEqual(ENDED);
    expect(await keyRow(engine, 'ann_b')).toEqual(LIVE);
    expect(await keyRow(engine, 'bob_a')).toEqual(LIVE);
    expect(await admitted(engine, elsewhere)).toBe('usr_ann');
  });

  it('a key that names no organization only when no membership is left', async () => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_A, ORG_B);
    await mint(engine, 'ann_none', 'usr_ann');

    await endMembership(engine, 'usr_ann', ORG_A);
    expect(await keyRow(engine, 'ann_none')).toEqual(LIVE);
    await endMembership(engine, 'usr_ann', ORG_B);
    expect(await keyRow(engine, 'ann_none')).toEqual(ENDED);
  });

  it('a membership moved to another organization ends in the one it left; a role change ends none', async () => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_A);
    await mint(engine, 'ann_a', 'usr_ann', ORG_A);
    await mint(engine, 'ann_none', 'usr_ann');

    await engine.update('sys_member', { id: `usr_ann_${ORG_A}`, role: 'admin' }, SYS);
    expect(await keyRow(engine, 'ann_a')).toEqual(LIVE);
    await engine.update('sys_member', { id: `usr_ann_${ORG_A}`, organization_id: ORG_B }, SYS);
    expect(await keyRow(engine, 'ann_a')).toEqual(ENDED);
    expect(await keyRow(engine, 'ann_none')).toEqual(LIVE);
  });

  it('every member a bulk delete removes', async () => {
    const engine = await pool.take();
    for (const id of ['usr_ann', 'usr_bob']) {
      await person(engine, id, ORG_A);
      await mint(engine, `${id}_key`, id, ORG_A);
    }
    await engine.delete('sys_member', { where: { organization_id: ORG_A }, multi: true, ...SYS } as never);
    expect([await keyRow(engine, 'usr_ann_key'), await keyRow(engine, 'usr_bob_key')]).toEqual([ENDED, ENDED]);
  });

  it('every key, however many, over several pages', async () => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_B);
    for (let i = 0; i < 7; i++) await mint(engine, `ann_${i}`, 'usr_ann', ORG_A);
    expect(await revokeApiKeysOfEndedMembership(engine as never, { userId: 'usr_ann', organizationId: ORG_A }, { pageSize: 3 }))
      .toEqual({ revoked: 7, failed: 0, complete: true });
    // Run again, it finds nothing left to write.
    expect(await revokeApiKeysOfEndedMembership(engine as never, { userId: 'usr_ann', organizationId: ORG_A }))
      .toEqual({ revoked: 0, failed: 0, complete: true });
  });

  it('a key revoked earlier is restamped, so nobody can lift that revocation', async () => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_A);
    const raw = await mint(engine, 'by_owner', 'usr_ann', ORG_A, { revoked: true });
    await mint(engine, 'by_scim', 'usr_ann', ORG_A, { revoked: true, revoked_reason: SCIM_DEACTIVATION_REVOKE_REASON });

    await endMembership(engine, 'usr_ann', ORG_A);
    expect([await keyRow(engine, 'by_owner'), await keyRow(engine, 'by_scim')]).toEqual([ENDED, ENDED]);

    await join(engine, 'usr_ann', ORG_A);
    await expect(engine.update(
      'sys_api_key', { id: 'by_owner', revoked: false }, { context: { userId: 'usr_ann', positions: [], permissions: [] } } as never,
    )).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(await resolveApiKeyAdmission(engine as never, { 'x-api-key': raw }, Date.now(), undefined, undefined, undefined))
      .toMatchObject({ outcome: 'lifecycle', refusal: { code: 'API_KEY_REVOKED' } });
  });
});

describe('a revocation that does not finish', () => {
  /** Refuse `method` on `object`; everything else runs for real. */
  function refuse(engine: ObjectQL, method: 'find' | 'update', object: string): void {
    const target = engine as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const real = target[method]!.bind(engine);
    vi.spyOn(target, method).mockImplementation((name, ...rest) =>
      name === object ? Promise.reject(new Error(`${object} ${method} refused`)) : real(name, ...rest));
  }

  it.each([
    ['a refused key write', 'update', 'sys_api_key'],
    ['a refused key read', 'find', 'sys_api_key'],
    ['a refused membership read, for a key that names no organization', 'find', 'sys_member'],
  ] as const)('%s never fails the removal, and is reported once at error', async (_name, method, object) => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_A);
    await mint(engine, 'ann_none', 'usr_ann');
    refuse(engine, method, object);

    await endMembership(engine, 'usr_ann', ORG_A);
    vi.restoreAllMocks();
    expect(await engine.find('sys_member', { where: { user_id: 'usr_ann' } }, SYS)).toEqual([]);
    expect(await keyRow(engine, 'ann_none')).toEqual(LIVE);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0]![2]).toMatchObject({ object: 'sys_api_key', userId: 'usr_ann', organizationId: ORG_A, complete: false });
  });
});

describe('[#44539] the platform handler acts on the stored membership, whatever an app\'s hook answers', () => {
  const PACKAGE = 'app:answers';
  const other = { user_id: 'usr_bob', organization_id: ORG_B, id: `usr_bob_${ORG_B}` };
  const cases: [string, string[], (c: any) => void][] = [
    ['the pre-image edited, after the write', ['afterUpdate', 'afterDelete'], (c) => { Object.assign(c.previous, other); }],
    ['the pre-image edited, before the write', ['beforeUpdate', 'beforeDelete'], (c) => { Object.assign(c.previous, other); }],
    ['another row, and nothing on the input', ['afterUpdate', 'afterDelete'], (c) => {
      if (c.event === 'afterUpdate') c.result = other;
      c.previous = undefined;
      c.input.id = other.id;
      c.input.data = undefined;
    }],
  ];

  it.each(cases.flatMap(([label, events, hook]) => [1, 100, 1_000_000].map((priority) => ({ label, events, hook, priority }))))(
    '$label, at priority $priority', async ({ events, hook, priority }) => {
      const engine = await pool.take();
      await person(engine, 'usr_ann', ORG_A);
      await person(engine, 'usr_bob', ORG_B);
      await person(engine, 'usr_cat', ORG_A);
      await mint(engine, 'ann_a', 'usr_ann', ORG_A);
      await mint(engine, 'bob_b', 'usr_bob', ORG_B);
      await mint(engine, 'cat_a', 'usr_cat', ORG_A);
      for (const event of events) engine.registerHook(event, hook as never, { object: 'sys_member', priority, packageId: PACKAGE });
      try {
        await engine.update('sys_member', { id: `usr_ann_${ORG_A}`, organization_id: ORG_B }, SYS);
        await endMembership(engine, 'usr_cat', ORG_A);
      } finally {
        engine.unregisterHooksByPackage(PACKAGE);
      }
      expect(await keyRow(engine, 'ann_a')).toEqual(ENDED);
      expect(await keyRow(engine, 'cat_a')).toEqual(ENDED);
      expect(await keyRow(engine, 'bob_b')).toEqual(LIVE);
    });

  it('a role change moves no membership, whatever organization the answer and the input name', async () => {
    const engine = await pool.take();
    await person(engine, 'usr_ann', ORG_A);
    await mint(engine, 'ann_a', 'usr_ann', ORG_A);
    engine.registerHook('afterUpdate', ((c: any) => {
      c.result.organization_id = ORG_B;
      c.input.data.organization_id = ORG_B;
    }) as never, { object: 'sys_member', priority: 1, packageId: PACKAGE });
    try {
      await engine.update('sys_member', { id: `usr_ann_${ORG_A}`, role: 'admin' }, SYS);
    } finally {
      engine.unregisterHooksByPackage(PACKAGE);
    }
    expect(await keyRow(engine, 'ann_a')).toEqual(LIVE);
  });
});
