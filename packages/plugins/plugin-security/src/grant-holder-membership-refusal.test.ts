// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `sys_user_position` or `sys_user_permission_set` row scoped to an
 * organization may name only a user who holds a `sys_member` row in THAT
 * organization. A non-system insert or update that would store any other user
 * is refused — `400 VALIDATION_FAILED`, `reference_not_found` at `user_id` —
 * for every caller, a platform administrator included. A system write stands
 * down, and a row with no organization (a global grant) is outside the
 * predicate.
 *
 * Measured on a REAL `ObjectQL` engine over a real SQL driver with the REAL
 * `SecurityPlugin` registered on it the way a kernel composition does: the
 * refusal is a pair of engine hooks, and what it judges is the organization the
 * row is STORED with — which, for a row that names none, is the stamp the
 * driver writes from the caller's active organization after the hooks have run.
 * Every positive control below therefore reads the stored row back.
 *
 * Every refusal is identified by its ADR-0112 envelope — `status`, `code` and
 * `fields[0].code` read through `resolveThrownHttpError`, the resolver both
 * HTTP doors answer with — never by a bare `toThrow()`, which stays green when a
 * different refusal fires first.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { isUniqueViolationError, resolveThrownHttpError } from '@objectstack/types';
import type { PermissionSet } from '@objectstack/spec/security';
import { ORGANIZATION_ADMIN } from '@objectstack/spec/identity';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

import { SecurityPlugin } from './security-plugin.js';
import { SysUser, SysMember } from '@objectstack/platform-objects/identity';
import { SysPosition } from './__tests__/legacy-catalog-objects.testkit.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysPermissionSet } from './__tests__/legacy-catalog-objects.testkit.js';
import { SysPositionPermissionSet } from './__tests__/legacy-catalog-objects.testkit.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import {
  GRANT_HOLDER_MEMBERSHIP_HOOK_PACKAGE,
  registerGrantHolderMembershipRefusal,
} from './grant-holder-membership-refusal.js';
import { relaxTenantColumns } from './pre-18-tenant-column.testkit.js';
import { provisionRigUsers } from './__tests__/rig-users.testkit.js';
import { GRANT_TERMS } from './__tests__/grant-terms.testkit.js';

// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------

const MEMBER_DEFAULT = { name: 'member_default', label: 'Member', objects: {} } as unknown as PermissionSet;

/** The superuser wildcard: the delegated-admin gate admits it, CRUD admits it. */
const QA_ADMIN = {
  name: 'qa_admin',
  label: 'QA Admin',
  objects: {
    '*': {
      allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true,
      viewAllRecords: true, modifyAllRecords: true,
    },
  },
} as unknown as PermissionSet;

/** The wildcard with an explicit per-table deny on both grant tables: the CRUD check refuses it. */
const QA_READ_ONLY_ON_GRANTS = {
  name: 'qa_read_only_on_grants',
  label: 'QA read-only on grants',
  objects: {
    '*': {
      allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true,
      viewAllRecords: true, modifyAllRecords: true,
    },
    sys_user_position: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
    sys_user_permission_set: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
  },
} as unknown as PermissionSet;

/** The shipped organization administrator's `sys_user` read: its object entry and its row policies. */
const SHIPPED_ORG_ADMIN = defaultPermissionSets.find((s) => s.name === ORGANIZATION_ADMIN)!;
const SHIPPED_USER_READ_POLICIES = (SHIPPED_ORG_ADMIN.rowLevelSecurity ?? []).filter((p) => p.object === 'sys_user');

/** The superuser wildcard, with the shipped organization administrator's `sys_user` read (its own row and its organization's members). */
const QA_ADMIN_SHIPPED_USER_READ = {
  name: 'qa_admin_shipped_user_read',
  label: 'QA Admin, shipped user read',
  objects: { ...(QA_ADMIN as any).objects, sys_user: (SHIPPED_ORG_ADMIN.objects as any).sys_user },
  rowLevelSecurity: SHIPPED_USER_READ_POLICIES,
} as unknown as PermissionSet;

/** The same, with a `sys_user` read NARROWER than organization membership: its own row only. */
const QA_ADMIN_OWN_USER_ROW = {
  name: 'qa_admin_own_user_row',
  label: 'QA Admin, own user row',
  objects: { ...(QA_ADMIN as any).objects, sys_user: (SHIPPED_ORG_ADMIN.objects as any).sys_user },
  rowLevelSecurity: SHIPPED_USER_READ_POLICIES.filter((p) => p.name === 'sys_user_self'),
} as unknown as PermissionSet;

const PERMISSION_SETS = [MEMBER_DEFAULT, QA_ADMIN, QA_READ_ONLY_ON_GRANTS, QA_ADMIN_SHIPPED_USER_READ, QA_ADMIN_OWN_USER_ROW];

const SYS = { isSystem: true } as const;
const ORG_A = 'org_a';
const ORG_B = 'org_b';

/** A platform administrator whose active organization is org_a — the card's writer. */
const PLATFORM_ADMIN_A = {
  userId: 'u_platform', positions: [], permissions: ['qa_admin'], posture: 'PLATFORM_ADMIN', tenantId: ORG_A,
};
/** An administrator of org_a that the delegated-admin gate admits (no platform rung). */
const ADMIN_A = { userId: 'u_admin_a', positions: [], permissions: ['qa_admin'], tenantId: ORG_A };
/** A caller the CRUD check refuses on both grant tables. */
const READ_ONLY_A = { userId: 'u_ro_a', positions: [], permissions: ['qa_read_only_on_grants'], tenantId: ORG_A };

/** u_member_a belongs to org_a; u_member_b belongs to org_b only; u_both to both. */
const MEMBERSHIPS = [
  { id: 'm_a', user_id: 'u_member_a', organization_id: ORG_A, role: 'member' },
  { id: 'm_a2', user_id: 'u_member_a2', organization_id: ORG_A, role: 'member' },
  { id: 'm_b', user_id: 'u_member_b', organization_id: ORG_B, role: 'member' },
  { id: 'm_both_a', user_id: 'u_both', organization_id: ORG_A, role: 'member' },
  { id: 'm_both_b', user_id: 'u_both', organization_id: ORG_B, role: 'member' },
];

/** [#29029] Every user this suite's writes name or act as: each gets a `sys_user` row. */
const RIG_USERS = [
  'u_admin', 'u_admin_a', 'u_both', 'u_member_a', 'u_member_a2', 'u_member_b', 'u_nobody',
  'u_platform', 'u_ro_a',
];

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

interface BootOptions {
  /** `isolated` posture (the organization wall armed) instead of `single`. */
  walled?: boolean;
  /**
   * `sys_member`: provisioned (default); `false` registers no membership
   * object at all; `'unprovisioned'` registers it with no table behind it, so
   * every membership read fails.
   */
  members?: boolean | 'unprovisioned';
  /** `false` registers no `sys_user` object: the engine's reference check has no holder to read. */
  users?: boolean;
}

/** The positions the fixture's assignment rows name, as their definitions. */
const QA_POSITIONS = [
  { name: 'qa_rep', label: 'Rep' },
  { name: 'qa_lead', label: 'Lead' },
];

async function boot(opts: BootOptions = {}) {
  const withMembers = opts.members === undefined || opts.members === true;
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.grant-holder-membership-refusal',
    name: 'Grant holder membership refusal',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [
      SysPosition, SysUserPosition, SysPermissionSet, SysPositionPermissionSet, SysUserPermissionSet,
      ...(withMembers ? [SysMember] : []),
    ],
  } as any);
  await engine.syncSchemas();
  // The organization-less holdings and rows below exist only on a store built
  // before 18.x (ADR-0131 D1 makes a fresh tenant column NOT NULL): this is it.
  await relaxTenantColumns(engine, ['sys_position', 'sys_user_position', 'sys_user_permission_set']);
  // [#29029] `sys_user` is provisioned with a row for every user the writes
  // name: the engine's own `user_id` reference check reads the holder through
  // the caller's read door and finds it, so what is measured here is the
  // membership predicate alone.
  if (opts.users !== false) {
    if (!engine.registry.getObject(SysUser.name)) engine.registry.registerObject(SysUser as never, 'qa.authz-read-set');
    await provisionRigUsers(engine, RIG_USERS);
  }
  if (opts.members === 'unprovisioned') engine.registry.registerObject(SysMember as never, 'qa.authz-read-set');
  engines.push(engine);

  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    // [ADR-0131 D3/D4] The two positions the rows name are declared, as the
    // security catalog an assignment is judged against reads them.
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'position'
          ? QA_POSITIONS.find((p) => p.name === name)
          : type === 'permission' ? PERMISSION_SETS.find((s: any) => s.name === name) : engine.getSchema(name)) ?? null,
      list: async (type: string) => (type === 'position' ? QA_POSITIONS : PERMISSION_SETS),
    },
    ...(opts.walled
      ? { 'org-scoping': { name: 'com.objectstack.org-scoping' }, tenancy: { posture: 'isolated' } }
      : {}),
  };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    // Lifecycle hooks are collected and never fired: the fixture seeds every
    // row it reads itself.
    hook: vi.fn(),
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx);
  await plugin.start(ctx);
  vi.spyOn((engine as any).logger, 'warn').mockImplementation(() => undefined);

  // The catalog the rows name, seeded where every writer reads it: a position
  // and a permission set. [C8 stage 8b] Under the wall a system insert must
  // carry its organization, so the position rows are the writers' organization's.
  await engine.insert('sys_position', [
    { id: 'pos_rep', name: 'qa_rep', label: 'Rep', active: true },
    { id: 'pos_lead', name: 'qa_lead', label: 'Lead', active: true },
  ], { context: opts.walled ? { ...SYS, tenantId: ORG_A } : SYS } as any);
  // [ADR-0131 D3/D4] The set a grant names lives in the catalog (the registry).
  engine.registry.registerItem('permission', { name: 'qa_rep_set', label: 'QA Rep' } as any, 'name' as any, 'qa.grant-holder');
  if (withMembers) {
    for (const m of MEMBERSHIPS) {
      await engine.insert('sys_member', m, { context: { isSystem: true, tenantId: m.organization_id } } as any);
    }
  }
  return { engine, ctx };
}

type Harness = Awaited<ReturnType<typeof boot>>;

async function refusalOf(run: () => Promise<unknown>): Promise<any> {
  try {
    await run();
  } catch (e) {
    return e;
  }
  throw new Error('expected the write to be refused, but it succeeded');
}

/** The ADR-0112 envelope an HTTP door answers this throw with. */
function envelopeOf(e: unknown) {
  const r = resolveThrownHttpError(e);
  return { status: r.status, code: r.code, fields: (r.details?.fields ?? []) as any[] };
}

async function rowsOf(h: Harness, object: string, where: Record<string, unknown>): Promise<any[]> {
  const rows = await h.engine.find(object, { where, context: SYS });
  return Array.isArray(rows) ? rows : [];
}

/** The refusal's identifying triple, asserted on every negative pin. */
function expectMembershipRefusal(err: unknown, label?: string) {
  const env = envelopeOf(err);
  expect(env.status, label).toBe(400);
  expect(env.code, label).toBe('VALIDATION_FAILED');
  expect(env.fields.length, label).toBeGreaterThanOrEqual(1);
  expect(env.fields[0]?.code, label).toBe('reference_not_found');
  expect(env.fields[0]?.field, label).toBe('user_id');
}

// ---------------------------------------------------------------------------
// sys_user_position — the card's measured door
// ---------------------------------------------------------------------------

describe('sys_user_position: the holder must be a member of the row organization', () => {
  it("a platform administrator's insert of a user who belongs only to another organization is refused; the row is absent", async () => {
    const h = await boot({ walled: true });
    const err = await refusalOf(() => h.engine.insert(
      'sys_user_position', { user_id: 'u_member_b', position: 'qa_rep' }, { context: PLATFORM_ADMIN_A } as any,
    ));
    expectMembershipRefusal(err);
    expect(await rowsOf(h, 'sys_user_position', { user_id: 'u_member_b' })).toHaveLength(0);
  });

  it('positive control: the same insert of a member succeeds, stored in the organization that was judged', async () => {
    const h = await boot({ walled: true });
    const created = await h.engine.insert(
      'sys_user_position', { user_id: 'u_member_a', position: 'qa_rep' }, { context: PLATFORM_ADMIN_A } as any,
    );
    expect(created).toMatchObject({ user_id: 'u_member_a', position: 'qa_rep' });
    const [row] = await rowsOf(h, 'sys_user_position', { user_id: 'u_member_a' });
    expect(row?.organization_id).toBe(ORG_A);
  });

  it('an explicit organization_id naming the writer\'s own organization is judged the same way', async () => {
    const h = await boot({ walled: true });
    expectMembershipRefusal(await refusalOf(() => h.engine.insert(
      'sys_user_position', { user_id: 'u_member_b', position: 'qa_rep', organization_id: ORG_A }, { context: ADMIN_A } as any,
    )));
    const created = await h.engine.insert(
      'sys_user_position', { user_id: 'u_both', position: 'qa_rep', organization_id: ORG_A }, { context: ADMIN_A } as any,
    );
    expect(created).toMatchObject({ user_id: 'u_both', organization_id: ORG_A });
  });

  it('a batch insert with one non-member row is refused whole; nothing is stored', async () => {
    const h = await boot({ walled: true });
    const err = await refusalOf(() => h.engine.insert('sys_user_position', [
      { user_id: 'u_member_a', position: 'qa_rep' },
      { user_id: 'u_member_b', position: 'qa_rep' },
    ], { context: ADMIN_A } as any));
    expectMembershipRefusal(err);
    expect(await rowsOf(h, 'sys_user_position', { user_id: 'u_member_a' })).toHaveLength(0);
    expect(await rowsOf(h, 'sys_user_position', { user_id: 'u_member_b' })).toHaveLength(0);
  });

  it('an update by id that moves user_id to a non-member is refused; the stored row is untouched', async () => {
    const h = await boot({ walled: true });
    await h.engine.insert('sys_user_position', { id: 'up1', user_id: 'u_member_a', position: 'qa_rep' }, { context: ADMIN_A } as any);
    const err = await refusalOf(() => h.engine.update(
      'sys_user_position', { id: 'up1', user_id: 'u_member_b' }, { context: PLATFORM_ADMIN_A } as any,
    ));
    expectMembershipRefusal(err);
    const [row] = await rowsOf(h, 'sys_user_position', { id: 'up1' });
    expect(row?.user_id).toBe('u_member_a');
  });

  it('positive control: an update by id that moves user_id to another member lands', async () => {
    const h = await boot({ walled: true });
    await h.engine.insert('sys_user_position', { id: 'up2', user_id: 'u_member_a', position: 'qa_rep' }, { context: ADMIN_A } as any);
    await h.engine.update('sys_user_position', { id: 'up2', user_id: 'u_member_a2' }, { context: ADMIN_A } as any);
    const [row] = await rowsOf(h, 'sys_user_position', { id: 'up2' });
    expect(row?.user_id).toBe('u_member_a2');
  });

  it('a predicate (multi) update that moves user_id to a non-member is refused; no matched row changes', async () => {
    const h = await boot({ walled: true });
    await h.engine.insert('sys_user_position', [
      { id: 'upm1', user_id: 'u_member_a', position: 'qa_rep', reason: 'batch' },
      { id: 'upm2', user_id: 'u_member_a2', position: 'qa_lead', reason: 'batch' },
    ], { context: ADMIN_A } as any);
    const err = await refusalOf(() => h.engine.update(
      'sys_user_position', { user_id: 'u_member_b' }, { where: { reason: 'batch' }, multi: true, context: ADMIN_A } as any,
    ));
    expectMembershipRefusal(err);
    const rows = await rowsOf(h, 'sys_user_position', { reason: 'batch' });
    expect(rows.map((r) => r.user_id).sort()).toEqual(['u_member_a', 'u_member_a2']);
  });

  it('an update that leaves the holder and the organization alone is not judged — a stored row of a departed holder stays editable', async () => {
    const h = await boot({ walled: true });
    // A row written where it is not judged (a system write) for a non-member.
    await h.engine.insert('sys_user_position',
      { id: 'fossil', user_id: 'u_member_b', position: 'qa_rep', organization_id: ORG_A },
      { context: { isSystem: true, tenantId: ORG_A } } as any);
    await h.engine.update('sys_user_position', { id: 'fossil', reason: 'end-dated' }, { context: ADMIN_A } as any);
    await h.engine.update('sys_user_position', { id: 'fossil', user_id: 'u_member_b', reason: 'echoed' }, { context: ADMIN_A } as any);
    const [row] = await rowsOf(h, 'sys_user_position', { id: 'fossil' });
    expect(row).toMatchObject({ user_id: 'u_member_b', reason: 'echoed' });
  });

  it('a system write is not refused (seed replay, invitation acceptance, platform bootstraps)', async () => {
    const h = await boot({ walled: true });
    const created = await h.engine.insert(
      'sys_user_position', { user_id: 'u_member_b', position: 'qa_rep', organization_id: ORG_A },
      { context: { isSystem: true, tenantId: ORG_A } } as any,
    );
    expect(created).toMatchObject({ user_id: 'u_member_b', organization_id: ORG_A });
  });

  it('authorization first: a caller who may not write the table gets 403 whether or not the user is a member', async () => {
    const h = await boot({ walled: true });
    for (const userId of ['u_member_b', 'u_member_a']) {
      const env = envelopeOf(await refusalOf(() => h.engine.insert(
        'sys_user_position', { user_id: userId, position: 'qa_rep' }, { context: READ_ONLY_A } as any,
      )));
      expect([env.code, env.status], userId).toEqual(['PERMISSION_DENIED', 403]);
    }
  });
});

// ---------------------------------------------------------------------------
// sys_user_permission_set — the sibling junction, the same class
// ---------------------------------------------------------------------------

describe('sys_user_permission_set: an organization-scoped grant takes the same predicate', () => {
  it("a platform administrator's organization-scoped grant to a non-member is refused; the row is absent", async () => {
    const h = await boot({ walled: true });
    const err = await refusalOf(() => h.engine.insert(
      'sys_user_permission_set', { user_id: 'u_member_b', permission_set: 'qa_rep_set', ...GRANT_TERMS }, { context: PLATFORM_ADMIN_A } as any,
    ));
    expectMembershipRefusal(err);
    expect(await rowsOf(h, 'sys_user_permission_set', { user_id: 'u_member_b' })).toHaveLength(0);
  });

  it('positive control: the same grant to a member succeeds, stored in the organization that was judged', async () => {
    const h = await boot({ walled: true });
    await h.engine.insert(
      'sys_user_permission_set', { user_id: 'u_member_a', permission_set: 'qa_rep_set', ...GRANT_TERMS }, { context: PLATFORM_ADMIN_A } as any,
    );
    const [row] = await rowsOf(h, 'sys_user_permission_set', { user_id: 'u_member_a' });
    expect(row?.organization_id).toBe(ORG_A);
  });

  it('an update by id that moves user_id to a non-member is refused; the stored row is untouched', async () => {
    const h = await boot({ walled: true });
    await h.engine.insert('sys_user_permission_set', { id: 'ups1', user_id: 'u_member_a', permission_set: 'qa_rep_set', ...GRANT_TERMS }, { context: ADMIN_A } as any);
    expectMembershipRefusal(await refusalOf(() => h.engine.update(
      'sys_user_permission_set', { id: 'ups1', user_id: 'u_member_b' }, { context: ADMIN_A } as any,
    )));
    const [row] = await rowsOf(h, 'sys_user_permission_set', { id: 'ups1' });
    expect(row?.user_id).toBe('u_member_a');
  });

  it('a grant with NO organization is global and is never judged by membership', async () => {
    // Under `single`, a writer with no active organization stores no
    // organization at all: the row applies in every organization context and
    // names none to be a member of.
    const h = await boot();
    const NO_ORG_ADMIN = { userId: 'u_admin', positions: [], permissions: ['qa_admin'] };
    await h.engine.insert(
      'sys_user_permission_set', { user_id: 'u_nobody', permission_set: 'qa_rep_set', ...GRANT_TERMS }, { context: NO_ORG_ADMIN } as any,
    );
    const [row] = await rowsOf(h, 'sys_user_permission_set', { user_id: 'u_nobody' });
    expect(row?.organization_id ?? null).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The `single` posture — a stock deployment is unaffected
// ---------------------------------------------------------------------------

describe('single posture', () => {
  it('a writer whose active organization holds the user (what the auto membership policy binds every user to) is accepted', async () => {
    const h = await boot();
    const created = await h.engine.insert(
      'sys_user_position', { user_id: 'u_member_a', position: 'qa_rep' }, { context: ADMIN_A } as any,
    );
    expect(created).toMatchObject({ user_id: 'u_member_a' });
    const [row] = await rowsOf(h, 'sys_user_position', { user_id: 'u_member_a' });
    expect(row?.organization_id).toBe(ORG_A);
  });

  it('a writer with no active organization stores an organization-less row, which is not judged', async () => {
    const h = await boot();
    const NO_ORG_ADMIN = { userId: 'u_admin', positions: [], permissions: ['qa_admin'] };
    const created = await h.engine.insert(
      'sys_user_position', { user_id: 'u_nobody', position: 'qa_rep' }, { context: NO_ORG_ADMIN } as any,
    );
    expect(created).toMatchObject({ user_id: 'u_nobody' });
  });

  it('the predicate is the same on every posture: an organization-scoped row naming a non-member is refused', async () => {
    const h = await boot();
    expectMembershipRefusal(await refusalOf(() => h.engine.insert(
      'sys_user_position', { user_id: 'u_member_b', position: 'qa_rep' }, { context: ADMIN_A } as any,
    )));
  });

  it('a membership read that fails refuses the write rather than admitting it unchecked', async () => {
    const h = await boot({ members: 'unprovisioned' });
    const err = await refusalOf(() => h.engine.insert(
      'sys_user_position', { user_id: 'u_member_a', position: 'qa_rep' }, { context: ADMIN_A } as any,
    ));
    // Not the membership verdict — the read never answered, so no verdict is claimed.
    expect(envelopeOf(err).code).not.toBe('VALIDATION_FAILED');
    expect(await rowsOf(h, 'sys_user_position', { user_id: 'u_member_a' })).toHaveLength(0);
  });

  it('a composition with no membership object registered has no membership to judge, and stands down', async () => {
    const h = await boot({ members: false });
    const created = await h.engine.insert(
      'sys_user_position', { user_id: 'u_member_b', position: 'qa_rep' }, { context: ADMIN_A } as any,
    );
    expect(created).toMatchObject({ user_id: 'u_member_b' });
  });
});

// ---------------------------------------------------------------------------
// A holder the caller cannot read
// ---------------------------------------------------------------------------

/**
 * A refused grant holder the caller cannot read is answered as a holder that
 * does not exist — one answer, the engine's own reference refusal, whatever
 * that holder is. One id is named in three stores (a member of the row's
 * organization, a member of another organization only, no user at all) by a
 * caller whose `sys_user` read is narrower than organization membership, and
 * the whole answer an HTTP door serves is compared byte for byte. A holder the
 * caller CAN read keeps the membership refusal, and the refusal SET is the
 * ruled one on every path.
 */
describe('a refused grant holder the caller cannot read is answered as a holder that does not exist', () => {
  const HOLDER = 'u_x';
  type Store = 'member here' | 'member elsewhere' | 'no such user';
  const STORES: readonly Store[] = ['member here', 'member elsewhere', 'no such user'];

  /** May write both grant tables; reads its own `sys_user` row only. Not a member of org_a itself. */
  const OWN_ROW_ADMIN_A = { userId: 'u_admin_a', positions: [], permissions: ['qa_admin_own_user_row'], tenantId: ORG_A };
  /** The same grants, held by a member of org_a. */
  const OWN_ROW_MEMBER_A = { userId: 'u_member_a', positions: [], permissions: ['qa_admin_own_user_row'], tenantId: ORG_A };

  /** `boot`, then the holder as `store` says: a `sys_user` row and one membership, or nothing at all. */
  async function bootWith(store: Store, opts: BootOptions = { walled: true }) {
    const h = await boot(opts);
    if (store !== 'no such user') {
      await provisionRigUsers(h.engine, [HOLDER]);
      const org = store === 'member here' ? ORG_A : ORG_B;
      await h.engine.insert(
        'sys_member', { id: 'm_x', user_id: HOLDER, organization_id: org, role: 'member' },
        { context: { isSystem: true, tenantId: org } } as any,
      );
    }
    return h;
  }

  /** Everything an HTTP door serves for this throw: status, codes, message and every field entry. */
  const wireOf = (e: unknown): string => JSON.stringify(resolveThrownHttpError(e));

  /** One answer across the stores, and that answer the reference refusal at `user_id`. */
  function expectOneHolderAnswer(answers: ReadonlyMap<Store, unknown>) {
    const wires = STORES.map((s) => wireOf(answers.get(s)));
    for (const [i, s] of STORES.entries()) expect(wires[i], s).toBe(wires[0]);
    const env = envelopeOf(answers.get(STORES[0]));
    expectMembershipRefusal(answers.get(STORES[0]));
    expect(env.fields[0]?.constraint?.target).toBe('sys_user');
  }

  it('CONTROL: the caller reads its own sys_user row and never the holder, which exists in two of the stores', async () => {
    for (const store of STORES) {
      const h = await bootWith(store);
      const seen = await h.engine.find('sys_user', { where: { id: { $in: ['u_admin_a', HOLDER] } }, context: OWN_ROW_ADMIN_A });
      expect(seen.map((r) => r.id), store).toEqual(['u_admin_a']);
      expect(await rowsOf(h, 'sys_user', { id: HOLDER }), store).toHaveLength(store === 'no such user' ? 0 : 1);
      expect(await rowsOf(h, 'sys_member', { user_id: HOLDER }), store).toHaveLength(store === 'no such user' ? 0 : 1);
    }
  });

  for (const [object, row] of [
    ['sys_user_position', { position: 'qa_rep' }],
    ['sys_user_permission_set', { permission_set: 'qa_rep_set', ...GRANT_TERMS }],
  ] as const) {
    it(`${object}: an insert naming it gets one answer in every store, and stores nothing`, async () => {
      const answers = new Map<Store, unknown>();
      for (const store of STORES) {
        const h = await bootWith(store);
        answers.set(store, await refusalOf(() => h.engine.insert(
          object, { user_id: HOLDER, ...row }, { context: OWN_ROW_ADMIN_A } as any,
        )));
        expect(await rowsOf(h, object, { user_id: HOLDER }), store).toHaveLength(0);
      }
      expectOneHolderAnswer(answers);
    });

    it(`${object}: an update by id that moves the holder to it gets one answer in every store; the stored row is untouched`, async () => {
      const answers = new Map<Store, unknown>();
      for (const store of STORES) {
        const h = await bootWith(store);
        await h.engine.insert(
          object, { id: 'g1', user_id: 'u_member_a', organization_id: ORG_A, ...row },
          { context: { isSystem: true, tenantId: ORG_A } } as any,
        );
        answers.set(store, await refusalOf(() => h.engine.update(
          object, { id: 'g1', user_id: HOLDER }, { context: OWN_ROW_ADMIN_A } as any,
        )));
        const [stored] = await rowsOf(h, object, { id: 'g1' });
        expect(stored?.user_id, store).toBe('u_member_a');
      }
      expectOneHolderAnswer(answers);
    });
  }

  // The end-and-reason rule (`grant-exception-terms.ts`) answers before any
  // holder is read, so what it says cannot depend on whether the holder exists.
  it('sys_user_permission_set: an insert naming it with no end date and no reason gets one answer in every store', async () => {
    const answers: string[] = [];
    for (const store of STORES) {
      const h = await bootWith(store);
      const env = envelopeOf(await refusalOf(() => h.engine.insert(
        'sys_user_permission_set', { user_id: HOLDER, permission_set: 'qa_rep_set' }, { context: OWN_ROW_ADMIN_A } as any,
      )));
      expect(env.fields.map((f: any) => [f.field, f.code]), store).toEqual([['valid_until', 'required'], ['reason', 'required']]);
      answers.push(JSON.stringify(env));
    }
    expect(new Set(answers).size).toBe(1);
  });

  // [#32164, contract review 6817263634 should-fix A] The one-grant check steps aside on the same holders.
  // BASE (ec39bd8e5): it answered first, 409 DUPLICATE_RECORD. CONTROL: a holder the caller reads gets the 409.
  describe('[#32164] a holder the caller cannot read that already holds the set: the same one answer, never a 409', () => {
    const SET = 'qa_rep_set';
    const held = async (h: Harness, user: string) => h.engine.insert(
      'sys_user_permission_set', { id: `held_${user}`, user_id: user, permission_set: SET, organization_id: ORG_A, ...GRANT_TERMS },
      { context: { isSystem: true, tenantId: ORG_A } } as any,
    );

    it('an insert naming it: one answer in every store, the reference refusal at user_id; nothing new is stored', async () => {
      const answers = new Map<Store, unknown>();
      for (const store of STORES) {
        const h = await bootWith(store);
        if (store !== 'no such user') await held(h, HOLDER);
        answers.set(store, await refusalOf(() => h.engine.insert(
          'sys_user_permission_set', { user_id: HOLDER, permission_set: SET, ...GRANT_TERMS }, { context: OWN_ROW_ADMIN_A } as any,
        )));
        expect(await rowsOf(h, 'sys_user_permission_set', { user_id: HOLDER }), store).toHaveLength(store === 'no such user' ? 0 : 1);
      }
      expectOneHolderAnswer(answers);
    });

    it('an update by id moving a grant onto it: one answer in every store; the stored row is untouched', async () => {
      const answers = new Map<Store, unknown>();
      for (const store of STORES) {
        const h = await bootWith(store);
        if (store !== 'no such user') await held(h, HOLDER);
        await held(h, 'u_member_a');
        answers.set(store, await refusalOf(() => h.engine.update(
          'sys_user_permission_set', { id: 'held_u_member_a', user_id: HOLDER }, { context: OWN_ROW_ADMIN_A } as any,
        )));
        const [stored] = await rowsOf(h, 'sys_user_permission_set', { id: 'held_u_member_a' });
        expect(stored?.user_id, store).toBe('u_member_a');
      }
      expectOneHolderAnswer(answers);
    });

    it('CONTROL: a holder the caller reads that already holds the set is refused as a second grant: the engine\'s 409 duplicate-record refusal', async () => {
      const h = await bootWith('member here');
      await held(h, 'u_member_a');
      const err = await refusalOf(() => h.engine.insert(
        'sys_user_permission_set', { user_id: 'u_member_a', permission_set: SET, ...GRANT_TERMS }, { context: OWN_ROW_MEMBER_A } as any,
      ));
      expect(envelopeOf(err)).toMatchObject({ status: 409, code: 'DUPLICATE_RECORD' });
      expect(isUniqueViolationError(err)).toBe(true);
      expect(await rowsOf(h, 'sys_user_permission_set', { user_id: 'u_member_a' })).toHaveLength(1);
    });

    it('one partial batch: each row is judged on the holder it names, as written; a readable non-member is refused on membership, nothing stored', async () => {
      const h = await bootWith('member elsewhere');
      const rows = [' u_admin_a', 'u_admin_a'].map((user_id) => ({ user_id, permission_set: SET, ...GRANT_TERMS }));
      const err = await refusalOf(() => (h.engine as any).insertMany('sys_user_permission_set', rows, { context: OWN_ROW_ADMIN_A }));
      expectMembershipRefusal(err);
      expect(envelopeOf(err).fields[0]?.constraint?.target).toBe('sys_member');
      expect(await rowsOf(h, 'sys_user_permission_set', {})).toEqual([]);
    });
  });

  it("a holder the caller cannot read is read only through the caller's own door, projected to its id, and no membership is read for it", async () => {
    for (const store of STORES) {
      const h = await bootWith(store);
      const reads: Array<{ object: string; query: any }> = [];
      const find = h.engine.find.bind(h.engine);
      vi.spyOn(h.engine, 'find').mockImplementation(async (object: string, query?: any) => {
        reads.push({ object, query });
        return find(object, query);
      });
      expectMembershipRefusal(await refusalOf(() => h.engine.insert(
        'sys_user_position', { user_id: HOLDER, position: 'qa_rep' }, { context: OWN_ROW_ADMIN_A } as any,
      )), store);
      const namesHolder = (q: any) => JSON.stringify(q?.where ?? null).includes(`"${HOLDER}"`);
      const holderReads = reads.filter((r) => r.object === 'sys_user' && namesHolder(r.query));
      expect(holderReads.length, store).toBeGreaterThan(0);
      for (const r of holderReads) {
        expect(r.query?.context?.isSystem, store).toBeFalsy();
        expect(r.query?.context?.userId, store).toBe(OWN_ROW_ADMIN_A.userId);
        expect(r.query?.fields, store).toEqual(['id']);
      }
      expect(reads.filter((r) => r.object === 'sys_member' && namesHolder(r.query)), store).toEqual([]);
    }
  });

  it('a holder the caller CAN read keeps the membership refusal; a readable member is admitted', async () => {
    const h = await bootWith('member elsewhere');
    // The caller's own row is readable, and the caller is no member of org_a.
    const err = await refusalOf(() => h.engine.insert(
      'sys_user_position', { user_id: 'u_admin_a', position: 'qa_rep' }, { context: OWN_ROW_ADMIN_A } as any,
    ));
    expectMembershipRefusal(err);
    expect(envelopeOf(err).fields[0]?.constraint?.target).toBe('sys_member');
    expect(await rowsOf(h, 'sys_user_position', { user_id: 'u_admin_a' })).toHaveLength(0);

    await h.engine.insert(
      'sys_user_position', { user_id: 'u_member_a', position: 'qa_rep' }, { context: OWN_ROW_MEMBER_A } as any,
    );
    const [row] = await rowsOf(h, 'sys_user_position', { user_id: 'u_member_a' });
    expect(row?.organization_id).toBe(ORG_A);
  });

  it('the refusal set is unchanged: an update that moves only the organization still judges a holder the caller cannot read on membership', async () => {
    const h = await bootWith('member here', {});
    await h.engine.insert(
      'sys_user_position', { id: 'mv', user_id: HOLDER, position: 'qa_rep', organization_id: ORG_A },
      { context: { isSystem: true, tenantId: ORG_A } } as any,
    );
    const err = await refusalOf(() => h.engine.update(
      'sys_user_position', { id: 'mv', organization_id: ORG_B }, { context: OWN_ROW_ADMIN_A } as any,
    ));
    expectMembershipRefusal(err);
    expect((await rowsOf(h, 'sys_user_position', { id: 'mv' }))[0]?.organization_id).toBe(ORG_A);

    // Positive control: once the holder is a member there, the same move lands.
    await h.engine.insert(
      'sys_member', { id: 'm_x_b', user_id: HOLDER, organization_id: ORG_B, role: 'member' },
      { context: { isSystem: true, tenantId: ORG_B } } as any,
    );
    await h.engine.update('sys_user_position', { id: 'mv', organization_id: ORG_B }, { context: OWN_ROW_ADMIN_A } as any);
    expect((await rowsOf(h, 'sys_user_position', { id: 'mv' }))[0]?.organization_id).toBe(ORG_B);
  });

  it('under the shipped user read, a member is admitted, and a user outside the organization gets the answer a missing user gets', async () => {
    const orgAPeers = (store: Store) => [
      'u_admin_a', ...MEMBERSHIPS.filter((m) => m.organization_id === ORG_A).map((m) => m.user_id),
      ...(store === 'member here' ? [HOLDER] : []),
    ];
    const caller = (store: Store) => ({
      userId: 'u_admin_a', positions: [], permissions: ['qa_admin_shipped_user_read'], tenantId: ORG_A,
      org_user_ids: orgAPeers(store),
    });
    const answers = new Map<Store, unknown>();
    for (const store of STORES) {
      const h = await bootWith(store);
      const write = () => h.engine.insert(
        'sys_user_position', { user_id: HOLDER, position: 'qa_rep' }, { context: caller(store) } as any,
      );
      if (store === 'member here') {
        await write();
        expect(await rowsOf(h, 'sys_user_position', { user_id: HOLDER })).toHaveLength(1);
      } else {
        answers.set(store, await refusalOf(write));
      }
    }
    expect(wireOf(answers.get('member elsewhere'))).toBe(wireOf(answers.get('no such user')));
    expectMembershipRefusal(answers.get('no such user'));
  });

  it('a composition with no sys_user object leaves the reference check nothing to read: membership is judged here', async () => {
    const h = await boot({ walled: true, users: false });
    expectMembershipRefusal(await refusalOf(() => h.engine.insert(
      'sys_user_position', { user_id: 'u_member_b', position: 'qa_rep' }, { context: ADMIN_A } as any,
    )));
    expect(await rowsOf(h, 'sys_user_position', { user_id: 'u_member_b' })).toHaveLength(0);
    await h.engine.insert('sys_user_position', { user_id: 'u_member_a', position: 'qa_rep' }, { context: ADMIN_A } as any);
    expect(await rowsOf(h, 'sys_user_position', { user_id: 'u_member_a' })).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

describe('registration', () => {
  it('both hooks bind under one package when the plugin starts, and a re-registration replaces them', async () => {
    const h = await boot();
    expect(registerGrantHolderMembershipRefusal(h.engine as any)).toBe(true);
    expect((h.engine as any).unregisterHooksByPackage(GRANT_HOLDER_MEMBERSHIP_HOOK_PACKAGE)).toBe(2);
  });

  it('an engine with no hook registry is reported, not silently left unguarded', () => {
    const warn = vi.fn();
    expect(registerGrantHolderMembershipRefusal({} as any, { warn })).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
