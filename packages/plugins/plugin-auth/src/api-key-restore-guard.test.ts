// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who may restore an API key revoked with a `revoked_reason` (an
 * administrator's forced password reset, or the end of its owner's membership
 * in the organization), driven through the real write path: a real `ObjectQL` engine over
 * SQLite, the real `SecurityPlugin` with the shipped permission sets (the owner
 * resolves `member_default` and its `sys_api_key_self` row scope, the platform
 * administrator holds the unscoped `admin_full_access` grant
 * `bootstrapPlatformAdmin` writes), the ADR-0092 D2 identity write guard with
 * the whitelists `auth-plugin.ts` registers, and the restore guard under test.
 *
 * The forced reset's own revocation (`revokeSessionsAndApiKeys`) and the key
 * door (`resolveApiKeyAdmission`) are the real ones too, so a case reads the
 * whole road: the reset stamps the reason, the owner is refused, the
 * administrator restores, and the key works again.
 *
 * Refusals are asserted on the ADR-0112 pair (`code` + `status`) and on the
 * row left unchanged; the message is read only for the restorer and the road
 * it must name.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import {
  hashApiKey,
  hasPlatformAdminStanding,
  resetPlatformAdminEmailMemo,
  resolveApiKeyAdmission,
  resolveUserAuthzGrants,
} from '@objectstack/core';
import { betterAuth } from 'better-auth';
import { SecurityPlugin, bootstrapPlatformAdmin } from '@objectstack/plugin-security';
import type { PluginContext } from '@objectstack/core';

import { authIdentityObjects } from './manifest.js';
import { registerIdentityWriteGuard, registerManagedUpdateWhitelist } from './identity-write-guard.js';
import { MANAGED_EXTENSION_EDITABLE_FIELDS } from './managed-extension-fields.js';
import { SYS_USER_PROFILE_EDIT_FIELDS } from './sys-user-writable-fields.js';
import {
  DEV_SEED_RETIRED_REVOKE_REASON,
  FORCED_RESET_REVOKE_REASON,
  revokeSessionsAndApiKeys,
  SSO_PROVIDER_DELETED_REVOKE_REASON,
} from './forced-reset-revocation.js';
import { MEMBERSHIP_ENDED_REVOKE_REASON } from './membership-ended-session.js';
import {
  ADMINISTRATOR_SUSPENDED_REVOKE_REASON,
  API_KEY_RESTORE_GUARD_PRIORITY,
  registerApiKeyRestoreGuard,
  type ApiKeyRestoreGuardOptions,
} from './api-key-restore-guard.js';
import { AuthPlugin } from './auth-plugin.js';
// Pays the first load of the egress module at collection, not inside a clocked test.
import '@objectstack/core/egress';
import {
  revokeDirectoryDeactivatedApiKeys,
  SCIM_DEACTIVATION_REVOKE_REASON,
} from './scim-deactivation-key-revocation.js';

const SYS = { context: { isSystem: true } } as any;
const ADMIN = 'usr_admin';
const OWNER = 'usr_owner';
/** How the transports hand a member to the engine: no grants, the baseline resolves from the user id. */
const asOwner = { context: { userId: OWNER, positions: [], permissions: [] } } as any;
/** The platform administrator: the unscoped `admin_full_access` grant, as `resolveAuthzContext` resolves it. */
const asAdmin = { context: { userId: ADMIN, positions: [], permissions: ['admin_full_access'] } } as any;

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  resetPlatformAdminEmailMemo();
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

/** Engine + shipped permission sets + the hook chain `auth-plugin.ts` registers for `sys_api_key`. */
async function rig(guard: Partial<ApiKeyRestoreGuardOptions> = {}): Promise<ObjectQL> {
  resetPlatformAdminEmailMemo();
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engines.push(engine);
  let manifest: { objects?: unknown[]; permissions?: unknown[] } = {};
  const services: Record<string, unknown> = {
    manifest: { register: (m: any) => { manifest = m; } },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        type === 'permission'
          ? ((manifest.permissions as any[]) ?? []).find((p) => p?.name === name) ?? null
          : engine.getSchema(name) ?? null,
      list: async (type?: string) =>
        type === undefined || type === 'permission' ? [...((manifest.permissions as unknown[]) ?? [])] : [],
    },
  };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    hook: vi.fn(),
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const security = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await security.init(ctx);
  engine.registerApp({
    id: 'com.objectstack.qa.api-key-restore-guard',
    name: 'API key restore guard',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [
      ...authIdentityObjects,
      ...((manifest.objects ?? []) as any[]).filter((o) =>
        ['sys_position', 'sys_user_position', 'sys_position_permission_set', 'sys_user_permission_set'].includes(o?.name)),
    ],
  } as any);
  await engine.syncSchemas();
  // [ADR-0131 D3/D5] The Default Organization a `single` boot creates before
  // `kernel:ready` (AuthPlugin's invariant); it owns the promotion's grant.
  await engine.insert('sys_organization', { id: 'org_default', name: 'Default Organization', slug: 'default' }, SYS);
  await security.start(ctx);
  vi.spyOn((engine as any).logger, 'warn').mockImplementation(() => undefined);

  // The `kernel:ready` registrations of `auth-plugin.ts`, in its order.
  registerManagedUpdateWhitelist('sys_user', SYS_USER_PROFILE_EDIT_FIELDS);
  for (const [object, fields] of Object.entries(MANAGED_EXTENSION_EDITABLE_FIELDS)) {
    if (object !== 'sys_user') registerManagedUpdateWhitelist(object, fields);
  }
  registerIdentityWriteGuard(engine, { packageId: 'test.identity-write-guard' });
  registerApiKeyRestoreGuard(engine, { packageId: 'test.api-key-restore-guard', ...guard });

  for (const [id, createdAt] of [[ADMIN, '2025-01-01T00:00:00.000Z'], [OWNER, '2025-03-01T00:00:00.000Z']]) {
    await engine.insert(
      'sys_user', { id, email: `${id}@keys.example`, name: id, created_at: createdAt, email_verified: true, banned: false }, SYS,
    );
    await engine.insert(
      'sys_account', { id: `acc_${id}`, user_id: id, account_id: `${id}@keys.example`, provider_id: 'credential' }, SYS,
    );
  }
  const boot = await bootstrapPlatformAdmin(engine, (manifest.permissions ?? []) as any[]);
  expect(boot).toMatchObject({ adminPromoted: true, adminUserId: ADMIN });
  return engine;
}

/** Mint a key the way `POST /api/v1/keys` writes the row (system context, hash only). */
async function mint(engine: ObjectQL, id: string, owner = OWNER): Promise<string> {
  const raw = `osk_${id}_${'x'.repeat(24)}`;
  await engine.insert(
    'sys_api_key',
    { id, name: id, key: hashApiKey(raw), prefix: raw.slice(0, 12), user_id: owner, revoked: false },
    SYS,
  );
  return raw;
}

const row = async (engine: ObjectQL, id: string): Promise<{ revoked: boolean; revoked_reason: string | null }> => {
  const found = ((await engine.find('sys_api_key', { where: { id }, ...SYS })) as any[])[0];
  return { revoked: found.revoked === true || found.revoked === 1, revoked_reason: found.revoked_reason ?? null };
};

const refusalOf = async (write: Promise<unknown>): Promise<any> => write.then(() => undefined, (e: unknown) => e);

/** The key door's verdict for a raw key: `admitted`, or the lifecycle refusal's code and message. */
async function door(engine: ObjectQL, raw: string): Promise<{ outcome: string; code?: string; message?: string }> {
  const admission = await resolveApiKeyAdmission(engine, { 'x-api-key': raw }, Date.now(), undefined, undefined, undefined);
  if (admission.outcome === 'lifecycle') {
    return { outcome: 'lifecycle', code: admission.refusal.code, message: admission.refusal.message };
  }
  return { outcome: admission.outcome };
}

describe('the forced reset stamps the reason, and only a platform administrator restores such a key', () => {
  it('the forced reset revokes the key and stamps admin_password_reset; a key already revoked keeps no reason', async () => {
    const engine = await rig();
    await mint(engine, 'key_live');
    await mint(engine, 'key_owner_revoked');
    await engine.update('sys_api_key', { id: 'key_owner_revoked', revoked: true }, asOwner);

    const outcome = await revokeSessionsAndApiKeys(engine as any, OWNER);

    expect(outcome).toMatchObject({ apiKeys: 1, failed: 0 });
    expect(await row(engine, 'key_live')).toEqual({ revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON });
    // Not written by the reset, so its reason stays the truthful one: none.
    expect(await row(engine, 'key_owner_revoked')).toEqual({ revoked: true, revoked_reason: null });
  });

  it('the owner\'s restore of a reset-revoked key is refused 403 PERMISSION_DENIED, naming the restorer and the new-key road', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_reset');
    await revokeSessionsAndApiKeys(engine as any, OWNER);

    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_reset', revoked: false }, asOwner));

    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(String(err.message)).toContain('forced password reset');
    expect(String(err.message)).toContain('platform administrator');
    expect(String(err.message)).toContain('POST /api/v1/keys');
    // Refused, not merely reported: the row and the key are as the reset left them.
    expect(await row(engine, 'key_reset')).toEqual({ revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON });
    expect((await door(engine, raw)).code).toBe('API_KEY_REVOKED');
  });

  it('a platform administrator restores it: the write lands, the reason clears, and the key works again', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_reset');
    await revokeSessionsAndApiKeys(engine as any, OWNER);

    await engine.update('sys_api_key', { id: 'key_reset', revoked: false }, asAdmin);

    expect(await row(engine, 'key_reset')).toEqual({ revoked: false, revoked_reason: null });
    expect((await door(engine, raw)).outcome).toBe('admitted');
  });

  it('CONTROL: the owner revokes and restores a plain key as before, and no reason is ever recorded', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_plain');

    await engine.update('sys_api_key', { id: 'key_plain', revoked: true }, asOwner);
    expect(await row(engine, 'key_plain')).toEqual({ revoked: true, revoked_reason: null });
    expect((await door(engine, raw)).code).toBe('API_KEY_REVOKED');

    await engine.update('sys_api_key', { id: 'key_plain', revoked: false }, asOwner);
    expect(await row(engine, 'key_plain')).toEqual({ revoked: false, revoked_reason: null });
    expect((await door(engine, raw)).outcome).toBe('admitted');
  });

  it('the owner re-revoking a reset-revoked key keeps the reason, so the restore after it is still refused', async () => {
    const engine = await rig();
    await mint(engine, 'key_reset');
    await revokeSessionsAndApiKeys(engine as any, OWNER);

    await engine.update('sys_api_key', { id: 'key_reset', revoked: true }, asOwner);
    expect(await row(engine, 'key_reset')).toEqual({ revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON });

    // The reason sent by the caller is not a write it may make (readonly, not on the D2 whitelist).
    await engine.update('sys_api_key', { id: 'key_reset', revoked: true, revoked_reason: null }, asOwner);
    expect(await row(engine, 'key_reset')).toEqual({ revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON });

    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_reset', revoked: false }, asOwner));
    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(await row(engine, 'key_reset')).toEqual({ revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON });
  });

  it('the key door names the restorer per reason: a platform administrator only after a forced reset', async () => {
    const engine = await rig();
    const resetRaw = await mint(engine, 'key_reset');
    await revokeSessionsAndApiKeys(engine as any, OWNER);
    const plainRaw = await mint(engine, 'key_plain');
    await engine.update('sys_api_key', { id: 'key_plain', revoked: true }, asOwner);

    const reset = await door(engine, resetRaw);
    const plain = await door(engine, plainRaw);

    expect([reset.code, plain.code]).toEqual(['API_KEY_REVOKED', 'API_KEY_REVOKED']);
    expect(reset.message).toMatch(/Only a platform administrator can restore it/);
    expect(reset.message).not.toMatch(/owner/i);
    expect(plain.message).toMatch(/Its owner or a platform administrator can restore it/);
  });
});

describe('a key a deleted SSO provider suspended is restored by its owner, signed in again, or a platform administrator', () => {
  /** The suspension a provider delete runs for a user it left with no sign-in method (`suspendStrandedUsers`). */
  const suspend = (engine: ObjectQL) =>
    revokeSessionsAndApiKeys(engine as any, OWNER, { reason: SSO_PROVIDER_DELETED_REVOKE_REASON, accessOnly: true });

  it('the suspension revokes the key and stamps sso_provider_deleted; the owner, signed in again, restores it and it works', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_sso');
    expect(await suspend(engine)).toMatchObject({ apiKeys: 1, failed: 0 });
    expect(await row(engine, 'key_sso')).toEqual({ revoked: true, revoked_reason: SSO_PROVIDER_DELETED_REVOKE_REASON });
    expect((await door(engine, raw)).code).toBe('API_KEY_REVOKED');

    // A user-context write as the owner is one only a signed-in owner makes.
    await engine.update('sys_api_key', { id: 'key_sso', revoked: false }, asOwner);
    expect(await row(engine, 'key_sso')).toEqual({ revoked: false, revoked_reason: null });
    expect((await door(engine, raw)).outcome).toBe('admitted');
  });

  it('a platform administrator restores it too: the reason clears and the key works again', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_sso');
    await suspend(engine);
    await engine.update('sys_api_key', { id: 'key_sso', revoked: false }, asAdmin);
    expect(await row(engine, 'key_sso')).toEqual({ revoked: false, revoked_reason: null });
    expect((await door(engine, raw)).outcome).toBe('admitted');
  });

  it('a caller who is neither its owner nor a platform administrator is refused, even holding admin_full_access in the request', async () => {
    const engine = await rig();
    await mint(engine, 'key_sso');
    await suspend(engine);
    // The row scope is open to this caller (the grant rides the request), but no standing backs it.
    const asOther = { context: { userId: 'usr_other', positions: [], permissions: ['admin_full_access'] } } as any;
    expect(await hasPlatformAdminStanding(engine as any, 'usr_other')).toBe(false);
    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_sso', revoked: false }, asOther));
    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(await row(engine, 'key_sso')).toEqual({ revoked: true, revoked_reason: SSO_PROVIDER_DELETED_REVOKE_REASON });
  });

  it('CONTROL: a key revoked for another reason is not restored by the owner on this road', async () => {
    const engine = await rig();
    await mint(engine, 'key_reset');
    await revokeSessionsAndApiKeys(engine as any, OWNER);
    // The suspension does not overwrite a reason a key already carries.
    await suspend(engine);
    expect(await row(engine, 'key_reset')).toEqual({ revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON });
    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_reset', revoked: false }, asOwner));
    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(await row(engine, 'key_reset')).toEqual({ revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON });
  });

  it('the owner re-revoking a suspended key keeps the reason; the key door names both restorers', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_sso');
    await suspend(engine);
    await engine.update('sys_api_key', { id: 'key_sso', revoked: true }, asOwner);
    expect(await row(engine, 'key_sso')).toEqual({ revoked: true, revoked_reason: SSO_PROVIDER_DELETED_REVOKE_REASON });
    const verdict = await door(engine, raw);
    expect(verdict.code).toBe('API_KEY_REVOKED');
    expect(verdict.message).toMatch(/SSO provider its owner signed in through was deleted/);
    expect(verdict.message).toMatch(/Its owner can restore it after signing in again, or a platform administrator can/);
  });
});

describe('the development-seed retirement stamps its own reason, and holds the key as a forced reset does', () => {
  // `dev-seed-credential-retirement.ts` runs the forced reset's revocation
  // with `reason: DEV_SEED_RETIRED_REVOKE_REASON`; the row says no
  // administrator reset anything, and the restore stays a platform
  // administrator's act.
  const retire = (engine: ObjectQL) =>
    revokeSessionsAndApiKeys(engine as any, OWNER, { reason: DEV_SEED_RETIRED_REVOKE_REASON });

  it('the retirement revokes the key and stamps dev_seed_retired, never admin_password_reset', async () => {
    expect(DEV_SEED_RETIRED_REVOKE_REASON).toBe('dev_seed_retired');
    const engine = await rig();
    await mint(engine, 'key_live');
    await mint(engine, 'key_owner_revoked');
    await engine.update('sys_api_key', { id: 'key_owner_revoked', revoked: true }, asOwner);

    expect(await retire(engine)).toMatchObject({ apiKeys: 1, failed: 0 });

    expect(await row(engine, 'key_live')).toEqual({ revoked: true, revoked_reason: DEV_SEED_RETIRED_REVOKE_REASON });
    expect(await row(engine, 'key_owner_revoked')).toEqual({ revoked: true, revoked_reason: null });
  });

  it('the owner\'s restore of a retired key is refused 403 PERMISSION_DENIED, naming the development seed, the restorer and the new-key road', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_retired');
    await retire(engine);

    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_retired', revoked: false }, asOwner));

    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(String(err.message)).toContain('development seed password');
    expect(String(err.message)).not.toContain('forced password reset');
    expect(String(err.message)).toContain('only a platform administrator can restore it');
    expect(String(err.message)).toContain('POST /api/v1/keys');
    expect(await row(engine, 'key_retired')).toEqual({ revoked: true, revoked_reason: DEV_SEED_RETIRED_REVOKE_REASON });
    expect((await door(engine, raw)).code).toBe('API_KEY_REVOKED');
  });

  it('a platform administrator restores it: the write lands, the reason clears, and the key works again', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_retired');
    await retire(engine);

    await engine.update('sys_api_key', { id: 'key_retired', revoked: false }, asAdmin);

    expect(await row(engine, 'key_retired')).toEqual({ revoked: false, revoked_reason: null });
    expect((await door(engine, raw)).outcome).toBe('admitted');
  });

  it('the key door names the development seed and a platform administrator as the only restorer', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_retired');
    await retire(engine);

    const retired = await door(engine, raw);

    expect(retired.code).toBe('API_KEY_REVOKED');
    expect(retired.message).toMatch(/development seed password\. Only a platform administrator can restore it/);
    expect(retired.message).not.toMatch(/owner|forced password reset/i);
  });
});

describe('a multi-row update is judged row by row, on each row\'s own pre-image', () => {
  it('the owner\'s batch restore that includes a reset-revoked key is refused whole: neither row moves', async () => {
    const engine = await rig();
    await mint(engine, 'key_reset');
    await revokeSessionsAndApiKeys(engine as any, OWNER);
    await mint(engine, 'key_plain');
    await engine.update('sys_api_key', { id: 'key_plain', revoked: true }, asOwner);

    const err = await refusalOf(engine.update(
      'sys_api_key', { revoked: false }, { where: { user_id: OWNER, revoked: true }, multi: true, ...asOwner },
    ));

    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(await row(engine, 'key_reset')).toEqual({ revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON });
    expect(await row(engine, 'key_plain')).toEqual({ revoked: true, revoked_reason: null });
  });

  it('the owner\'s batch restore of plain keys only is admitted (each row read by its own previous)', async () => {
    const engine = await rig();
    await mint(engine, 'key_a');
    await mint(engine, 'key_b');
    await engine.update('sys_api_key', { id: 'key_a', revoked: true }, asOwner);
    await engine.update('sys_api_key', { id: 'key_b', revoked: true }, asOwner);

    await engine.update('sys_api_key', { revoked: false }, { where: { user_id: OWNER, revoked: true }, multi: true, ...asOwner });

    expect([await row(engine, 'key_a'), await row(engine, 'key_b')]).toEqual([
      { revoked: false, revoked_reason: null },
      { revoked: false, revoked_reason: null },
    ]);
  });

  it('a platform administrator\'s batch restore clears the reason on every row it restores', async () => {
    const engine = await rig();
    await mint(engine, 'key_a');
    await mint(engine, 'key_b');
    await revokeSessionsAndApiKeys(engine as any, OWNER);

    await engine.update('sys_api_key', { revoked: false }, { where: { user_id: OWNER, revoked: true }, multi: true, ...asAdmin });

    expect([await row(engine, 'key_a'), await row(engine, 'key_b')]).toEqual([
      { revoked: false, revoked_reason: null },
      { revoked: false, revoked_reason: null },
    ]);
  });
});

describe('system-context writes are never refused', () => {
  it('a system un-revoke of a reset-revoked key lands and clears the reason; a system stamp leaves it', async () => {
    const engine = await rig();
    await mint(engine, 'key_reset');
    await revokeSessionsAndApiKeys(engine as any, OWNER);

    // The key door's `last_used_at` stamp shape: a system write that does not touch `revoked`.
    await engine.update('sys_api_key', { id: 'key_reset', last_used_at: new Date().toISOString() }, SYS);
    expect(await row(engine, 'key_reset')).toEqual({ revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON });

    await engine.update('sys_api_key', { id: 'key_reset', revoked: false }, SYS);
    expect(await row(engine, 'key_reset')).toEqual({ revoked: false, revoked_reason: null });
  });
});

describe('a key revoked because its owner\'s membership ended is restored by no one from a user context', () => {
  // The host's write (a control plane removing someone from the organization):
  // `revoked: true` with the reason, in the system context. The platform never
  // writes this reason itself.
  const revokeForMembershipEnd = (engine: ObjectQL, id: string) =>
    engine.update('sys_api_key', { id, revoked: true, revoked_reason: MEMBERSHIP_ENDED_REVOKE_REASON }, SYS);

  /** The engine context a transport builds for a user: the grants `resolveUserAuthzGrants` answers. */
  const contextOf = async (engine: ObjectQL, userId: string): Promise<any> => {
    const grants = await resolveUserAuthzGrants(engine, userId);
    return { context: { userId, positions: grants.positions, permissions: grants.permissions } };
  };

  // The second platform-admin anchor (ADR-0068 D2 as widened): a verified
  // `sys_user` whose email the deployment declares in OS_PLATFORM_OWNER_EMAIL.
  // It holds no `admin_full_access` grant row of its own.
  const OPERATOR = 'usr_operator';
  const OPERATOR_EMAIL = 'operator@keys.example';
  const OWNER_EMAIL_ENV = 'OS_PLATFORM_OWNER_EMAIL';
  let ambientOwnerEmail: string | undefined;
  beforeEach(() => {
    ambientOwnerEmail = process.env[OWNER_EMAIL_ENV];
    delete process.env[OWNER_EMAIL_ENV];
  });
  afterEach(() => {
    if (ambientOwnerEmail === undefined) delete process.env[OWNER_EMAIL_ENV];
    else process.env[OWNER_EMAIL_ENV] = ambientOwnerEmail;
    resetPlatformAdminEmailMemo();
  });
  async function declareOperator(engine: ObjectQL): Promise<void> {
    process.env[OWNER_EMAIL_ENV] = OPERATOR_EMAIL;
    resetPlatformAdminEmailMemo();
    await engine.insert(
      'sys_user',
      { id: OPERATOR, email: OPERATOR_EMAIL, name: OPERATOR, created_at: '2025-06-01T00:00:00.000Z', email_verified: true, banned: false },
      SYS,
    );
  }

  const MEMBERSHIP_ENDED_ROW = { revoked: true, revoked_reason: MEMBERSHIP_ENDED_REVOKE_REASON };

  it('the host\'s system write is stored with the reason, and the key stops working', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_left');

    await revokeForMembershipEnd(engine, 'key_left');

    expect(await row(engine, 'key_left')).toEqual(MEMBERSHIP_ENDED_ROW);
    expect((await door(engine, raw)).code).toBe('API_KEY_REVOKED');
  });

  it('the owner\'s restore is refused 403 PERMISSION_DENIED, naming the reason and the new-key road', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_left');
    await revokeForMembershipEnd(engine, 'key_left');

    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_left', revoked: false }, asOwner));

    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(String(err.message)).toContain('membership in the organization ended');
    expect(String(err.message)).toContain('POST /api/v1/keys');
    expect(await row(engine, 'key_left')).toEqual(MEMBERSHIP_ENDED_ROW);
    expect((await door(engine, raw)).code).toBe('API_KEY_REVOKED');
  });

  it('a platform administrator by grant (admin_full_access) is refused too, while the same caller restores a reset-revoked key', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_left');
    await revokeForMembershipEnd(engine, 'key_left');
    const admin = await contextOf(engine, ADMIN);
    expect(await hasPlatformAdminStanding(engine, ADMIN)).toBe(true);

    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_left', revoked: false }, admin));

    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(String(err.message)).toContain('membership in the organization ended');
    expect(await row(engine, 'key_left')).toEqual(MEMBERSHIP_ENDED_ROW);
    expect((await door(engine, raw)).code).toBe('API_KEY_REVOKED');

    // CONTROL: the refusal is the reason's, not a caller who cannot reach the row.
    await mint(engine, 'key_reset');
    await engine.update('sys_api_key', { id: 'key_reset', revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON }, SYS);
    await engine.update('sys_api_key', { id: 'key_reset', revoked: false }, admin);
    expect(await row(engine, 'key_reset')).toEqual({ revoked: false, revoked_reason: null });
  });

  it('a platform administrator by the declared-owner email anchor is refused too, while the same caller restores a reset-revoked key', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_left');
    await revokeForMembershipEnd(engine, 'key_left');
    await declareOperator(engine);
    const operator = await contextOf(engine, OPERATOR);
    expect(await hasPlatformAdminStanding(engine, OPERATOR)).toBe(true);

    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_left', revoked: false }, operator));

    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(String(err.message)).toContain('membership in the organization ended');
    expect(await row(engine, 'key_left')).toEqual(MEMBERSHIP_ENDED_ROW);
    expect((await door(engine, raw)).code).toBe('API_KEY_REVOKED');

    // CONTROL: the same caller reaches the row and holds the standing.
    await mint(engine, 'key_reset');
    await engine.update('sys_api_key', { id: 'key_reset', revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON }, SYS);
    await engine.update('sys_api_key', { id: 'key_reset', revoked: false }, operator);
    expect(await row(engine, 'key_reset')).toEqual({ revoked: false, revoked_reason: null });
  });

  it('re-revoking keeps the reason, and a smuggled clear is not a write the owner may make', async () => {
    const engine = await rig();
    await mint(engine, 'key_left');
    await revokeForMembershipEnd(engine, 'key_left');

    await engine.update('sys_api_key', { id: 'key_left', revoked: true }, asOwner);
    await engine.update('sys_api_key', { id: 'key_left', revoked: true, revoked_reason: null }, asOwner);
    expect(await row(engine, 'key_left')).toEqual(MEMBERSHIP_ENDED_ROW);

    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_left', revoked: false }, asOwner));
    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(await row(engine, 'key_left')).toEqual(MEMBERSHIP_ENDED_ROW);
  });

  it('a write of the reason alone (no `revoked` key) is refused to the owner and to both platform administrators, so no restore follows it', async () => {
    // The two-step road around a guard that judges un-revokes only: clear the
    // reason first, then restore a key that no longer carries one. The first
    // step never reaches the restore guard: `revoked_reason` is readonly and
    // off the ADR-0092 D2 whitelist, so the D2 guard strips it and refuses the
    // payload it leaves empty.
    const engine = await rig();
    const raw = await mint(engine, 'key_left');
    await revokeForMembershipEnd(engine, 'key_left');
    await declareOperator(engine);
    const callers: Array<[string, any]> = [
      ['owner', asOwner],
      ['platform administrator by grant', await contextOf(engine, ADMIN)],
      ['platform administrator by email anchor', await contextOf(engine, OPERATOR)],
    ];

    for (const [who, caller] of callers) {
      const clear = await refusalOf(engine.update('sys_api_key', { id: 'key_left', revoked_reason: null }, caller));
      expect({ who, code: clear?.code, status: clear?.status }).toEqual({ who, code: 'PERMISSION_DENIED', status: 403 });
      expect(await row(engine, 'key_left')).toEqual(MEMBERSHIP_ENDED_ROW);

      const restore = await refusalOf(engine.update('sys_api_key', { id: 'key_left', revoked: false }, caller));
      expect({ who, code: restore?.code, status: restore?.status }).toEqual({ who, code: 'PERMISSION_DENIED', status: 403 });
      expect(String(restore.message)).toContain('membership in the organization ended');
      expect(await row(engine, 'key_left')).toEqual(MEMBERSHIP_ENDED_ROW);
    }
    expect((await door(engine, raw)).code).toBe('API_KEY_REVOKED');
  });

  it('a platform administrator\'s batch restore that includes such a key is refused whole: no row moves', async () => {
    const engine = await rig();
    await mint(engine, 'key_left');
    await revokeForMembershipEnd(engine, 'key_left');
    await mint(engine, 'key_plain');
    await engine.update('sys_api_key', { id: 'key_plain', revoked: true }, asOwner);
    const admin = await contextOf(engine, ADMIN);

    const err = await refusalOf(engine.update(
      'sys_api_key', { revoked: false }, { where: { user_id: OWNER, revoked: true }, multi: true, ...admin },
    ));

    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(await row(engine, 'key_left')).toEqual(MEMBERSHIP_ENDED_ROW);
    expect(await row(engine, 'key_plain')).toEqual({ revoked: true, revoked_reason: null });
  });

  it('a system-context un-revoke (the host re-admitting the key) lands and clears the reason', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_left');
    await revokeForMembershipEnd(engine, 'key_left');

    await engine.update('sys_api_key', { id: 'key_left', revoked: false }, SYS);

    expect(await row(engine, 'key_left')).toEqual({ revoked: false, revoked_reason: null });
    expect((await door(engine, raw)).outcome).toBe('admitted');
  });

  it('the key door says the key cannot be restored and names no restorer', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_left');
    await revokeForMembershipEnd(engine, 'key_left');

    const verdict = await door(engine, raw);

    expect(verdict.code).toBe('API_KEY_REVOKED');
    expect(verdict.message).toMatch(/membership in the organization ended, and it cannot be restored/);
    expect(verdict.message).not.toMatch(/can restore it/);
  });
});

describe('a key the directory deactivation revoked is restored by no one from a user context', () => {
  const DEACTIVATED_ROW = { revoked: true, revoked_reason: SCIM_DEACTIVATION_REVOKE_REASON };

  /** The engine context a transport builds for a user: the grants `resolveUserAuthzGrants` answers. */
  const contextOf = async (engine: ObjectQL, userId: string): Promise<any> => {
    const grants = await resolveUserAuthzGrants(engine, userId);
    return { context: { userId, positions: grants.positions, permissions: grants.permissions } };
  };

  it('the deactivation revokes every key the user owns with scim_deactivated, restamping a reason someone could lift', async () => {
    const engine = await rig();
    const liveRaw = await mint(engine, 'key_live');
    await mint(engine, 'key_owner_revoked');
    await engine.update('sys_api_key', { id: 'key_owner_revoked', revoked: true }, asOwner);
    await mint(engine, 'key_reset');
    await engine.update('sys_api_key', { id: 'key_reset', revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON }, SYS);
    await mint(engine, 'key_suspended');
    await engine.update('sys_api_key', { id: 'key_suspended', revoked: true, revoked_reason: ADMINISTRATOR_SUSPENDED_REVOKE_REASON }, SYS);
    await mint(engine, 'key_left');
    await engine.update('sys_api_key', { id: 'key_left', revoked: true, revoked_reason: MEMBERSHIP_ENDED_REVOKE_REASON }, SYS);
    const otherRaw = await mint(engine, 'key_other', ADMIN);

    const outcome = await revokeDirectoryDeactivatedApiKeys(engine as any, OWNER);

    expect(outcome).toEqual({ apiKeys: 4, failed: 0, complete: true });
    // A live key, and every key someone could restore, ends at the reason no one lifts.
    for (const id of ['key_live', 'key_owner_revoked', 'key_reset', 'key_suspended']) {
      expect({ id, ...(await row(engine, id)) }).toEqual({ id, ...DEACTIVATED_ROW });
    }
    // A key no one restores already keeps the reason it carries.
    expect(await row(engine, 'key_left')).toEqual({ revoked: true, revoked_reason: MEMBERSHIP_ENDED_REVOKE_REASON });
    // Another user's key is not the deactivated user's.
    expect(await row(engine, 'key_other')).toEqual({ revoked: false, revoked_reason: null });
    expect((await door(engine, otherRaw)).outcome).toBe('admitted');
    expect((await door(engine, liveRaw)).code).toBe('API_KEY_REVOKED');

    // Idempotent: a second pass finds nothing left to write.
    expect(await revokeDirectoryDeactivatedApiKeys(engine as any, OWNER)).toEqual({ apiKeys: 0, failed: 0, complete: true });
  });

  it('a write that does not land is counted, and the outcome is never complete', async () => {
    const engine = await rig();
    await mint(engine, 'key_a');
    await mint(engine, 'key_b');
    const refusing = {
      find: (...args: Parameters<ObjectQL['find']>) => engine.find(...args),
      update: async (...args: Parameters<ObjectQL['update']>) => {
        if ((args[1] as { id?: unknown }).id === 'key_b') throw new Error('write refused (test)');
        return engine.update(...args);
      },
    };

    const outcome = await revokeDirectoryDeactivatedApiKeys(refusing, OWNER);

    expect(outcome).toEqual({ apiKeys: 1, failed: 1, complete: false });
    expect(await row(engine, 'key_a')).toEqual(DEACTIVATED_ROW);
    expect(await row(engine, 'key_b')).toEqual({ revoked: false, revoked_reason: null });
    // No read surface at all is never reported as complete.
    expect(await revokeDirectoryDeactivatedApiKeys({ update: refusing.update }, OWNER))
      .toEqual({ apiKeys: 0, failed: 0, complete: false });
  });

  it('the owner\'s restore is refused 403 PERMISSION_DENIED, naming the directory and the new-key road', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_live');
    await revokeDirectoryDeactivatedApiKeys(engine as any, OWNER);

    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_live', revoked: false }, asOwner));

    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(String(err.message)).toContain('directory deactivated its owner');
    expect(String(err.message)).toContain('POST /api/v1/keys');
    expect(await row(engine, 'key_live')).toEqual(DEACTIVATED_ROW);
    expect((await door(engine, raw)).code).toBe('API_KEY_REVOKED');
  });

  it('a platform administrator by grant (admin_full_access) is refused too, while the same caller restores a reset-revoked key', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_live');
    await revokeDirectoryDeactivatedApiKeys(engine as any, OWNER);
    const admin = await contextOf(engine, ADMIN);
    expect(await hasPlatformAdminStanding(engine, ADMIN)).toBe(true);

    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_live', revoked: false }, admin));

    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(String(err.message)).toContain('directory deactivated its owner');
    expect(await row(engine, 'key_live')).toEqual(DEACTIVATED_ROW);
    expect((await door(engine, raw)).code).toBe('API_KEY_REVOKED');

    // CONTROL: the refusal is the reason's, not a caller who cannot reach the row or lacks the standing.
    await mint(engine, 'key_reset');
    await engine.update('sys_api_key', { id: 'key_reset', revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON }, SYS);
    await engine.update('sys_api_key', { id: 'key_reset', revoked: false }, admin);
    expect(await row(engine, 'key_reset')).toEqual({ revoked: false, revoked_reason: null });
  });

  it('re-revoking keeps the reason, an administrator\'s revoke included, and the restore after it is still refused', async () => {
    const engine = await rig();
    await mint(engine, 'key_live');
    await revokeDirectoryDeactivatedApiKeys(engine as any, OWNER);
    const admin = await contextOf(engine, ADMIN);

    await engine.update('sys_api_key', { id: 'key_live', revoked: true }, asOwner);
    await engine.update('sys_api_key', { id: 'key_live', revoked: true, revoked_reason: null }, asOwner);
    // Rule 4 never replaces a stored reason with one a platform administrator could lift.
    await engine.update('sys_api_key', { id: 'key_live', revoked: true }, admin);
    expect(await row(engine, 'key_live')).toEqual(DEACTIVATED_ROW);

    for (const [who, caller] of [['owner', asOwner], ['platform administrator', admin]] as Array<[string, any]>) {
      const err = await refusalOf(engine.update('sys_api_key', { id: 'key_live', revoked: false }, caller));
      expect({ who, code: err?.code, status: err?.status }).toEqual({ who, code: 'PERMISSION_DENIED', status: 403 });
    }
    expect(await row(engine, 'key_live')).toEqual(DEACTIVATED_ROW);
  });

  it('the key door says the key cannot be restored and names no restorer', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_live');
    await revokeDirectoryDeactivatedApiKeys(engine as any, OWNER);

    const verdict = await door(engine, raw);

    expect(verdict.code).toBe('API_KEY_REVOKED');
    expect(verdict.message).toMatch(/directory deactivated its owner, and it cannot be restored/);
    expect(verdict.message).not.toMatch(/can restore it/);
  });
});

describe('[objectstack-ai/cloud#3820, card 2] a platform administrator\'s revoke of someone else\'s key holds against its owner', () => {
  const SUSPENDED = ADMINISTRATOR_SUSPENDED_REVOKE_REASON;
  /** The host's write when it stops a key itself (an administrator console acting in the system context). */
  const suspendAsHost = (engine: ObjectQL, id: string) =>
    engine.update('sys_api_key', { id, revoked: true, revoked_reason: SUSPENDED }, SYS);

  it('⭐ the revoke records administrator_suspended; the owner\'s restore is refused; a platform administrator restores it and the key works again', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_agent');
    expect((await door(engine, raw)).outcome, 'the control: the key works').toBe('admitted');

    await engine.update('sys_api_key', { id: 'key_agent', revoked: true }, asAdmin);

    expect(await row(engine, 'key_agent')).toEqual({ revoked: true, revoked_reason: SUSPENDED });
    const verdict = await door(engine, raw);
    expect(verdict.code, 'refused on the very next call').toBe('API_KEY_REVOKED');
    expect(verdict.message).toMatch(/suspended by a platform administrator\. Only a platform administrator can restore it/);

    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_agent', revoked: false }, asOwner));
    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    expect(String(err.message)).toContain('suspended by a platform administrator');
    expect(String(err.message)).toContain('POST /api/v1/keys');
    expect(await row(engine, 'key_agent'), 'refused, not reported: the row is as the administrator left it')
      .toEqual({ revoked: true, revoked_reason: SUSPENDED });
    expect((await door(engine, raw)).code).toBe('API_KEY_REVOKED');

    await engine.update('sys_api_key', { id: 'key_agent', revoked: false }, asAdmin);

    expect(await row(engine, 'key_agent')).toEqual({ revoked: false, revoked_reason: null });
    expect((await door(engine, raw)).outcome, 'resumed, the same key works with no re-issue').toBe('admitted');
  });

  it('CONTROL: a platform administrator\'s revoke of their OWN key records no reason, as the owner\'s does', async () => {
    const engine = await rig();
    await mint(engine, 'key_admin_own', ADMIN);

    await engine.update('sys_api_key', { id: 'key_admin_own', revoked: true }, asAdmin);

    expect(await row(engine, 'key_admin_own')).toEqual({ revoked: true, revoked_reason: null });
  });

  it('a key its owner revoked, revoked again by a platform administrator, is suspended: the owner can no longer restore it', async () => {
    const engine = await rig();
    await mint(engine, 'key_plain');
    await engine.update('sys_api_key', { id: 'key_plain', revoked: true }, asOwner);
    expect(await row(engine, 'key_plain')).toEqual({ revoked: true, revoked_reason: null });

    await engine.update('sys_api_key', { id: 'key_plain', revoked: true }, asAdmin);

    expect(await row(engine, 'key_plain')).toEqual({ revoked: true, revoked_reason: SUSPENDED });
    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_plain', revoked: false }, asOwner));
    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
  });

  it('the owner re-revoking a suspended key keeps the reason, and a smuggled clear is not a write the owner may make', async () => {
    const engine = await rig();
    await mint(engine, 'key_agent');
    await engine.update('sys_api_key', { id: 'key_agent', revoked: true }, asAdmin);

    await engine.update('sys_api_key', { id: 'key_agent', revoked: true }, asOwner);
    await engine.update('sys_api_key', { id: 'key_agent', revoked: true, revoked_reason: null }, asOwner);

    expect(await row(engine, 'key_agent')).toEqual({ revoked: true, revoked_reason: SUSPENDED });
    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_agent', revoked: false }, asOwner));
    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
  });

  it('an administrator\'s revoke never replaces a reason the key already carries: revoked for a membership end stays final', async () => {
    const engine = await rig();
    await mint(engine, 'key_left');
    await engine.update('sys_api_key', { id: 'key_left', revoked: true, revoked_reason: MEMBERSHIP_ENDED_REVOKE_REASON }, SYS);
    await mint(engine, 'key_reset');
    await revokeSessionsAndApiKeys(engine as any, OWNER);

    await engine.update('sys_api_key', { id: 'key_left', revoked: true }, asAdmin);
    await engine.update('sys_api_key', { id: 'key_reset', revoked: true }, asAdmin);

    expect(await row(engine, 'key_left')).toEqual({ revoked: true, revoked_reason: MEMBERSHIP_ENDED_REVOKE_REASON });
    expect(await row(engine, 'key_reset')).toEqual({ revoked: true, revoked_reason: FORCED_RESET_REVOKE_REASON });
    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_left', revoked: false }, asAdmin));
    expect({ code: err?.code, status: err?.status }, 'still restored by no one from a user context')
      .toEqual({ code: 'PERMISSION_DENIED', status: 403 });
  });

  it('a host\'s system-context suspension is stored as written and holds the same way', async () => {
    const engine = await rig();
    const raw = await mint(engine, 'key_agent');

    await suspendAsHost(engine, 'key_agent');

    expect(await row(engine, 'key_agent')).toEqual({ revoked: true, revoked_reason: SUSPENDED });
    expect((await door(engine, raw)).code).toBe('API_KEY_REVOKED');
    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_agent', revoked: false }, asOwner));
    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    await engine.update('sys_api_key', { id: 'key_agent', revoked: false }, asAdmin);
    expect((await door(engine, raw)).outcome).toBe('admitted');
  });

  it('a platform administrator\'s multi-row revoke of plain keys suspends every row it matches', async () => {
    const engine = await rig();
    await mint(engine, 'key_a');
    await mint(engine, 'key_b');

    await engine.update('sys_api_key', { revoked: true }, { where: { user_id: OWNER }, multi: true, ...asAdmin });

    expect([await row(engine, 'key_a'), await row(engine, 'key_b')]).toEqual([
      { revoked: true, revoked_reason: SUSPENDED },
      { revoked: true, revoked_reason: SUSPENDED },
    ]);
  });

  it('a multi-row revoke matching a plain key and a key that carries a reason is refused whole, whichever row comes first', async () => {
    for (const [first, second] of [['key_a_left', 'key_b_plain'], ['key_a_plain', 'key_b_left']]) {
      const engine = await rig();
      const left = first.endsWith('_left') ? first : second;
      const plain = first.endsWith('_plain') ? first : second;
      await mint(engine, first);
      await mint(engine, second);
      await engine.update('sys_api_key', { id: left, revoked: true, revoked_reason: MEMBERSHIP_ENDED_REVOKE_REASON }, SYS);

      const err = await refusalOf(engine.update('sys_api_key', { revoked: true }, { where: { user_id: OWNER }, multi: true, ...asAdmin }));

      expect({ order: [first, second], code: err?.code, status: err?.status })
        .toEqual({ order: [first, second], code: 'VALIDATION_ERROR', status: 400 });
      expect(String(err.message)).toContain('Revoke those keys separately');
      expect(await row(engine, left), 'the reason the key carried is kept').toEqual({ revoked: true, revoked_reason: MEMBERSHIP_ENDED_REVOKE_REASON });
      expect(await row(engine, plain), 'and nothing else moved').toEqual({ revoked: false, revoked_reason: null });
    }
  });
});

describe('a caller a session admitted restores a key only while that session holds in the store', () => {
  const SESSION = 'ses_owner';
  const withSession = (sessionId?: string) => ({
    // As the request's own resolution marks it (`admitted-session.ts`, `@objectstack/core`).
    context: { ...asOwner.context, [Symbol.for('objectstack.core.admittedSession')]: { sessionId, userId: OWNER } },
  }) as any;

  async function stopped(session: Record<string, unknown> = {}, guard: Partial<ApiKeyRestoreGuardOptions> = {}): Promise<ObjectQL> {
    const engine = await rig(guard);
    for (const id of ['key_a', 'key_b']) {
      await mint(engine, id);
      await engine.update('sys_api_key', { id, revoked: true }, asOwner);
    }
    await engine.insert('sys_session', {
      id: SESSION, token: 'tok', user_id: OWNER, expires_at: new Date(Date.now() + 60_000), ...session,
    }, SYS);
    return engine;
  }
  const sessionReads = (engine: ObjectQL) => vi.spyOn(engine, 'find').mock.calls.filter(([object]) => object === 'sys_session').length;
  const revoked = async (engine: ObjectQL) => [(await row(engine, 'key_a')).revoked, (await row(engine, 'key_b')).revoked];

  it('a session that holds: restored, asked once', async () => {
    const engine = await stopped();
    vi.spyOn(engine, 'find');
    await engine.update('sys_api_key', { id: 'key_a', revoked: false }, withSession(SESSION));
    expect(sessionReads(engine)).toBe(1);
    expect(await revoked(engine)).toEqual([false, true]);
  });

  it.each([
    ['is stamped ended', { revoked_at: new Date() }],
    ['has expired', { expires_at: new Date(Date.now() - 1000) }],
    ['is another user\'s', { user_id: ADMIN }],
  ])('a session that %s: 401, and the row stays', async (_label, session) => {
    const engine = await stopped(session);
    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_a', revoked: false }, withSession(SESSION)));
    expect({ code: err?.code, status: err?.status }).toEqual({ code: 'UNAUTHENTICATED', status: 401 });
    expect(await revoked(engine)).toEqual([true, true]);
  });

  it('a session whose row is gone: 401; one that cannot be read, or that names no row: 503; the row stays', async () => {
    const engine = await stopped();
    const ask = async (sessionId?: string) =>
      (await refusalOf(engine.update('sys_api_key', { id: 'key_a', revoked: false }, withSession(sessionId))))?.status;
    expect(await ask('ses_gone')).toBe(401);
    expect(await ask(undefined)).toBe(503);
    const real = engine.find.bind(engine);
    vi.spyOn(engine, 'find').mockImplementation(((object: string, ...rest: any[]) => {
      if (object === 'sys_session') throw new Error('store down');
      return (real as any)(object, ...rest);
    }) as any);
    expect(await ask(SESSION)).toBe(503);
    expect(await revoked(engine)).toEqual([true, true]);
  });

  it('a host whose auth instance keeps its sessions outside `sys_session`: that instance is asked', async () => {
    const kv = new Map<string, string>();
    const auth = betterAuth({
      secret: 'test-secret-at-least-32-chars-long',
      baseURL: 'http://localhost:3000',
      secondaryStorage: {
        get: async (key) => kv.get(key) ?? null,
        set: async (key, value) => void kv.set(key, value),
        delete: async (key) => void kv.delete(key),
        getAndDelete: async (key) => {
          const value = kv.get(key) ?? null;
          kv.delete(key);
          return value;
        },
        increment: async (key) => {
          const next = Number(kv.get(key) ?? 0) + 1;
          kv.set(key, String(next));
          return next;
        },
      },
    });
    const instance = await auth.$context;
    let answered: () => Promise<unknown> = async () => instance;
    const engine = await rig({ authContext: () => answered() });
    await mint(engine, 'key_a');
    const { id, token } = await instance.internalAdapter.createSession(OWNER);
    const { id: othersId } = await instance.internalAdapter.createSession(ADMIN);
    const ask = async (sessionId: string) => {
      await engine.update('sys_api_key', { id: 'key_a', revoked: true }, asOwner);
      const refusal = await refusalOf(engine.update('sys_api_key', { id: 'key_a', revoked: false }, withSession(sessionId)));
      return [refusal?.status, (await row(engine, 'key_a')).revoked];
    };

    expect(await ask(id), 'live').toEqual([undefined, false]);
    expect(await ask(othersId), 'another user\'s').toEqual([401, true]);
    for (const [label, broken] of [
      ['a store that is down', async () => ({ internalAdapter: { listSessions: async () => { throw new Error('store down'); } } })],
      ['an instance that lists no sessions', async () => ({ internalAdapter: {} })],
      ['an instance that is not reachable', async () => undefined],
    ] as const) {
      answered = broken;
      expect(await ask(id), label).toEqual([503, true]);
    }
    answered = async () => instance;
    await instance.internalAdapter.deleteSession(token);
    expect(await ask(id), 'ended').toEqual([401, true]);
  });

  it('a row that is there answers alone: the auth instance is asked only when there is none', async () => {
    const authContext = vi.fn(async () => ({
      internalAdapter: { listSessions: async () => [{ id: SESSION, userId: OWNER, expiresAt: new Date(Date.now() + 60_000) }] },
    }));
    const engine = await stopped({ revoked_at: new Date() }, { authContext });
    const ask = () => refusalOf(engine.update('sys_api_key', { id: 'key_a', revoked: false }, withSession(SESSION)));
    expect((await ask())?.status, 'stamped ended').toBe(401);
    await engine.update('sys_session', { id: SESSION, revoked_at: null, expires_at: new Date(Date.now() - 1000) }, SYS);
    expect((await ask())?.status, 'expired').toBe(401);
    expect(authContext).not.toHaveBeenCalled();
    await engine.delete('sys_session', { where: { id: SESSION }, ...SYS });
    expect(await ask()).toBeUndefined();
    expect(authContext).toHaveBeenCalledTimes(1);
  });

  it('a write by condition is asked once, and refused whole', async () => {
    const engine = await stopped();
    vi.spyOn(engine, 'find');
    const restoreBoth = () => engine.update('sys_api_key', { revoked: false }, {
      where: { id: { $in: ['key_a', 'key_b'] } }, multi: true, ...withSession(SESSION),
    } as any);
    await restoreBoth();
    expect(sessionReads(engine)).toBe(1);
    expect(await revoked(engine)).toEqual([false, false]);
    for (const id of ['key_a', 'key_b']) await engine.update('sys_api_key', { id, revoked: true }, asOwner);
    await engine.update('sys_session', { id: SESSION, revoked_at: new Date() }, SYS);
    expect((await refusalOf(restoreBoth()))?.status).toBe(401);
    expect(await revoked(engine)).toEqual([true, true]);
  });

  it('never asked: a revoke, a write to a key that is not revoked, a system write, a caller with no session', async () => {
    const engine = await stopped({ revoked_at: new Date() });
    await engine.update('sys_api_key', { id: 'key_a', revoked: true }, withSession(SESSION));
    await engine.update('sys_api_key', { id: 'key_a', revoked: false }, SYS);
    await engine.update('sys_api_key', { id: 'key_a', revoked: false }, withSession(SESSION));
    await engine.update('sys_api_key', { id: 'key_b', revoked: false }, asOwner);
    expect(await revoked(engine)).toEqual([false, false]);
  });

  it('asked too: an elevated write made for the request; and a context that lost the mark is refused 503', async () => {
    const engine = await stopped({ revoked_at: new Date() });
    const restore = async (context: Record<string, unknown>) =>
      (await refusalOf(engine.update('sys_api_key', { id: 'key_a', revoked: false }, { context } as any)))?.status;
    expect(await restore({ ...withSession(SESSION).context, isSystem: true })).toBe(401);
    expect(await restore({ ...asOwner.context, accessToken: 'tok' })).toBe(503);
    expect(await revoked(engine)).toEqual([true, true]);
  });

  it('the refusals of the guard answer first', async () => {
    const engine = await stopped({ revoked_at: new Date() });
    await engine.update('sys_api_key', { id: 'key_a', revoked_reason: MEMBERSHIP_ENDED_REVOKE_REASON }, SYS);
    const err = await refusalOf(engine.update('sys_api_key', { id: 'key_a', revoked: false }, withSession(SESSION)));
    expect(err?.status).toBe(403);
  });

  it('`expires_at`, `scopes` and `user_id` stay closed to a user\'s write', async () => {
    const engine = await stopped();
    const read = async () => {
      const [found] = (await engine.find('sys_api_key', { where: { id: 'key_a' }, ...SYS })) as any[];
      return [found.expires_at ?? null, found.scopes ?? null, found.user_id];
    };
    const before = await read();
    const closed = { expires_at: new Date(Date.now() + 9e9), scopes: '["admin_full_access"]', user_id: ADMIN };
    for (const caller of [withSession(SESSION), asAdmin]) {
      for (const [field, value] of Object.entries(closed)) {
        await refusalOf(engine.update('sys_api_key', { id: 'key_a', [field]: value }, caller));
      }
      await refusalOf(engine.update('sys_api_key', { id: 'key_a', revoked: true, ...closed }, caller));
    }
    expect(await read()).toEqual(before);
  });
});

describe('auth-plugin registers the guard on `kernel:ready`, after the ADR-0092 D2 guard', () => {
  it('one beforeUpdate hook on sys_api_key, at a priority after the identity write guard', async () => {
    const registered: Array<{ event: string; handler: any; options: any }> = [];
    const engine = {
      registerHook: (event: string, handler: unknown, options: any) => { registered.push({ event, handler, options }); },
      getSchema: () => undefined,
      find: async () => [],
    };
    const ready: Array<() => Promise<void>> = [];
    const ctx = {
      registerService: vi.fn(),
      getService: vi.fn((name: string): any => {
        if (name === 'manifest') return { register: vi.fn() };
        if (name === 'objectql') return engine;
        return undefined;
      }),
      getServices: vi.fn(() => new Map()),
      hook: vi.fn((name: string, handler: () => Promise<void>) => { if (name === 'kernel:ready') ready.push(handler); }),
      trigger: vi.fn(),
      logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
      getKernel: vi.fn(),
    } as unknown as PluginContext;
    const plugin = new AuthPlugin({ secret: 'test-secret-at-least-32-chars-long', baseUrl: 'http://localhost:3000' });
    await plugin.init(ctx);
    await plugin.start(ctx);
    for (const handler of ready) {
      try { await handler(); } catch { /* other kernel:ready work needs services this double does not offer */ }
    }

    const restore = registered.filter((r) => r.options?.packageId === 'com.objectstack.plugin-auth.api-key-restore-guard');
    const d2 = registered.find(
      (r) => r.event === 'beforeUpdate' && r.options?.packageId === 'com.objectstack.plugin-auth.identity-write-guard',
    );
    expect(restore.map((r) => [r.event, r.options.object, r.options.priority])).toEqual([
      ['beforeUpdate', 'sys_api_key', API_KEY_RESTORE_GUARD_PRIORITY],
    ]);
    expect(d2?.options.priority).toBe(10);
    expect(API_KEY_RESTORE_GUARD_PRIORITY).toBeGreaterThan(d2!.options.priority);

    // It asks the plugin's own auth instance about a session no row stands for.
    const listSessions = vi.fn(async (userId: string) => [{ id: 'held', userId, expiresAt: new Date(Date.now() + 60_000) }]);
    vi.spyOn((plugin as any).authManager, 'getAuthContext').mockResolvedValue({ internalAdapter: { listSessions } });
    const data: Record<string, unknown> = { revoked: false };
    await restore[0]!.handler({
      object: 'sys_api_key', input: { data }, previous: { revoked: true, user_id: OWNER },
      session: { userId: OWNER, [Symbol.for('objectstack.core.admittedSession')]: { sessionId: 'held', userId: OWNER } },
    });
    expect(listSessions).toHaveBeenCalledWith(OWNER);
    expect(data.revoked_reason).toBeNull();
  });
});
