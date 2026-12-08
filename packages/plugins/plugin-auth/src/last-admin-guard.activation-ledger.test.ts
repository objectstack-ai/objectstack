// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0131 D3/D4, ADR-0126 §4] The last-administrator guard reads the two
 * facts the resolver derives a grant-anchored platform administrator from, in
 * the two places the resolver reads them: the `admin_full_access` DEFINITION
 * in the security catalog bound to the engine, and its SWITCH in the
 * activation ledger (`sys_metadata_activation`). A ledger write that would
 * switch the set off is judged like every other standing write — refused only
 * when it leaves nobody who can sign in (the both-ways pins live in
 * `last-admin-guard.re-pricing.test.ts`); these are the ledger half's own
 * edges, on a real ObjectQL engine over better-sqlite3 `:memory:`, so the
 * engine dispatches the hooks and the store decides how booleans come back.
 *
 * The platform-admin verdict the ledger halves answer to (#33082) is asked by
 * the two grant halves as well (#40107); their pins are the last block here,
 * on the same harness.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ADMIN_FULL_ACCESS } from '@objectstack/spec/identity';
import { resetPlatformAdminEmailMemo } from '@objectstack/core';

import { registerLastAdminGuard, type LastAdminGuardEngine } from './last-admin-guard.js';
import { bindTestSecurityCatalog } from './__tests__/security-catalog.testkit.js';

const SYSTEM = { context: { isSystem: true } } as const;
const text = { type: 'text' as const };
/** [ADR-0131 D5] The Default Organization (`slug = 'default'`), the owner of a grant that anchors under `single`. */
const DEFAULT_ORG = 'org_default';

const objects = [
  {
    name: 'sys_user',
    label: 'User',
    managedBy: 'better-auth',
    fields: {
      id: { ...text, name: 'id', primaryKey: true },
      name: { ...text, name: 'name' },
      email: { ...text, name: 'email' },
      email_verified: { name: 'email_verified', type: 'boolean' as const },
      banned: { name: 'banned', type: 'boolean' as const, readonly: true },
    },
  },
  {
    name: 'sys_member',
    label: 'Member',
    managedBy: 'better-auth',
    fields: {
      id: { ...text, name: 'id', primaryKey: true },
      user_id: { ...text, name: 'user_id' },
      organization_id: { ...text, name: 'organization_id' },
      role: { ...text, name: 'role' },
    },
  },
  // [ADR-0131 D5] The organization object, so the Default Organization the anchor reads exists.
  {
    name: 'sys_organization',
    label: 'Organization',
    managedBy: 'better-auth',
    fields: {
      id: { ...text, name: 'id', primaryKey: true },
      name: { ...text, name: 'name' },
      slug: { ...text, name: 'slug' },
    },
  },
  {
    name: 'sys_user_permission_set',
    label: 'User Permission Set',
    fields: {
      id: { ...text, name: 'id', primaryKey: true },
      user_id: { ...text, name: 'user_id' },
      permission_set_id: { ...text, name: 'permission_set_id' },
      permission_set: { ...text, name: 'permission_set' },
      organization_id: { ...text, name: 'organization_id' },
      valid_from: { name: 'valid_from', type: 'datetime' as const },
      valid_until: { name: 'valid_until', type: 'datetime' as const },
    },
  },
  {
    name: 'sys_metadata_activation',
    label: 'Metadata Activation',
    fields: {
      id: { ...text, name: 'id', primaryKey: true },
      metadata_type: { ...text, name: 'metadata_type' },
      name: { ...text, name: 'name' },
      package_id: { ...text, name: 'package_id' },
      active: { name: 'active', type: 'boolean' as const },
    },
  },
];

let engines: ObjectQL[] = [];
let ambient: Record<string, string | undefined> = {};
const ENV = ['OS_TENANCY_POSTURE', 'OS_MULTI_ORG_ENABLED', 'OS_PLATFORM_OWNER_EMAIL'];

beforeEach(() => {
  ambient = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  process.env.OS_TENANCY_POSTURE = 'single';
  delete process.env.OS_MULTI_ORG_ENABLED;
  delete process.env.OS_PLATFORM_OWNER_EMAIL;
  resetPlatformAdminEmailMemo();
});

afterEach(async () => {
  for (const [k, v] of Object.entries(ambient)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetPlatformAdminEmailMemo();
  const open = engines;
  engines = [];
  for (const e of open) {
    try { await e.destroy(); } catch { /* noop */ }
  }
});

interface Boot {
  /** The catalog's permission definitions; `undefined` binds no catalog at all. */
  permissions?: string[];
  /** Wrap the engine the GUARD reads through (hooks stay on the real one). */
  readThrough?: (engine: ObjectQL) => LastAdminGuardEngine;
}

async function boot(opts: Boot = { permissions: [ADMIN_FULL_ACCESS] }): Promise<ObjectQL> {
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  for (const o of objects) engine.registry.registerObject(o as never);
  await engine.syncSchemas();
  await engine.insert('sys_organization', { id: DEFAULT_ORG, name: 'Default Organization', slug: 'default' }, SYSTEM);
  const guardEngine = opts.readThrough?.(engine) ?? (engine as unknown as LastAdminGuardEngine);
  if (opts.permissions) {
    const catalog = { permissions: opts.permissions.map((name) => ({ name })) };
    bindTestSecurityCatalog(engine, catalog);
    bindTestSecurityCatalog(guardEngine, catalog);
  }
  registerLastAdminGuard(guardEngine, { packageId: 'test.last-admin-guard-ledger' });
  return engine;
}

async function seedGrantAdmin(engine: ObjectQL, id = 'usr_admin'): Promise<void> {
  await engine.insert('sys_user', { id, name: id, email: `${id}@corp.example`, banned: false }, SYSTEM);
  await engine.insert(
    'sys_user_permission_set',
    {
      id: `ups_${id}`,
      user_id: id,
      permission_set_id: 'ps_admin',
      permission_set: ADMIN_FULL_ACCESS,
      organization_id: DEFAULT_ORG,
    },
    SYSTEM,
  );
}

const ledgerRow = (id: string, metadataType: string, name: string, active: unknown) =>
  ({ id, metadata_type: metadataType, name, package_id: 'pkg', active });

const readLedger = async (engine: ObjectQL, id: string) =>
  (await engine.findOne('sys_metadata_activation', { where: { id } }, SYSTEM)) as Record<string, unknown> | null;

describe('[ADR-0131 D3] the ledger half — what a ledger write can and cannot take away', () => {
  it('refuses switching the last administrator\'s set off — the driver 0 spelling included', async () => {
    for (const active of [false, 0]) {
      const engine = await boot();
      await seedGrantAdmin(engine);
      await expect(
        engine.insert('sys_metadata_activation', ledgerRow('act_admin', 'permission', ADMIN_FULL_ACCESS, active), SYSTEM),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403, object: 'sys_metadata_activation' });
      expect(await readLedger(engine, 'act_admin')).toBeFalsy();
    }
  });

  it('CONTROL — another set, a position or a flow of the same name switched off, or the set switched ON, all land', async () => {
    const engine = await boot();
    await seedGrantAdmin(engine);
    const rows = [
      ledgerRow('act_other', 'permission', 'crm_full', false),
      ledgerRow('act_position', 'position', ADMIN_FULL_ACCESS, false),
      ledgerRow('act_flow', 'flow', ADMIN_FULL_ACCESS, false),
      ledgerRow('act_on', 'permission', ADMIN_FULL_ACCESS, true),
    ];
    for (const row of rows) {
      await expect(engine.insert('sys_metadata_activation', row, SYSTEM)).resolves.toBeDefined();
    }
    for (const row of rows) expect(await readLedger(engine, row.id)).toBeTruthy();
  });

  // [#33082] A second GRANT holder is no way back: switching the set off ends
  // every grant-anchored platform admin at once, theirs included.
  it('#33082 — a second admin_full_access holder does not make the switch-off safe: both lose it', async () => {
    const engine = await boot();
    await seedGrantAdmin(engine);
    await seedGrantAdmin(engine, 'usr_second');

    await expect(
      engine.insert('sys_metadata_activation', ledgerRow('act_admin', 'permission', ADMIN_FULL_ACCESS, false), SYSTEM),
    ).rejects.toThrow(/'usr_admin', 'usr_second'/);
    expect(await readLedger(engine, 'act_admin')).toBeFalsy();
  });

  it('#33082 — …and with an organization owner also standing, the platform verdict names both holders', async () => {
    const engine = await boot();
    await seedGrantAdmin(engine);
    await seedGrantAdmin(engine, 'usr_second');
    await engine.insert('sys_member', { id: 'mem_admin', user_id: 'usr_admin', organization_id: DEFAULT_ORG, role: 'owner' }, SYSTEM);

    await expect(
      engine.insert('sys_metadata_activation', ledgerRow('act_admin', 'permission', ADMIN_FULL_ACCESS, false), SYSTEM),
    ).rejects.toThrow(/'usr_admin', 'usr_second', who are the last platform administrators/);
    expect(await readLedger(engine, 'act_admin')).toBeFalsy();
  });

  // [#33082] An organization owner is an administrator who can sign in, but not
  // one who can switch the set back on: the activation door asks for
  // `manage_metadata`, which an organization's own sets do not carry under
  // `single`. So the ledger half also judges the platform-admin population.
  it('#33082 — the last platform admin who is also the organization owner cannot switch the set off', async () => {
    for (const active of [false, 0]) {
      const engine = await boot();
      await seedGrantAdmin(engine);
      await engine.insert('sys_member', { id: 'mem_admin', user_id: 'usr_admin', organization_id: DEFAULT_ORG, role: 'owner' }, SYSTEM);
      await expect(
        engine.insert('sys_metadata_activation', ledgerRow('act_admin', 'permission', ADMIN_FULL_ACCESS, active), SYSTEM),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403, object: 'sys_metadata_activation' });
      expect(await readLedger(engine, 'act_admin')).toBeFalsy();
    }
  });

  it('#33082 — another user who only owns an organization does not make the switch-off safe', async () => {
    const engine = await boot();
    await seedGrantAdmin(engine);
    await engine.insert('sys_user', { id: 'usr_owner', name: 'usr_owner', email: 'o@corp.example', banned: false }, SYSTEM);
    await engine.insert('sys_member', { id: 'mem_owner', user_id: 'usr_owner', organization_id: 'org_1', role: 'owner' }, SYSTEM);

    const refused = engine.insert('sys_metadata_activation', ledgerRow('act_admin', 'permission', ADMIN_FULL_ACCESS, false), SYSTEM);
    await expect(refused).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    await expect(refused).rejects.toThrow(/last platform administrator.*manage_metadata/s);
    expect(await readLedger(engine, 'act_admin')).toBeFalsy();
  });

  it('#33082 — the same refusal on an UPDATE that switches the existing row off', async () => {
    const engine = await boot();
    await seedGrantAdmin(engine);
    await engine.insert('sys_member', { id: 'mem_admin', user_id: 'usr_admin', organization_id: DEFAULT_ORG, role: 'owner' }, SYSTEM);
    await engine.insert('sys_metadata_activation', ledgerRow('act_admin', 'permission', ADMIN_FULL_ACCESS, true), SYSTEM);

    await expect(engine.update('sys_metadata_activation', { id: 'act_admin', active: false }, SYSTEM))
      .rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect((await readLedger(engine, 'act_admin'))?.active).toBeTruthy();
  });

  it('#33082 — a configured platform owner keeps a platform admin standing, so the switch-off lands', async () => {
    process.env.OS_PLATFORM_OWNER_EMAIL = 'owner@corp.example';
    resetPlatformAdminEmailMemo();
    const engine = await boot();
    await seedGrantAdmin(engine);
    await engine.insert('sys_user', { id: 'usr_cfg', name: 'usr_cfg', email: 'owner@corp.example', email_verified: true, banned: false }, SYSTEM);

    await expect(
      engine.insert('sys_metadata_activation', ledgerRow('act_admin', 'permission', ADMIN_FULL_ACCESS, false), SYSTEM),
    ).resolves.toBeDefined();
    // …and switching it back on lands too: the restore is never this verdict's case.
    await expect(engine.update('sys_metadata_activation', { id: 'act_admin', active: true }, SYSTEM)).resolves.toBeDefined();
    expect((await readLedger(engine, 'act_admin'))?.active).toBeTruthy();
  });

  it('#33082 — CONTROL: a configured platform owner who is banned is no way back, so the switch-off is refused', async () => {
    process.env.OS_PLATFORM_OWNER_EMAIL = 'owner@corp.example';
    resetPlatformAdminEmailMemo();
    const engine = await boot();
    await seedGrantAdmin(engine);
    await engine.insert('sys_user', { id: 'usr_cfg', name: 'usr_cfg', email: 'owner@corp.example', email_verified: true, banned: true }, SYSTEM);

    await expect(
      engine.insert('sys_metadata_activation', ledgerRow('act_admin', 'permission', ADMIN_FULL_ACCESS, false), SYSTEM),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  });

  it('a ledger read that fails refuses the write it was asked about — fail closed', async () => {
    const engine = await boot({
      permissions: [ADMIN_FULL_ACCESS],
      readThrough: (real) => ({
        registerHook: (event, handler, options) => real.registerHook(event, handler, options),
        find: async (object, query, options) => {
          if (object === 'sys_metadata_activation') throw new Error('the ledger is unreachable');
          return real.find(object, query as never, options as never) as never;
        },
      }),
    });
    await seedGrantAdmin(engine);
    await seedGrantAdmin(engine, 'usr_second');
    // Two administrators — this ban WOULD be legal. It is refused anyway.
    await expect(engine.update('sys_user', { id: 'usr_second', banned: true }, SYSTEM))
      .rejects.toThrow(/the ledger is unreachable/);
  });
});

describe('[ADR-0131 D3/D4] the emptied-not-fresh diagnosis reads the catalog and the ledger', () => {
  it('a switched-off set is an EMPTIED environment: a ban is refused, naming the switch', async () => {
    const engine = await boot();
    // Switched off before any grant names it: the guard reads a fresh environment then.
    await engine.insert('sys_metadata_activation', ledgerRow('act_admin', 'permission', ADMIN_FULL_ACCESS, false), SYSTEM);
    await seedGrantAdmin(engine);

    await expect(engine.update('sys_user', { id: 'usr_admin', banned: true }, SYSTEM))
      .rejects.toThrow(/switched OFF in 'sys_metadata_activation'/);
  });

  it('…and switching it back on is the way out: the restoring write lands', async () => {
    const engine = await boot();
    await engine.insert('sys_metadata_activation', ledgerRow('act_admin', 'permission', ADMIN_FULL_ACCESS, false), SYSTEM);
    await seedGrantAdmin(engine);

    await expect(engine.update('sys_metadata_activation', { id: 'act_admin', active: true }, SYSTEM)).resolves.toBeDefined();
    expect((await readLedger(engine, 'act_admin'))?.active).toBeTruthy();
  });

  it('a grant naming a set the catalog does not hold is DANGLING: the ban is refused, not waved through', async () => {
    const engine = await boot({ permissions: ['member_default'] });
    await seedGrantAdmin(engine);
    await expect(engine.update('sys_user', { id: 'usr_admin', banned: true }, SYSTEM))
      .rejects.toThrow(/security catalog does not hold/);
  });

  it('an engine with NO catalog bound counts no grant-anchored administrator — as the resolver grants none', async () => {
    const engine = await boot({});
    await seedGrantAdmin(engine);
    await expect(engine.update('sys_user', { id: 'usr_admin', banned: true }, SYSTEM))
      .rejects.toThrow(/security catalog does not hold/);
  });

  it('CONTROL — a genuinely fresh environment is still the bootstrap window', async () => {
    const engine = await boot();
    await engine.insert('sys_user', { id: 'usr_first', name: 'usr_first', email: 'f@corp.example', banned: false }, SYSTEM);
    await expect(engine.update('sys_user', { id: 'usr_first', banned: true }, SYSTEM)).resolves.toBeDefined();
  });
});

// [#40107] The grant halves answer to the PLATFORM-admin population too, as the
// ledger halves do (#33082): under `single` with no configured platform owner,
// an organization owner can sign in but cannot assign `admin_full_access` back
// or enter Studio, so ending the last platform admin's grant leaves nobody who
// can undo it. Unlike a switch-off, a grant write ends only its own row's
// standing, so a second unbanned holder is a way back.
describe('[#40107] the grant halves — the last platform admin\'s admin_full_access grant', () => {
  const GRANT = 'ups_usr_admin';
  const PAST = () => new Date(Date.now() - 86_400_000).toISOString();
  const revoke = (engine: ObjectQL, id = GRANT) => engine.delete('sys_user_permission_set', { where: { id }, ...SYSTEM });
  const edit = (engine: ObjectQL, patch: Record<string, unknown>) =>
    engine.update('sys_user_permission_set', { id: GRANT, ...patch }, SYSTEM);
  const readGrant = async (engine: ObjectQL, id = GRANT) =>
    (await engine.findOne('sys_user_permission_set', { where: { id } }, SYSTEM)) as Record<string, unknown> | null;
  const DENIED = { code: 'PERMISSION_DENIED', status: 403, object: 'sys_user_permission_set' };

  /** The stock single shape the card measured: the last grant holder also owns the Default Organization. */
  async function ownerAdmin(): Promise<ObjectQL> {
    const engine = await boot();
    await seedGrantAdmin(engine);
    await engine.insert('sys_member', { id: 'mem_admin', user_id: 'usr_admin', organization_id: DEFAULT_ORG, role: 'owner' }, SYSTEM);
    return engine;
  }

  it('deleting the last grant is refused while the admin still owns the Default Organization', async () => {
    const engine = await ownerAdmin();
    await expect(revoke(engine)).rejects.toMatchObject(DENIED);
    expect(await readGrant(engine)).toMatchObject({ user_id: 'usr_admin', permission_set: ADMIN_FULL_ACCESS });
  });

  it('…and while ANOTHER user owns an organization', async () => {
    const engine = await boot();
    await seedGrantAdmin(engine);
    await engine.insert('sys_user', { id: 'usr_owner', name: 'usr_owner', email: 'o@corp.example', banned: false }, SYSTEM);
    await engine.insert('sys_member', { id: 'mem_owner', user_id: 'usr_owner', organization_id: DEFAULT_ORG, role: 'owner' }, SYSTEM);
    await expect(revoke(engine)).rejects.toMatchObject(DENIED);
    expect(await readGrant(engine)).toBeTruthy();
  });

  it('a predicate (multi) delete sweeping the grant is refused the same way', async () => {
    const engine = await ownerAdmin();
    await expect(
      engine.delete('sys_user_permission_set', { where: { permission_set: ADMIN_FULL_ACCESS }, multi: true, ...SYSTEM }),
    ).rejects.toMatchObject(DENIED);
    expect(await readGrant(engine)).toBeTruthy();
  });

  it('every edit that stops the grant counting is refused: expired, re-pointed, re-scoped, re-homed onto a banned user', async () => {
    const engine = await ownerAdmin();
    await engine.insert('sys_user', { id: 'usr_banned', name: 'usr_banned', email: 'b@corp.example', banned: true }, SYSTEM);
    const edits: Array<Record<string, unknown>> = [
      { valid_until: PAST() },
      { valid_from: new Date(Date.now() + 86_400_000).toISOString() },
      { permission_set: 'member_default' },
      { organization_id: 'org_1' },
      { user_id: 'usr_banned' },
    ];
    for (const patch of edits) {
      await expect(edit(engine, patch), JSON.stringify(patch)).rejects.toMatchObject(DENIED);
    }
    expect(await readGrant(engine)).toMatchObject({ user_id: 'usr_admin', permission_set: ADMIN_FULL_ACCESS, organization_id: DEFAULT_ORG });
  });

  it('CONTROL — re-homing the grant onto another unbanned user lands: the standing moves, it does not end', async () => {
    const engine = await ownerAdmin();
    await engine.insert('sys_user', { id: 'usr_next', name: 'usr_next', email: 'n@corp.example', banned: false }, SYSTEM);
    await expect(edit(engine, { user_id: 'usr_next' })).resolves.toBeTruthy();
    expect((await readGrant(engine))?.user_id).toBe('usr_next');
  });

  it('CONTROL — a second unbanned holder is a way back: revoking a non-last grant lands', async () => {
    const engine = await ownerAdmin();
    await seedGrantAdmin(engine, 'usr_second');
    await expect(revoke(engine)).resolves.toBeDefined();
    expect(await readGrant(engine)).toBeFalsy();
    // …and the second holder's grant is now the last one.
    await expect(revoke(engine, 'ups_usr_second')).rejects.toMatchObject(DENIED);
  });

  it('…but a second holder who is banned is no way back', async () => {
    const engine = await ownerAdmin();
    await seedGrantAdmin(engine, 'usr_second');
    await engine.update('sys_user', { id: 'usr_second', banned: true }, SYSTEM);
    await expect(revoke(engine)).rejects.toMatchObject(DENIED);
  });

  it('CONTROL — a configured, verified platform owner keeps a platform admin standing, so the revoke lands', async () => {
    process.env.OS_PLATFORM_OWNER_EMAIL = 'owner@corp.example';
    resetPlatformAdminEmailMemo();
    const engine = await ownerAdmin();
    await engine.insert('sys_user', { id: 'usr_cfg', name: 'usr_cfg', email: 'owner@corp.example', email_verified: true, banned: false }, SYSTEM);
    await expect(revoke(engine)).resolves.toBeDefined();
    expect(await readGrant(engine)).toBeFalsy();
  });

  it('…but a configured platform owner who is banned is no way back', async () => {
    process.env.OS_PLATFORM_OWNER_EMAIL = 'owner@corp.example';
    resetPlatformAdminEmailMemo();
    const engine = await ownerAdmin();
    await engine.insert('sys_user', { id: 'usr_cfg', name: 'usr_cfg', email: 'owner@corp.example', email_verified: true, banned: true }, SYSTEM);
    await expect(revoke(engine)).rejects.toMatchObject(DENIED);
  });

  it('CONTROL — a grant that anchors nothing (another organization\'s) is revoked freely', async () => {
    const engine = await ownerAdmin();
    await engine.insert('sys_user', { id: 'usr_tenant', name: 'usr_tenant', email: 't@corp.example', banned: false }, SYSTEM);
    await engine.insert('sys_user_permission_set', {
      id: 'ups_tenant', user_id: 'usr_tenant', permission_set_id: 'ps_admin', permission_set: ADMIN_FULL_ACCESS, organization_id: 'org_1',
    }, SYSTEM);
    await expect(revoke(engine, 'ups_tenant')).resolves.toBeDefined();
  });

  it('CONTROL — under a walled posture no grant anchors, so the revoke lands beside an owner', async () => {
    process.env.OS_TENANCY_POSTURE = 'isolated';
    const engine = await ownerAdmin();
    await expect(revoke(engine)).resolves.toBeDefined();
    expect(await readGrant(engine)).toBeFalsy();
  });
});
