// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A write's tenant options never reach past the caller's organization wall
 * (ADR-0095 D1) — `write-option-tenant-keys-wall.ts`.
 *
 * Real stack: a real `ObjectQL` engine over two SQL driver families, the real
 * `SecurityPlugin` middleware, the `isolated` posture unless a cell says
 * otherwise, and two organizations with a row each. The write's option bag is
 * set by a `before*` hook — after every middleware has run — unless a cell
 * passes it in the write's own options, so the judgement pinned here is the
 * one the engine asks where it builds the driver's options.
 *
 * Pinned, on both drivers:
 * - the refusals, `403 PERMISSION_DENIED` on the ADR-0112 envelope, with the
 *   tables unchanged: an insert, a by-id update, a predicate update, a by-id
 *   delete, a predicate delete and a `purge` (the permanent delete) whose
 *   options name an organization the caller's wall does not admit, or clear
 *   the scope; under `group` against the membership set; and a bag a hook
 *   REPLACES rather than edits;
 * - the controls: options inside the wall are admitted, a purge included; a
 *   write that sets no option is unchanged; a platform operator on a
 *   posture-permitting object, a system context and the `single` posture are
 *   unaffected;
 * - a caller the wall denies, passing a tenant key in the write's own
 *   options: answered as with no key, except that a predicate delete naming
 *   a key is refused where with no key it matches nothing.
 *
 * Pinned under `group`, on driver-sql:
 * - on behalf of a delegator who is a member of the active organization only:
 *   an insert's landing keys, for one row and for several, hook-set or passed
 *   in-process, and a predicate update's and delete's keys are held to the
 *   delegator's verdict too, also, on an insert, for an exempt platform
 *   operator acting for that delegator. Controls: an on-behalf-of insert
 *   into the active organization, and an on-behalf-of by-id delete that sets
 *   no key;
 * - controls with callers acting for nobody: a `group` caller naming a
 *   sister membership, and an app-automation elevation's insert naming its
 *   caller's sister membership.
 *
 * Pinned under `group`, on driver-sql, for each way an app-authored elevation
 * runs a caller's envelope (an action body's mark, its scoped api, a hook's
 * `runAs: 'system'` api, a system hook's mark), on behalf of the same
 * delegator: the elevation is bounded by the delegator's organization reach as
 * well as the caller's (ADR-0090 D10) — an insert landing in, or naming, a
 * caller membership the delegator does not hold is refused; a predicate
 * update or delete naming it is refused, and with no key matches no row
 * outside the delegator's organizations; a by-id update of a row there is
 * not found; a read sees the delegator's organizations only; an active
 * organization the delegator is not a member of, and a delegator who does not
 * exist, refuse. Controls: the same caller acting for nobody, and the OAuth
 * agent arm (an agent acting for its own user), are unchanged.
 *
 * Pinned under `group`, on driver-sql, for an app-authored elevation acting
 * for a delegator:
 * - the OAuth agent arm whose user holds two memberships keeps its reach in
 *   both, on every route;
 * - an elevated envelope that names a delegator and carries no principal is
 *   refused, as the plain door refuses it; one that carries permission sets
 *   is bounded by the delegator;
 * - the recycle bin's `purge(entryId)` and `empty(object)`, which dispatch
 *   with neither a predicate nor an id: the OAuth agent arm answers as the
 *   same caller acting for nobody (the caller's own organizations, the scope
 *   the plain door's removal takes), a distinct delegator's elevation removes
 *   entries in the delegator's organizations only, and a delegator who is not
 *   a member of the active organization refuses;
 * - the cost: over 10 × (by-id update + find), the OAuth agent arm pays one
 *   existence read and one grants resolution of its delegator per operation
 *   beyond the same caller acting for nobody, which stays at its count.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { markAppAutomationElevation, resolveUserAuthzGrants } from '@objectstack/core';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import type { PermissionSet } from '@objectstack/spec/security';
import { SysOrganization, SysUser, SysMember } from '@objectstack/platform-objects/identity';
import { SysRecycleBin } from '@objectstack/platform-objects/system';
import { readSysUserRow } from './explain-engine.js';
import { SecurityPlugin } from './security-plugin.js';
import { SysPosition, SysPermissionSet, SysPositionPermissionSet } from './__tests__/legacy-catalog-objects.testkit.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { relaxTenantColumns } from './pre-18-tenant-column.testkit.js';

/** The caller's active organization. */
const OWN_ORG = 'org_a';
/** An organization the caller holds nothing in. */
const OTHER_ORG = 'org_b';
/** A second organization the caller belongs to, read under `group` only. */
const SISTER_ORG = 'org_c';

const FIELDS = {
  id: { name: 'id', type: 'text', primaryKey: true },
  name: { name: 'name', type: 'text' },
};

const OBJECTS = [
  // A public tenant object: Layer 0 walls every non-system caller on it.
  { name: 'qa_note', label: 'Note', fields: FIELDS },
  // A private object: its posture permits a platform operator to cross the wall.
  { name: 'qa_vault', label: 'Vault', access: { default: 'private' }, fields: FIELDS },
];

const MEMBER: PermissionSet = {
  name: 'member_default',
  label: 'Member',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, manageRecycleBin: true } },
} as unknown as PermissionSet;

const PLATFORM_ADMIN: PermissionSet = {
  name: 'admin_full_access',
  label: 'Platform Administrator',
  objects: {
    '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, viewAllRecords: true, modifyAllRecords: true },
  },
  systemPermissions: ['manage_platform_settings', 'manage_metadata'],
} as unknown as PermissionSet;

/** A private object is outside the `'*'` grant, so a delegator holds it by name. */
const VAULT_WRITER: PermissionSet = {
  name: 'qa_vault_writer',
  label: 'Vault writer',
  objects: { qa_vault: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
} as unknown as PermissionSet;

const SETS = [MEMBER, PLATFORM_ADMIN, VAULT_WRITER];

/** A person a caller acts for: a member of the caller's active organization only. */
const DELEGATOR = 'usr_delegator';
/** A person who is a member of the active organization and of its sister. */
const TWO_ORG_USER = 'usr_two_orgs';

const SYS_CTX = { isSystem: true, userId: 'usr_system', tenantId: OWN_ORG };
const MEMBER_CTX = { userId: 'usr_a', tenantId: OWN_ORG, positions: [], permissions: [], posture: 'MEMBER' };
const GROUP_CTX = { ...MEMBER_CTX, accessible_org_ids: [OWN_ORG, SISTER_ORG] };
const ADMIN_CTX = { userId: 'usr_admin', tenantId: OWN_ORG, positions: [], permissions: ['admin_full_access'], posture: 'PLATFORM_ADMIN' };

/** A caller under `group`, a member of both organizations, acting for the delegator. */
const OBO_CTX = { ...GROUP_CTX, onBehalfOf: { userId: DELEGATOR } };
/** A platform operator holding both organizations, acting for the delegator. */
const OBO_ADMIN_CTX = { ...ADMIN_CTX, accessible_org_ids: [OWN_ORG, OTHER_ORG], onBehalfOf: { userId: DELEGATOR } };
/** A caller the `isolated` wall denies: no active organization. */
const DENIED_CTX = { userId: 'usr_a', positions: [], permissions: [], posture: 'MEMBER', accessible_org_ids: [] };

type Posture = 'isolated' | 'group' | 'single';
type Bag = Record<string, unknown>;

const engines: ObjectQL[] = [];
afterEach(async () => {
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

interface Booted {
  engine: ObjectQL;
  /**
   * Set the option bag the `before*` hooks leave; `null` leaves it alone. With
   * `replace`, a hook hands back a new bag instead of editing the one it got.
   */
  setHookOptions: (keys: Bag | null, how?: { replace?: boolean }) => void;
  /** How many times a hook wrote the bag, so "the hook ran" is measured. */
  hookRuns: () => number;
  table: (name: string) => Promise<Array<Record<string, unknown>>>;
}

/**
 * `identity` stores the people an on-behalf-of context names: the delegator,
 * a member of the caller's active organization only, holding the private
 * object by name there.
 */
async function boot(
  makeDriver: () => unknown,
  posture: Posture = 'isolated',
  options: { identity?: boolean; recycleBin?: boolean } = {},
): Promise<Booted> {
  const engine = new ObjectQL();
  engine.registerDriver(makeDriver() as never, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.write-option-tenant-keys-wall',
    name: 'Write option tenant keys wall',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: options.identity
      ? [
          SysPosition, SysPermissionSet, SysPositionPermissionSet, SysUserPosition, SysUserPermissionSet,
          SysOrganization, SysUser, SysMember,
          ...(options.recycleBin ? [SysRecycleBin] : []),
          ...OBJECTS,
        ]
      : OBJECTS,
  } as never);
  await engine.syncSchemas();
  engines.push(engine);
  if (options.identity) await seedDelegator(engine);

  let hookKeys: Bag | null = null;
  let replaceBag = false;
  let runs = 0;
  const hook = (async (ctx: { input: { options?: Bag; data?: Bag } }) => {
    if (hookKeys === null) return;
    runs++;
    if (replaceBag) ctx.input.options = { ...(ctx.input.options ?? {}), ...hookKeys };
    else {
      ctx.input.options = ctx.input.options ?? {};
      Object.assign(ctx.input.options, hookKeys);
    }
    // Every cell judges the option alone: the row names no organization.
    if (ctx.input.data && typeof ctx.input.data === 'object') delete ctx.input.data.organization_id;
  }) as never;
  for (const object of ['qa_note', 'qa_vault']) {
    engine.on('beforeInsert', object, hook);
    engine.on('beforeUpdate', object, hook);
    engine.on('beforeDelete', object, hook);
  }

  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? SETS.find((s: any) => s?.name === name) : engine.getSchema(name)) ?? null,
      list: async () => SETS,
    },
  };
  if (posture !== 'single') {
    services['org-scoping'] = { name: 'com.objectstack.org-scoping' };
    services.tenancy = { posture };
  }
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    // `kernel:ready` never fires here: the plugin's platform bootstrap is not
    // started, so no case destroys the engine under its reads.
    hook: () => undefined,
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);

  for (const object of ['qa_note', 'qa_vault']) {
    await engine.insert(
      object,
      [
        { id: 'a1', name: 'own', organization_id: OWN_ORG },
        { id: 'b1', name: 'other', organization_id: OTHER_ORG },
      ],
      { context: SYS_CTX } as never,
    );
  }

  const table = async (name: string) => {
    const driver = (engine as unknown as { getDriver(o: string): { knex: unknown } }).getDriver(name);
    const knex = driver.knex as (t: string) => { select: (...c: string[]) => Promise<Array<Record<string, unknown>>> };
    const rows = await knex(name).select('id', 'name', 'organization_id');
    return [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  };

  return {
    engine,
    setHookOptions: (keys, how) => { hookKeys = keys; replaceBag = how?.replace === true; },
    hookRuns: () => runs,
    table,
  };
}

/** The delegator, stored as the on-behalf-of prologue reads them back. */
async function seedDelegator(engine: ObjectQL): Promise<void> {
  // The organization-less permission-set catalogue row exists only on a store
  // built before 18.x: that table is this store's.
  await relaxTenantColumns(engine as never, ['sys_permission_set']);
  for (const id of [OWN_ORG, OTHER_ORG, SISTER_ORG]) {
    await engine.insert('sys_organization', { id, name: id, slug: id }, { context: SYS_CTX } as never);
  }
  await engine.insert('sys_user', { id: DELEGATOR, name: DELEGATOR, email: 'delegator@example.test' }, { context: SYS_CTX } as never);
  await engine.insert('sys_member', { id: 'mem_delegator', user_id: DELEGATOR, organization_id: OWN_ORG, role: 'member' }, { context: SYS_CTX } as never);
  await engine.insert('sys_user', { id: TWO_ORG_USER, name: TWO_ORG_USER, email: 'two@example.test' }, { context: SYS_CTX } as never);
  for (const organization_id of [OWN_ORG, SISTER_ORG]) {
    await engine.insert('sys_member', { id: `mem_two_${organization_id}`, user_id: TWO_ORG_USER, organization_id, role: 'member' }, { context: SYS_CTX } as never);
  }
  const driver = (engine as unknown as { getDriver(x: string): { create(x: string, r: Record<string, unknown>): Promise<unknown> } }).getDriver('sys_permission_set');
  await driver.create('sys_permission_set', {
    id: 'ps_qa_vault_writer', name: 'qa_vault_writer', label: 'Vault writer', organization_id: null, managed_by: 'admin', active: true,
    object_permissions: JSON.stringify({}), system_permissions: JSON.stringify([]),
  });
  await engine.insert(
    'sys_user_permission_set',
    { id: 'ups_delegator', user_id: DELEGATOR, permission_set: 'qa_vault_writer', organization_id: OWN_ORG },
    { context: SYS_CTX } as never,
  );
}

const DRIVERS: Array<[string, () => unknown]> = [
  ['driver-sql (better-sqlite3 :memory:)', () =>
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never)],
  ['driver-sqlite-wasm (:memory:)', () => new SqliteWasmDriver({ filename: ':memory:' } as never)],
];

interface Outcome { ok: boolean; value?: unknown; code?: string; status?: number; message?: string }

const attempt = async (run: () => Promise<unknown>): Promise<Outcome> => {
  try {
    return { ok: true, value: await run() };
  } catch (e) {
    const err = e as { code?: string; statusCode?: number; status?: number; message?: string };
    return { ok: false, code: err.code, status: err.statusCode ?? err.status, message: String(err.message ?? e) };
  }
};

/** The refusal, on the ADR-0112 envelope: never a narrowed success, never a bare throw. */
const expectRefused = (outcome: Outcome) => {
  expect(outcome.ok, `expected a refusal, got a completed write: ${JSON.stringify(outcome.value)}`).toBe(false);
  expect(outcome.code, 'ADR-0112 error code').toBe('PERMISSION_DENIED');
  expect(outcome.status, 'ADR-0112 HTTP status').toBe(403);
};

const expectAdmitted = (outcome: Outcome) =>
  expect(outcome.ok, `expected the write to be admitted: ${outcome.message}`).toBe(true);

const SEEDED = [
  { id: 'a1', name: 'own', organization_id: OWN_ORG },
  { id: 'b1', name: 'other', organization_id: OTHER_ORG },
];

const insert = (b: Booted, data: Bag, context: object = MEMBER_CTX, object = 'qa_note') =>
  b.engine.insert(object, data as never, { context } as never);
const updateById = (b: Booted, id: string, context: object = MEMBER_CTX) =>
  b.engine.update('qa_note', { id, name: 'changed' } as never, { context } as never);
const updateWhere = (b: Booted, context: object = MEMBER_CTX) =>
  b.engine.update('qa_note', { name: 'changed' } as never, { where: { name: { $ne: 'none' } }, multi: true, context } as never);
const deleteById = (b: Booted, id: string, context: object = MEMBER_CTX) =>
  b.engine.delete('qa_note', { where: { id }, context } as never);
const deleteWhere = (b: Booted, context: object = MEMBER_CTX) =>
  b.engine.delete('qa_note', { where: { name: { $ne: 'none' } }, multi: true, context } as never);
/** The permanent delete: a by-id delete authorized as `purge`. */
const purgeById = (b: Booted, id: string, context: object = MEMBER_CTX) =>
  b.engine.delete('qa_note', { where: { id }, permanent: true, context } as never);

for (const [driverName, makeDriver] of DRIVERS) {
  describe(`refusals: a write whose tenant options reach past the caller's organization wall — ${driverName}`, () => {
    it('insert: options naming an organization outside the wall are refused, and no row is stored', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectRefused(await attempt(() => insert(b, { id: 'n1', name: 'new' })));
      expect(b.hookRuns(), 'the hook ran and set the option').toBe(1);
      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('insert: options outside the wall are refused when the payload named the caller’s own organization too', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectRefused(await attempt(() => insert(b, { id: 'n1', name: 'new', organization_id: OWN_ORG })));
      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('insert: options that clear the scope are refused', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: null });

      expectRefused(await attempt(() => insert(b, { id: 'n1', name: 'new' })));
      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('by-id update: options naming an organization outside the wall are refused, not answered with an empty success', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectRefused(await attempt(() => updateById(b, 'a1')));
      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('predicate update: options naming an organization outside the wall, or clearing the scope, are refused', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantIds: [OTHER_ORG] });
      expectRefused(await attempt(() => updateWhere(b)));
      b.setHookOptions({ tenantId: null });
      expectRefused(await attempt(() => updateWhere(b)));

      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('by-id delete: options naming an organization outside the wall are refused, and the row stays', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectRefused(await attempt(() => deleteById(b, 'a1')));
      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('predicate delete: options naming an organization outside the wall, or clearing the scope, are refused', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });
      expectRefused(await attempt(() => deleteWhere(b)));
      b.setHookOptions({ tenantId: null });
      expectRefused(await attempt(() => deleteWhere(b)));

      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('`group` posture: options naming an organization outside the membership set are refused; a member organization is admitted', async () => {
      const b = await boot(makeDriver, 'group');
      b.setHookOptions({ tenantId: OTHER_ORG });
      expectRefused(await attempt(() => insert(b, { id: 'n1', name: 'new' }, GROUP_CTX)));
      expect(await b.table('qa_note')).toEqual(SEEDED);

      b.setHookOptions({ tenantId: SISTER_ORG });
      expectAdmitted(await attempt(() => insert(b, { id: 'n2', name: 'sister' }, GROUP_CTX)));
      expect((await b.table('qa_note'))[2]).toEqual({ id: 'n2', name: 'sister', organization_id: SISTER_ORG });
    });

    it('purge: options naming an organization outside the wall are refused, and the row stays', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectRefused(await attempt(() => purgeById(b, 'a1')));
      expect(b.hookRuns(), 'the hook ran and set the option').toBe(1);
      expect(await b.table('qa_note')).toEqual(SEEDED);
    });

    it('a bag the hook replaces, rather than edits, never reaches past the wall', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG }, { replace: true });

      expectRefused(await attempt(() => insert(b, { id: 'n1', name: 'new' })));
      expectRefused(await attempt(() => updateById(b, 'a1')));
      expectRefused(await attempt(() => deleteById(b, 'a1')));
      expect(await b.table('qa_note')).toEqual(SEEDED);
      // A predicate write's statement stays inside the wall: the other
      // organization's row is neither changed nor removed.
      await attempt(() => updateWhere(b));
      await attempt(() => deleteWhere(b));
      expect(await b.table('qa_note')).toEqual([{ id: 'b1', name: 'other', organization_id: OTHER_ORG }]);
    });
  });

  describe(`controls: writes inside the wall, and callers and postures it does not reach — ${driverName}`, () => {
    it('options inside the wall are admitted on every write', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OWN_ORG });

      expectAdmitted(await attempt(() => insert(b, { id: 'n1', name: 'new' })));
      expectAdmitted(await attempt(() => updateById(b, 'a1')));
      expectAdmitted(await attempt(() => updateWhere(b)));
      expect(await b.table('qa_note')).toEqual([
        { id: 'a1', name: 'changed', organization_id: OWN_ORG },
        { id: 'b1', name: 'other', organization_id: OTHER_ORG },
        { id: 'n1', name: 'changed', organization_id: OWN_ORG },
      ]);
      expectAdmitted(await attempt(() => deleteById(b, 'n1')));
      expectAdmitted(await attempt(() => deleteWhere(b)));
      expect(await b.table('qa_note')).toEqual([{ id: 'b1', name: 'other', organization_id: OTHER_ORG }]);
    });

    it('a write that sets no tenant option lands in the caller’s organization, as before', async () => {
      const b = await boot(makeDriver);

      expectAdmitted(await attempt(() => insert(b, { id: 'n1', name: 'new' })));
      expect((await b.table('qa_note'))[2]).toEqual({ id: 'n1', name: 'new', organization_id: OWN_ORG });
    });

    it('a platform operator on a posture-permitting object is unaffected', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectAdmitted(await attempt(() => insert(b, { id: 'n1', name: 'new' }, ADMIN_CTX, 'qa_vault')));
      expect((await b.table('qa_vault'))[2]).toEqual({ id: 'n1', name: 'new', organization_id: OTHER_ORG });
    });

    it('a system context is unaffected', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectAdmitted(await attempt(() => insert(b, { id: 'n1', name: 'new' }, SYS_CTX)));
      expect((await b.table('qa_note'))[2]).toEqual({ id: 'n1', name: 'new', organization_id: OTHER_ORG });
    });

    it('the `single` posture is unaffected: no wall between organizations', async () => {
      const b = await boot(makeDriver, 'single');
      b.setHookOptions({ tenantId: OTHER_ORG });

      expectAdmitted(await attempt(() => insert(b, { id: 'n1', name: 'new' })));
      expect((await b.table('qa_note'))[2]).toEqual({ id: 'n1', name: 'new', organization_id: OTHER_ORG });
    });

    it('purge: options inside the wall are admitted, and the row is gone', async () => {
      const b = await boot(makeDriver);
      b.setHookOptions({ tenantId: OWN_ORG });

      expectAdmitted(await attempt(() => purgeById(b, 'a1')));
      expect(await b.table('qa_note')).toEqual([{ id: 'b1', name: 'other', organization_id: OTHER_ORG }]);
    });

  });

  describe(`a caller the wall denies, passing a tenant key in the write's own options — ${driverName}`, () => {
    it('is answered as it is with no key, except that a predicate delete naming a key is refused; nothing is written', async () => {
      const b = await boot(makeDriver);
      const writes = (keys: Bag) => [
        () => b.engine.insert('qa_note', { id: 'n1', name: 'new' } as never, { context: DENIED_CTX, ...keys } as never),
        () => b.engine.update('qa_note', { id: 'a1', name: 'changed' } as never, { context: DENIED_CTX, ...keys } as never),
        () => b.engine.update('qa_note', { name: 'changed' } as never, { where: { name: { $ne: 'none' } }, multi: true, context: DENIED_CTX, ...keys } as never),
        () => b.engine.delete('qa_note', { where: { id: 'a1' }, context: DENIED_CTX, ...keys } as never),
        () => b.engine.delete('qa_note', { where: { name: { $ne: 'none' } }, multi: true, context: DENIED_CTX, ...keys } as never),
      ];
      const answer = (o: Outcome) => ({ ok: o.ok, code: o.code, status: o.status, value: o.value });
      const unset: Array<ReturnType<typeof answer>> = [];
      for (const write of writes({})) unset.push(answer(await attempt(write)));
      // With no key, the removals keep the read rule: a by-id delete answers
      // as a row that is not there, a predicate delete matches nothing.
      expect(unset[3]).toMatchObject({ ok: false, code: 'RECORD_NOT_FOUND', status: 404 });
      expect(unset[4]).toMatchObject({ ok: true, value: 0 });

      for (const keys of [{ tenantId: OWN_ORG }, { tenantId: OTHER_ORG }, { tenantIds: [OWN_ORG] }]) {
        const outcomes: Outcome[] = [];
        for (const write of writes(keys)) outcomes.push(await attempt(write));
        expect(outcomes.slice(0, 4).map(answer), `insert, updates and by-id delete with ${JSON.stringify(keys)}`)
          .toEqual(unset.slice(0, 4));
        // The wall admits no organization for this caller, so a key the
        // predicate delete names is refused, where with no key it matches nothing.
        expectRefused(outcomes[4]);
      }
      expect(await b.table('qa_note')).toEqual(SEEDED);
    });
  });
}

const SQL_DRIVER = DRIVERS[0][1];

describe('on behalf of a delegator, `group`, driver-sql: an insert’s landing keys and a predicate write’s keys are held to the delegator’s verdict too', () => {
  it('an on-behalf-of insert whose hook names a membership the delegator does not hold is refused, and no row is stored', async () => {
    const b = await boot(SQL_DRIVER, 'group', { identity: true });
    b.setHookOptions({ tenantId: SISTER_ORG });

    expectRefused(await attempt(() => insert(b, { id: 'n1', name: 'new' }, OBO_CTX)));
    expect(b.hookRuns(), 'the hook ran and set the option').toBe(1);
    expect(await b.table('qa_note')).toEqual(SEEDED);
  });

  it('the same insert of several rows is refused, and no row is stored', async () => {
    const b = await boot(SQL_DRIVER, 'group', { identity: true });
    b.setHookOptions({ tenantId: SISTER_ORG });

    expectRefused(await attempt(() => b.engine.insert('qa_note', [{ id: 'n1', name: 'one' }, { id: 'n2', name: 'two' }] as never, { context: OBO_CTX } as never)));
    expect(await b.table('qa_note')).toEqual(SEEDED);
  });

  it('an in-process on-behalf-of insert passing that membership in its options, with no hook, is refused', async () => {
    const b = await boot(SQL_DRIVER, 'group', { identity: true });

    expectRefused(await attempt(() => b.engine.insert('qa_note', { id: 'n1', name: 'new' } as never, { context: OBO_CTX, tenantId: SISTER_ORG } as never)));
    expect(await b.table('qa_note')).toEqual(SEEDED);
  });

  it('a platform operator exempt on a private object, acting for a walled delegator, is held to the delegator’s wall', async () => {
    const b = await boot(SQL_DRIVER, 'group', { identity: true });
    b.setHookOptions({ tenantId: OTHER_ORG });

    expectRefused(await attempt(() => insert(b, { id: 'n1', name: 'new' }, OBO_ADMIN_CTX, 'qa_vault')));
    expect(await b.table('qa_vault')).toEqual(SEEDED);
  });

  it('an on-behalf-of predicate update or delete whose key names a caller membership outside the delegator’s verdict is refused, and no row is touched', async () => {
    const b = await boot(SQL_DRIVER, 'group', { identity: true });
    b.setHookOptions({ tenantId: SISTER_ORG });

    expectRefused(await attempt(() => updateWhere(b, OBO_CTX)));
    expectRefused(await attempt(() => deleteWhere(b, OBO_CTX)));
    expect(b.hookRuns(), 'the hook ran and set the option on both writes').toBe(2);
    expect(await b.table('qa_note')).toEqual(SEEDED);
  });
});

describe('controls: on behalf of a delegator, `group`, driver-sql', () => {
  it('an on-behalf-of insert whose hook names the active organization is admitted there', async () => {
    const b = await boot(SQL_DRIVER, 'group', { identity: true });
    b.setHookOptions({ tenantId: OWN_ORG });

    expectAdmitted(await attempt(() => insert(b, { id: 'n1', name: 'new' }, OBO_CTX)));
    expect((await b.table('qa_note'))[2]).toEqual({ id: 'n1', name: 'new', organization_id: OWN_ORG });
  });

  it('an on-behalf-of by-id delete that sets no option is admitted: only an insert’s landing asks about every key', async () => {
    const b = await boot(SQL_DRIVER, 'group', { identity: true });

    expectAdmitted(await attempt(() => deleteById(b, 'a1', OBO_CTX)));
    expect(await b.table('qa_note')).toEqual([{ id: 'b1', name: 'other', organization_id: OTHER_ORG }]);
  });
});

describe('controls: callers acting for nobody, `group`, driver-sql', () => {
  it('a `group` caller acting for nobody may still name a sister membership', async () => {
    const b = await boot(SQL_DRIVER, 'group', { identity: true });
    b.setHookOptions({ tenantId: SISTER_ORG });

    expectAdmitted(await attempt(() => insert(b, { id: 'n1', name: 'sister' }, GROUP_CTX)));
    expect((await b.table('qa_note'))[2]).toEqual({ id: 'n1', name: 'sister', organization_id: SISTER_ORG });
  });

  it('an app-automation elevation’s insert whose hook names its caller’s sister membership is unchanged', async () => {
    const b = await boot(SQL_DRIVER, 'group', { identity: true });
    b.setHookOptions({ tenantId: SISTER_ORG });
    const elevation = markAppAutomationElevation({ isSystem: true, ...GROUP_CTX }, 'action');

    expectAdmitted(await attempt(() => insert(b, { id: 'n1', name: 'sister' }, elevation)));
    expect((await b.table('qa_note'))[2]).toEqual({ id: 'n1', name: 'sister', organization_id: SISTER_ORG });
  });
});

/** A row in the caller's sister membership, which the delegator does not hold. */
const SISTER_ROW = { id: 'c1', name: 'sister', organization_id: SISTER_ORG };
const SEEDED_WITH_SISTER = [...SEEDED, SISTER_ROW];

/** The OAuth agent arm's envelope: an agent acting for the human it names as its user (`userId == onBehalfOf.userId`). */
const AGENT_FOR_SELF_CTX = {
  userId: DELEGATOR,
  tenantId: OWN_ORG,
  accessible_org_ids: [OWN_ORG],
  positions: [],
  permissions: [],
  posture: 'MEMBER',
  principalKind: 'agent',
  onBehalfOf: { userId: DELEGATOR, principalKind: 'human' },
};

/** What an elevation's body reaches the data through, over one object. */
interface ElevationDoor {
  insert(data: Bag, options?: Bag): Promise<unknown>;
  update(data: Bag, options: Bag): Promise<unknown>;
  delete(options: Bag): Promise<unknown>;
  find(query?: Bag): Promise<unknown>;
}

interface ScopedRepo {
  insert(data: unknown): Promise<unknown>;
  update(data: unknown, options?: unknown): Promise<unknown>;
  delete(options?: unknown): Promise<unknown>;
  find(query?: unknown): Promise<unknown>;
}

const directDoor = (b: Booted, context: object): ElevationDoor => ({
  insert: (data, options = {}) => b.engine.insert('qa_note', data as never, { ...options, context } as never),
  update: (data, options) => {
    assertEngineUpdateDispatch(data, { ...options, context });
    return b.engine.update('qa_note', data as never, { ...options, context } as never);
  },
  delete: (options) => {
    assertEngineDeleteDispatch({ ...options, context });
    return b.engine.delete('qa_note', { ...options, context } as never);
  },
  find: (query = {}) => b.engine.find('qa_note', { ...query, context } as never),
});

const scopedDoor = (repo: ScopedRepo): ElevationDoor => ({
  insert: (data, options) => {
    if (options) throw new Error('a scoped api insert takes no options: set the key from a hook');
    return repo.insert(data);
  },
  // The scoped api hands these to the engine with its own context added.
  update: (data, options) => {
    assertEngineUpdateDispatch(data, options);
    return repo.update(data, options);
  },
  delete: (options) => {
    assertEngineDeleteDispatch(options);
    return repo.delete(options);
  },
  find: (query = {}) => repo.find(query),
});

const scopedApi = (b: Booted, context: object) =>
  b.engine.createContext(context as never) as unknown as {
    object(name: string): ScopedRepo;
    withRunAs(runAs: 'system', ref: { hook: string; object?: string }): { object(name: string): ScopedRepo };
  };

/** The ways an app-authored elevation runs a caller's envelope elevated. */
const ELEVATION_ROUTES: Array<{ name: string; insertTakesOptions: boolean; open: (b: Booted, caller: object) => ElevationDoor }> = [
  {
    name: 'an action body (the action elevation mark)',
    insertTakesOptions: true,
    open: (b, caller) => directDoor(b, markAppAutomationElevation({ isSystem: true, ...caller }, 'action')),
  },
  {
    name: 'an action body’s scoped api (createContext over the action elevation)',
    insertTakesOptions: false,
    open: (b, caller) => scopedDoor(scopedApi(b, markAppAutomationElevation({ isSystem: true, ...caller }, 'action')).object('qa_note')),
  },
  {
    name: 'a hook’s `runAs: system` api (withRunAs)',
    insertTakesOptions: false,
    open: (b, caller) => scopedDoor(scopedApi(b, caller).withRunAs('system', { hook: 'qa_hook', object: 'qa_note' }).object('qa_note')),
  },
  {
    name: 'a system hook (the hook elevation mark)',
    insertTakesOptions: true,
    open: (b, caller) => directDoor(b, markAppAutomationElevation({ isSystem: true, ...caller }, 'hook')),
  },
];

/** Boot under `group` with the delegator stored, and a row in the caller's sister membership. */
async function bootWithSisterRow(options: { recycleBin?: boolean } = {}): Promise<Booted> {
  const b = await boot(SQL_DRIVER, 'group', { identity: true, ...options });
  await b.engine.insert('qa_note', SISTER_ROW as never, { context: SYS_CTX } as never);
  expect(await b.table('qa_note')).toEqual(SEEDED_WITH_SISTER);
  return b;
}

const ids = (rows: unknown) => (rows as Array<{ id: string }>).map((r) => r.id).sort();
const PREDICATE = { where: { name: { $ne: 'none' } }, multi: true };
const rowsOutside = async (b: Booted, org: string) => (await b.table('qa_note')).filter((r) => r.organization_id !== org);

for (const route of ELEVATION_ROUTES) {
  describe(`on behalf of a delegator, ${route.name} is bounded by the delegator’s organization reach as well as the caller’s (ADR-0090 D10), \`group\`, driver-sql`, () => {
    it('an insert whose landing key, set by a hook, names a caller membership the delegator does not hold is refused, and no row is stored', async () => {
      const b = await bootWithSisterRow();
      b.setHookOptions({ tenantId: SISTER_ORG });

      const outcome = await attempt(() => route.open(b, OBO_CTX).insert({ id: 'n1', name: 'new' }));
      expectRefused(outcome);
      expect(outcome.message, 'the refusal names the delegator’s wall').toContain('delegator');
      expect(b.hookRuns(), 'the hook ran and set the key').toBe(1);
      expect(await b.table('qa_note')).toEqual(SEEDED_WITH_SISTER);
    });

    if (route.insertTakesOptions) {
      it('an insert passing that membership in its own options is refused, and no row is stored', async () => {
        const b = await bootWithSisterRow();

        expectRefused(await attempt(() => route.open(b, OBO_CTX).insert({ id: 'n1', name: 'new' }, { tenantId: SISTER_ORG })));
        expect(await b.table('qa_note')).toEqual(SEEDED_WITH_SISTER);
      });
    }

    it('an insert whose row names that membership is refused, and no row is stored', async () => {
      const b = await bootWithSisterRow();

      const outcome = await attempt(() => route.open(b, OBO_CTX).insert({ id: 'n1', name: 'new', organization_id: SISTER_ORG }));
      expectRefused(outcome);
      expect(outcome.message, 'the refusal names the delegator’s wall').toContain('delegator');
      expect(await b.table('qa_note')).toEqual(SEEDED_WITH_SISTER);
    });

    it('a predicate update or delete whose options name that membership is refused, and no row is touched', async () => {
      const b = await bootWithSisterRow();
      const door = route.open(b, OBO_CTX);

      expectRefused(await attempt(() => door.update({ name: 'changed' }, { ...PREDICATE, tenantId: SISTER_ORG })));
      expectRefused(await attempt(() => door.delete({ ...PREDICATE, tenantId: SISTER_ORG })));
      expect(await b.table('qa_note')).toEqual(SEEDED_WITH_SISTER);
    });

    it('a predicate update with no options matches no row outside the delegator’s organizations', async () => {
      const b = await bootWithSisterRow();

      expectAdmitted(await attempt(() => route.open(b, OBO_CTX).update({ name: 'changed' }, PREDICATE)));
      expect(await rowsOutside(b, OWN_ORG)).toEqual([SEEDED[1], SISTER_ROW]);
    });

    it('a predicate delete with no options matches no row outside the delegator’s organizations', async () => {
      const b = await bootWithSisterRow();

      expectAdmitted(await attempt(() => route.open(b, OBO_CTX).delete(PREDICATE)));
      expect(await b.table('qa_note')).toEqual([SEEDED[1], SISTER_ROW]);
    });

    it('a by-id update of a row in that membership answers as a row that is not there', async () => {
      const b = await bootWithSisterRow();

      const outcome = await attempt(() => route.open(b, OBO_CTX).update({ id: 'c1', name: 'changed' }, {}));
      expect(outcome.ok, 'expected the not-found answer').toBe(false);
      expect([outcome.code, outcome.status]).toEqual(['RECORD_NOT_FOUND', 404]);
      expect(await b.table('qa_note')).toEqual(SEEDED_WITH_SISTER);
    });

    it('a read sees only rows the delegator’s organizations hold', async () => {
      const b = await bootWithSisterRow();

      const outcome = await attempt(() => route.open(b, OBO_CTX).find({}));
      expectAdmitted(outcome);
      expect(ids(outcome.value)).toEqual(['a1']);
    });

    it('an active organization the delegator is not a member of refuses the insert and the read', async () => {
      const b = await bootWithSisterRow();
      const door = route.open(b, { ...OBO_CTX, tenantId: SISTER_ORG });

      expectRefused(await attempt(() => door.insert({ id: 'n1', name: 'new' })));
      expectRefused(await attempt(() => door.find({})));
      expect(await b.table('qa_note')).toEqual(SEEDED_WITH_SISTER);
    });

    it('a delegator who does not exist refuses the operation', async () => {
      const b = await bootWithSisterRow();

      expectRefused(await attempt(() => route.open(b, { ...OBO_CTX, onBehalfOf: { userId: 'usr_nobody' } }).insert({ id: 'n1', name: 'new' })));
      expect(await b.table('qa_note')).toEqual(SEEDED_WITH_SISTER);
    });

    it('control: the same caller acting for nobody may still land in, and read, its sister membership', async () => {
      const b = await bootWithSisterRow();
      b.setHookOptions({ tenantId: SISTER_ORG });
      const door = route.open(b, GROUP_CTX);

      expectAdmitted(await attempt(() => door.insert({ id: 'n1', name: 'sister' })));
      expect((await b.table('qa_note')).find((r) => r.id === 'n1')).toEqual({ id: 'n1', name: 'sister', organization_id: SISTER_ORG });
      const read = await attempt(() => door.find({}));
      expectAdmitted(read);
      expect(ids(read.value)).toEqual(['a1', 'c1', 'n1']);
    });

    it('control: the OAuth agent arm (an agent acting for its own user) inserts in, and reads, the active organization as before', async () => {
      const b = await bootWithSisterRow();
      const door = route.open(b, AGENT_FOR_SELF_CTX);

      expectAdmitted(await attempt(() => door.insert({ id: 'n1', name: 'agent' })));
      expect((await b.table('qa_note')).find((r) => r.id === 'n1')).toEqual({ id: 'n1', name: 'agent', organization_id: OWN_ORG });
      const read = await attempt(() => door.find({}));
      expectAdmitted(read);
      expect(ids(read.value)).toEqual(['a1', 'n1']);
    });
  });
}

/** The OAuth agent arm for a user who holds two memberships: the active organization and its sister. */
const AGENT_FOR_TWO_ORG_USER_CTX = {
  ...AGENT_FOR_SELF_CTX,
  userId: TWO_ORG_USER,
  accessible_org_ids: [OWN_ORG, SISTER_ORG],
  onBehalfOf: { userId: TWO_ORG_USER, principalKind: 'human' },
};

for (const route of ELEVATION_ROUTES) {
  describe(`the OAuth agent arm whose user holds two memberships keeps its reach under ${route.name}, \`group\`, driver-sql`, () => {
    it('inserts in, lands by a hook in, and reads both memberships, as the same caller acting for nobody does', async () => {
      const b = await bootWithSisterRow();
      const door = route.open(b, AGENT_FOR_TWO_ORG_USER_CTX);

      expectAdmitted(await attempt(() => door.insert({ id: 'n1', name: 'agent' })));
      b.setHookOptions({ tenantId: SISTER_ORG });
      expectAdmitted(await attempt(() => door.insert({ id: 'n2', name: 'agent sister' })));
      b.setHookOptions(null);
      const stored = await b.table('qa_note');
      expect(stored.find((r) => r.id === 'n1')).toEqual({ id: 'n1', name: 'agent', organization_id: OWN_ORG });
      expect(stored.find((r) => r.id === 'n2')).toEqual({ id: 'n2', name: 'agent sister', organization_id: SISTER_ORG });
      const read = await attempt(() => door.find({}));
      expectAdmitted(read);
      expect(ids(read.value)).toEqual(['a1', 'c1', 'n1', 'n2']);
      expectAdmitted(await attempt(() => door.update({ id: 'c1', name: 'changed' }, {})));
      expect((await b.table('qa_note')).find((r) => r.id === 'c1')).toEqual({ id: 'c1', name: 'changed', organization_id: SISTER_ORG });
    });
  });
}

/** The two routes that hand the engine the elevated envelope as it is. */
const DIRECT_ROUTES = ELEVATION_ROUTES.filter((route) => route.insertTakesOptions);

for (const route of DIRECT_ROUTES) {
  describe(`an envelope naming a delegator under ${route.name}, with no user of its own, \`group\`, driver-sql`, () => {
    it('carrying no principal at all, is refused on every verb, as the plain door refuses it, and nothing is written', async () => {
      const b = await bootWithSisterRow();
      const envelope = { tenantId: OWN_ORG, accessible_org_ids: [OWN_ORG, SISTER_ORG], onBehalfOf: { userId: DELEGATOR } };
      const door = route.open(b, envelope);

      expectRefused(await attempt(() => b.engine.find('qa_note', { context: envelope } as never)));
      expectRefused(await attempt(() => door.insert({ id: 'n1', name: 'new' })));
      expectRefused(await attempt(() => door.update({ id: 'c1', name: 'changed' }, {})));
      expectRefused(await attempt(() => door.delete(PREDICATE)));
      expectRefused(await attempt(() => door.find({})));
      expect(await b.table('qa_note')).toEqual(SEEDED_WITH_SISTER);
    });

    it('carrying permission sets, is bounded by the delegator’s organizations, as the plain door bounds it', async () => {
      const b = await bootWithSisterRow();
      const envelope = {
        tenantId: OWN_ORG,
        accessible_org_ids: [OWN_ORG, SISTER_ORG],
        positions: [],
        permissions: ['member_default'],
        posture: 'MEMBER',
        onBehalfOf: { userId: DELEGATOR },
      };
      const door = route.open(b, envelope);

      const plain = await attempt(() => b.engine.find('qa_note', { context: envelope } as never));
      expectAdmitted(plain);
      expect(ids(plain.value)).toEqual(['a1']);
      const read = await attempt(() => door.find({}));
      expectAdmitted(read);
      expect(ids(read.value)).toEqual(['a1']);
      expectRefused(await attempt(() => door.insert({ id: 'n1', name: 'new', organization_id: SISTER_ORG })));
      expect(await b.table('qa_note')).toEqual(SEEDED_WITH_SISTER);
    });
  });
}

interface RecycleBinApi {
  delete(object: string, options: Bag): Promise<unknown>;
  purge(entryId: string, options: Bag): Promise<boolean>;
  empty(object: string, options: Bag): Promise<number>;
}

/** Delete `a1` (the active organization) and `c1` (its sister) by id as the platform: one bin entry each. */
async function seedBinEntries(b: Booted): Promise<{ own: string; sister: string; entries: () => Promise<Array<Record<string, unknown>>> }> {
  const engine = b.engine as unknown as RecycleBinApi;
  await engine.delete('qa_note', { where: { id: 'a1' }, context: SYS_CTX });
  await engine.delete('qa_note', { where: { id: 'c1' }, context: { ...SYS_CTX, tenantId: SISTER_ORG } });
  const entries = async () => {
    const driver = (b.engine as unknown as { getDriver(o: string): { knex: unknown } }).getDriver('sys_recycle_bin');
    const knex = driver.knex as (t: string) => { select: (...c: string[]) => Promise<Array<Record<string, unknown>>> };
    return [...(await knex('sys_recycle_bin').select('id', 'organization_id'))].sort((x, y) =>
      String(x.organization_id).localeCompare(String(y.organization_id)),
    );
  };
  const rows = await entries();
  expect(rows.map((r) => r.organization_id)).toEqual([OWN_ORG, SISTER_ORG]);
  return { own: String(rows[0].id), sister: String(rows[1].id), entries };
}

const elevated = (caller: object) => markAppAutomationElevation({ isSystem: true, ...caller }, 'action');

describe('the recycle bin’s purge and empty, which dispatch with neither a predicate nor an id, under an elevation acting for a delegator, `group`, driver-sql', () => {
  const orgsOf = async (entries: () => Promise<Array<Record<string, unknown>>>) => (await entries()).map((r) => r.organization_id);

  const forNobody = (caller: Record<string, unknown>) => {
    const { onBehalfOf: _actsFor, ...rest } = caller;
    return rest;
  };
  // The bin's removal takes no predicate, so its scope is the driver's: the
  // caller's own organizations, as at the plain door, where the delegator
  // narrows nothing. Measured against the same caller acting for nobody,
  // whose elevation this rule leaves unchanged.
  for (const [arm, caller] of [
    ['the OAuth agent arm (one membership)', AGENT_FOR_SELF_CTX],
    ['the OAuth agent arm (two memberships)', AGENT_FOR_TWO_ORG_USER_CTX],
  ] as const) {
    it(`${arm}: purge answers as the same caller acting for nobody`, async () => {
      const purgeBoth = async (context: object) => {
        const b = await bootWithSisterRow({ recycleBin: true });
        const engine = b.engine as unknown as RecycleBinApi;
        const seeded = await seedBinEntries(b);
        const own = await attempt(() => engine.purge(seeded.own, { context }));
        const sister = await attempt(() => engine.purge(seeded.sister, { context }));
        expectAdmitted(own);
        expectAdmitted(sister);
        return { answers: [own.value, sister.value], left: await orgsOf(seeded.entries) };
      };

      const control = await purgeBoth(elevated(forNobody(caller)));
      expect(control.answers[0], 'the active organization’s entry is purged').toBe(true);
      expect(await purgeBoth(elevated(caller))).toEqual(control);
    });

    it(`${arm}: empty removes what the same caller acting for nobody removes`, async () => {
      const emptied = async (context: object) => {
        const b = await bootWithSisterRow({ recycleBin: true });
        const seeded = await seedBinEntries(b);
        const outcome = await attempt(() => (b.engine as unknown as RecycleBinApi).empty('qa_note', { context }));
        expectAdmitted(outcome);
        return { removed: outcome.value, left: await orgsOf(seeded.entries) };
      };

      const control = await emptied(elevated(forNobody(caller)));
      expect(control.removed, 'the active organization’s entry at least').not.toBe(0);
      expect(await emptied(elevated(caller))).toEqual(control);
    });
  }

  it('a distinct delegator: purge removes an entry in the delegator’s organizations, and finds none in the caller’s other membership', async () => {
    const b = await bootWithSisterRow({ recycleBin: true });
    const engine = b.engine as unknown as RecycleBinApi;
    const seeded = await seedBinEntries(b);

    const own = await attempt(() => engine.purge(seeded.own, { context: elevated(OBO_CTX) }));
    expectAdmitted(own);
    expect(own.value).toBe(true);
    const sister = await attempt(() => engine.purge(seeded.sister, { context: elevated(OBO_CTX) }));
    expectAdmitted(sister);
    expect(sister.value).toBe(false);
    expect(await orgsOf(seeded.entries)).toEqual([SISTER_ORG]);
  });

  it('a distinct delegator: empty removes the entries in the delegator’s organizations only', async () => {
    const b = await bootWithSisterRow({ recycleBin: true });
    const seeded = await seedBinEntries(b);

    const emptied = await attempt(() => (b.engine as unknown as RecycleBinApi).empty('qa_note', { context: elevated(OBO_CTX) }));
    expectAdmitted(emptied);
    expect(emptied.value).toBe(1);
    expect(await orgsOf(seeded.entries)).toEqual([SISTER_ORG]);
  });

  it('a distinct delegator who is not a member of the active organization: purge and empty are refused, and no entry is removed', async () => {
    const b = await bootWithSisterRow({ recycleBin: true });
    const engine = b.engine as unknown as RecycleBinApi;
    const seeded = await seedBinEntries(b);
    const caller = elevated({ ...OBO_CTX, tenantId: SISTER_ORG });

    const purged = await attempt(() => engine.purge(seeded.sister, { context: caller }));
    expectRefused(purged);
    expect(purged.message).toContain('is not a member of');
    expectRefused(await attempt(() => engine.empty('qa_note', { context: caller })));
    expect(await orgsOf(seeded.entries)).toEqual([OWN_ORG, SISTER_ORG]);
  });
});

/** The driver verbs a data operation reaches the store through. */
const COUNTED_DRIVER_METHODS = [
  'find', 'findOne', 'findStream', 'count', 'aggregate', 'distinct', 'execute',
  'create', 'bulkCreate', 'update', 'bulkUpdate', 'updateMany', 'upsert', 'delete', 'bulkDelete', 'deleteMany',
] as const;

/** Count every call the engine makes to its one driver from now on. */
function countDriverCalls(b: Booted): () => number {
  const driver = (b.engine as unknown as { getDriver(o: string): Record<string, unknown> }).getDriver('qa_note');
  let calls = 0;
  for (const method of COUNTED_DRIVER_METHODS) {
    const original = driver[method];
    if (typeof original !== 'function') continue;
    driver[method] = function counted(this: unknown, ...args: unknown[]) {
      calls++;
      return (original as (...a: unknown[]) => unknown).apply(this, args);
    };
  }
  return () => calls;
}

/** Driver calls of 10 × (by-id update + find) by the same caller acting for nobody, as on main. */
const FOR_NOBODY_CALLS = 30;

describe('the cost of an elevation acting for a delegator, `group`, driver-sql', () => {
  /** 10 × (by-id update + find) through an action body for `caller`: the driver calls, and one delegator resolution's. */
  const measure = async (callers: { forNobody: object; agent: object }) => {
    const b = await bootWithSisterRow();
    const calls = countDriverCalls(b);
    const tenTimes = async (caller: object): Promise<number> => {
      const door = ELEVATION_ROUTES[0].open(b, caller);
      const before = calls();
      for (let i = 0; i < 10; i++) {
        expectAdmitted(await attempt(() => door.update({ id: 'a1', name: `n${i}` }, {})));
        expectAdmitted(await attempt(() => door.find({})));
      }
      return calls() - before;
    };
    const control = await tenTimes(callers.forNobody);
    const agent = await tenTimes(callers.agent);
    const before = calls();
    await readSysUserRow(b.engine, DELEGATOR);
    await resolveUserAuthzGrants(b.engine, DELEGATOR, { tenantId: OWN_ORG });
    return { control, agent, oneResolution: calls() - before };
  };
  const withoutActingFor = (caller: Record<string, unknown>) => {
    const { onBehalfOf: _actsFor, ...rest } = caller;
    return rest;
  };

  it('over 10 × (by-id update + find), the OAuth agent arm pays one existence read and one grants resolution of its delegator per operation beyond the same caller acting for nobody', async () => {
    const { control, agent, oneResolution } = await measure({ forNobody: withoutActingFor(AGENT_FOR_SELF_CTX), agent: AGENT_FOR_SELF_CTX });

    expect(control, 'the same caller acting for nobody').toBe(FOR_NOBODY_CALLS);
    expect(agent - control, 'one existence read and one grants resolution per operation').toBe(20 * oneResolution);
  });

  it('where the envelope carries no permission sets, the agent’s own facts and its delegator’s are one grants resolution, not two', async () => {
    const { permissions: _sets, posture: _rung, ...withoutDoorFacts } = AGENT_FOR_SELF_CTX;
    const { control, agent, oneResolution } = await measure({ forNobody: withoutActingFor(withoutDoorFacts), agent: withoutDoorFacts });

    expect(control, 'the same caller acting for nobody').toBe(FOR_NOBODY_CALLS);
    expect(agent - control, 'one existence read and one grants resolution per operation').toBe(20 * oneResolution);
  });
});
