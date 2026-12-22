// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `sys_user_position` write whose `position` names no position the security
 * catalog holds (ADR-0131 D3/D4) is refused — `400 VALIDATION_FAILED`, `reference_not_found` at `position` —
 * instead of answering 201 over an assignment that resolves to nothing.
 *
 * Measured on a REAL `ObjectQL` engine over a real SQL driver with the REAL
 * `SecurityPlugin` registered on it the way a kernel composition does, because
 * the refusal is an engine middleware whose whole contract is WHERE it runs in
 * that chain: inside the security middleware, after authorization.
 *
 * Every refusal is identified by its ADR-0112 envelope — `code` and `status`,
 * read through `resolveThrownHttpError`, the resolver both HTTP doors answer
 * with — never by a bare `toThrow()`: a throw-shaped assertion stays green when
 * a DIFFERENT refusal fires first, and on this table the delegated-admin gate
 * is always one step earlier.
 *
 * The ruling this executes keeps a CONTROL LEG, and so does this suite: the
 * same account that an id-spelled assignment leaves reading nothing reads rows
 * the moment it holds the same permission set through a direct
 * `sys_user_permission_set` grant. Without that leg "the account reads nothing"
 * and "the permission set is misconfigured" are one observation again.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveUserAuthzGrants } from '@objectstack/core';
import { resolveThrownHttpError } from '@objectstack/types';
import type { PermissionSet } from '@objectstack/spec/security';

import { SecurityPlugin } from './security-plugin.js';
import { SysUser, SysMember } from '@objectstack/platform-objects/identity';
import { SysMetadataActivation } from '@objectstack/platform-objects/system';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { namesWithoutCatalogRow, positionNotInCatalogMessage } from './position-catalog-refusal.js';
import { relaxTenantColumns } from './pre-18-tenant-column.testkit.js';
import { provisionRigUsers } from './__tests__/rig-users.testkit.js';
import { GRANT_TERMS } from './__tests__/grant-terms.testkit.js';

// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------

/** The fallback every authenticated caller resolves: it grants nothing here. */
const MEMBER_DEFAULT = {
  name: 'member_default',
  label: 'Member',
  objects: {},
} as unknown as PermissionSet;

/** A tenant-level administrator (ADR-0066 superuser wildcard): the gate admits it, CRUD admits it. */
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

/**
 * The `organization_admin` shape: the superuser wildcard (so the delegated-admin
 * gate admits it) with an EXPLICIT per-table deny on the assignment table (so
 * the CRUD check refuses it). A caller the platform will not let write this
 * table must never learn anything from the catalog.
 */
const QA_ORG_ADMIN_LIKE = {
  name: 'qa_org_admin_like',
  label: 'QA Org Admin (read-only on RBAC)',
  objects: {
    '*': {
      allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true,
      viewAllRecords: true, modifyAllRecords: true,
    },
    sys_user_position: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
  },
} as unknown as PermissionSet;

const QA_INQUIRY = {
  name: 'qa_inquiry',
  label: 'Inquiry',
  fields: {
    id: { name: 'id', type: 'text', primaryKey: true },
    subject: { name: 'subject', type: 'text' },
  },
};

const SYS = { isSystem: true } as const;
const ADMIN = { userId: 'u_admin', positions: [], permissions: ['qa_admin'] };
const ORG_ADMIN_LIKE = { userId: 'u_org_admin', positions: [], permissions: ['qa_org_admin_like'] };
const PLAIN_MEMBER = { userId: 'u_member', positions: [], permissions: [] };
/**
 * The organization the grant-resolving legs below run in. A grant row takes
 * effect only in the organization that owns it (`grantAppliesInTenant`), so a
 * leg that reads what an assignment grants writes it from inside `org_a` and
 * resolves it there.
 */
const GRANT_ORG = 'org_a';
const ADMIN_IN_GRANT_ORG = { ...ADMIN, tenantId: GRANT_ORG };

/** A position record id — the spelling the measured authors wrote where the position's NAME belongs. */
const AUDITOR_POSITION_ID = 'position_mtur8hz5jp7ptm3r';

/** [#29029] Every user this suite's writes name or act as: each gets a `sys_user` row. */
const RIG_USERS = [
  'u_admin', 'u_b1', 'u_b2', 'u_bx', 'u_echo', 'u_fossil', 'u_holder', 'u_member', 'u_multi',
  'u_named', 'u_ns', 'u_nsu', 'u_ob', 'u_ob2', 'u_op', 'u_org_admin', 'u_plain', 'u_reg',
  'u_retired', 'u_sys', 'u_tok', 'u_tok_ok', 'u_up', 'u_wa', 'u_wb', 'u_wc', 'u_wf', 'u_wm',
  'u_wo', 'u_x',
];

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

async function boot(opts: { walled?: boolean } = {}) {
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.position-catalog-refusal',
    name: 'Position catalog refusal',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    // `sys_member` is provisioned: an organization-scoped assignment must name
    // a member of its organization (`grant-holder-membership-refusal.ts`).
    // `sys_metadata_activation`: the ledger the resolver reads deactivation from (ADR-0131 D3).
    objects: [SysUserPosition, SysUserPermissionSet, SysMember, SysMetadataActivation, QA_INQUIRY],
  } as any);
  await engine.syncSchemas();
  // The organization-less holdings and rows below exist only on a store built
  // before 18.x (ADR-0131 D1 makes a fresh tenant column NOT NULL): this is it.
  await relaxTenantColumns(engine, ['sys_user_position', 'qa_inquiry']);
  // [#21516] The authz resolver reads these on every grant resolution; in a
  // deployment the auth and security plugins register them. This harness
  // composes neither, so the ones its app does not declare are registered
  // here, AFTER the DDL above, and stay unprovisioned: the resolver reads a
  // missing table and answers "no grants", exactly as it did when the engine
  // still handed an unregistered name to the driver (which it now refuses).
  for (const o of [SysUser, SysMember, SysUserPosition, SysUserPermissionSet]) {
    if (!engine.registry.getObject(o.name)) engine.registry.registerObject(o as never, 'qa.authz-read-set');
  }
  // [#29029] …except `sys_user`, which is provisioned with a row for every
  // holder the writes name: the engine's `user_id` reference check reads the
  // holder through the caller's read door, so the position check is what is
  // measured.
  await provisionRigUsers(engine, RIG_USERS);
  engines.push(engine);

  const warn = vi.fn();
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        type === 'permission'
          ? ([MEMBER_DEFAULT, QA_ADMIN, QA_ORG_ADMIN_LIKE] as Array<{ name?: string }>).find((s) => s?.name === name) ?? null
          : engine.getSchema(name) ?? null,
      list: async () => [MEMBER_DEFAULT, QA_ADMIN, QA_ORG_ADMIN_LIKE],
    },
    ...(opts.walled
      ? { 'org-scoping': { name: 'com.objectstack.org-scoping' }, tenancy: { posture: 'isolated' } }
      : {}),
  };
  const ctx: any = {
    logger: { info: vi.fn(), warn, error: vi.fn(), debug: vi.fn() },
    // Lifecycle hooks are collected and never fired: the fixture seeds every
    // row it reads itself, and a boot-time bootstrap racing the suite's own
    // writes (and its teardown) would only add noise to what is measured.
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

  // A walled posture refuses an organization-less system write on a
  // tenant-scoped object, so the fixture is seeded INTO org_a there.
  const seed = opts.walled ? { isSystem: true, tenantId: 'org_a' } : SYS;

  // [ADR-0131 D3, ADR-0126 §4] ADR-0049 shape E: `qa_retired` is deactivated in
  // the activation ledger, the switch the resolver honours — still a position,
  // still bound by its definition below.
  await engine.insert('sys_metadata_activation', {
    metadata_type: 'position', name: 'qa_retired', package_id: 'com.objectstack.qa.position-catalog-refusal', active: false,
  }, { context: seed } as any);
  await engine.insert('qa_inquiry', [
    { id: 'inq_1', subject: 'one' },
    { id: 'inq_2', subject: 'two' },
    { id: 'inq_3', subject: 'three' },
  ], { context: seed } as any);
  // [ADR-0131 D3/D4] What the resolver reads: the set's definition, and each
  // position's definition naming it.
  const pkg = 'com.objectstack.qa.position-catalog-refusal';
  engine.registry.registerItem('permission', {
    name: 'qa_auditor_set', label: 'QA Auditor', objects: { qa_inquiry: { allowRead: true, viewAllRecords: true } },
  } as any, 'name' as any, pkg);
  for (const [name, label] of [['qa_auditor', 'Auditor'], ['qa_retired', 'Retired']]) {
    engine.registry.registerItem('position', { name, label, permissionSets: ['qa_auditor_set'] } as any, 'name' as any, pkg);
  }

  return { engine, warn };
}

type Harness = Awaited<ReturnType<typeof boot>>;

/** Make `userId` a member of `organizationId`, so an assignment scoped there may name them. */
async function addMember(h: Harness, userId: string, organizationId: string): Promise<void> {
  await h.engine.insert('sys_member', { user_id: userId, organization_id: organizationId, role: 'member' },
    { context: { isSystem: true, tenantId: organizationId } } as any);
}

/** What an account reads of `qa_inquiry` in {@link GRANT_ORG}, through the real resolver and the real middleware. */
async function rowsReadBy(h: Harness, userId: string): Promise<number> {
  const g = await resolveUserAuthzGrants(h.engine, userId, { tenantId: GRANT_ORG });
  try {
    const rows = await h.engine.find('qa_inquiry', {
      context: { userId, positions: g.positions, permissions: g.permissions },
    });
    return Array.isArray(rows) ? rows.length : 0;
  } catch (e: any) {
    // An account holding nothing on the object is refused the read outright;
    // for this suite that is "reads nothing", the card's observation.
    if (e?.code === 'PERMISSION_DENIED') return 0;
    throw e;
  }
}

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

async function assignmentsOf(h: Harness, userId: string): Promise<any[]> {
  const rows = await h.engine.find('sys_user_position', { where: { user_id: userId }, context: SYS });
  return Array.isArray(rows) ? rows : [];
}

// ---------------------------------------------------------------------------
// The refusal, and the ruling's control leg
// ---------------------------------------------------------------------------

describe('a position spelled as a record id is refused, and the account is provably fine', () => {
  it('refuses 400 VALIDATION_FAILED, reference_not_found at position, naming the value and the remedy', async () => {
    const h = await boot();
    await addMember(h, 'u_holder', GRANT_ORG);
    const err = await refusalOf(() => h.engine.insert(
      'sys_user_position', { user_id: 'u_holder', position: AUDITOR_POSITION_ID }, { context: ADMIN_IN_GRANT_ORG } as any,
    ));
    const env = envelopeOf(err);
    expect(env.code).toBe('VALIDATION_FAILED');
    expect(env.status).toBe(400);
    expect(env.fields).toHaveLength(1);
    expect(env.fields[0]).toMatchObject({
      field: 'position',
      code: 'reference_not_found',
      value: AUDITOR_POSITION_ID,
      constraint: { target: 'position', targetField: 'name' },
    });
    // The remedy names the column's contract: a position's machine name, never a record id.
    expect(env.fields[0].message).toBe(positionNotInCatalogMessage(AUDITOR_POSITION_ID));

    // Nothing was stored, and the account reads nothing …
    expect(await assignmentsOf(h, 'u_holder')).toHaveLength(0);
    expect(await rowsReadBy(h, 'u_holder')).toBe(0);

    // … CONTROL LEG, same account: a direct grant of the set the position
    // distributes reads rows at once, so the account, the set and the object
    // are fine — the refused edge was the whole difference.
    await h.engine.insert(
      'sys_user_permission_set', { user_id: 'u_holder', permission_set: 'qa_auditor_set', ...GRANT_TERMS }, { context: ADMIN_IN_GRANT_ORG } as any,
    );
    expect(await rowsReadBy(h, 'u_holder')).toBe(3);
  });

  it('refuses a name no catalog row carries, with the generic remedy', async () => {
    const h = await boot();
    const err = await refusalOf(() => h.engine.insert(
      'sys_user_position', { user_id: 'u_holder', position: 'totally_not_a_position' }, { context: ADMIN } as any,
    ));
    const env = envelopeOf(err);
    expect(env.code).toBe('VALIDATION_FAILED');
    expect(env.status).toBe(400);
    expect(env.fields.map((f) => [f.field, f.code, f.value])).toEqual([
      ['position', 'reference_not_found', 'totally_not_a_position'],
    ]);
    expect(env.fields[0].message).toBe(positionNotInCatalogMessage('totally_not_a_position'));
    expect(await assignmentsOf(h, 'u_holder')).toHaveLength(0);
  });
});

describe('the accepted half — a catalog NAME, active or deactivated', () => {
  it('a position registered after boot is accepted — the catalog is read per write', async () => {
    const h = await boot();
    h.engine.registry.registerItem('position', { name: 'qa_registry_only', label: 'Registry only' } as any, 'name' as any, 'com.objectstack.qa.position-catalog-refusal');
    const created = await h.engine.insert(
      'sys_user_position', { user_id: 'u_reg', position: 'qa_registry_only' }, { context: ADMIN } as any,
    );
    expect(created).toMatchObject({ position: 'qa_registry_only' });
  });

  it('a catalog name is accepted and resolves: the holder reads rows', async () => {
    const h = await boot();
    await addMember(h, 'u_named', GRANT_ORG);
    const created = await h.engine.insert(
      'sys_user_position', { user_id: 'u_named', position: 'qa_auditor' }, { context: ADMIN_IN_GRANT_ORG } as any,
    );
    expect(created).toMatchObject({ user_id: 'u_named', position: 'qa_auditor', organization_id: GRANT_ORG });
    expect(await rowsReadBy(h, 'u_named')).toBe(3);
  });

  it('ADR-0049 shape E: a DEACTIVATED position is still a position — accepted, stored, and grants nothing', async () => {
    const h = await boot();
    await addMember(h, 'u_retired', GRANT_ORG);
    const created = await h.engine.insert(
      'sys_user_position', { user_id: 'u_retired', position: 'qa_retired' }, { context: ADMIN_IN_GRANT_ORG } as any,
    );
    expect(created).toMatchObject({ position: 'qa_retired', organization_id: GRANT_ORG });
    expect(await assignmentsOf(h, 'u_retired')).toHaveLength(1);
    // It stops granting (the resolver drops the deactivated name) — it is not refused.
    expect(await rowsReadBy(h, 'u_retired')).toBe(0);
  });

  it('single posture: an organization-bound writer is judged against the same environment catalog', async () => {
    // [ADR-0131 D3] The catalog takes no organization: a writer bound to one
    // reads the same definitions as a writer bound to none.
    const h = await boot();
    const orgBound = { ...ADMIN, tenantId: 'org_a' };
    await addMember(h, 'u_ob', 'org_a');
    const created = await h.engine.insert(
      'sys_user_position', { user_id: 'u_ob', position: 'qa_auditor' }, { context: orgBound } as any,
    );
    expect(created).toMatchObject({ position: 'qa_auditor' });
    const env = envelopeOf(await refusalOf(() => h.engine.insert(
      'sys_user_position', { user_id: 'u_ob2', position: 'nope_position' }, { context: orgBound } as any,
    )));
    expect([env.code, env.status]).toEqual(['VALIDATION_FAILED', 400]);
    expect(env.fields[0]).toMatchObject({ field: 'position', code: 'reference_not_found', value: 'nope_position' });
  });
});

// ---------------------------------------------------------------------------
// Every write shape that stores a new name
// ---------------------------------------------------------------------------

describe('every non-system write that stores a new position name is judged', () => {
  it('a batch insert with one bad row is refused whole, naming only the bad value; nothing is stored', async () => {
    const h = await boot();
    const err = await refusalOf(() => h.engine.insert('sys_user_position', [
      { user_id: 'u_b1', position: 'qa_auditor' },
      { user_id: 'u_b2', position: 'nope_position' },
    ], { context: ADMIN } as any));
    const env = envelopeOf(err);
    expect(env.code).toBe('VALIDATION_FAILED');
    expect(env.status).toBe(400);
    expect(env.fields.map((f) => [f.field, f.code, f.value])).toEqual([
      ['position', 'reference_not_found', 'nope_position'],
    ]);
    expect(await assignmentsOf(h, 'u_b1')).toHaveLength(0);
    expect(await assignmentsOf(h, 'u_b2')).toHaveLength(0);
  });

  it('an update by id that CHANGES position to an unknown name is refused; the stored row is untouched', async () => {
    const h = await boot();
    await h.engine.insert('sys_user_position', { id: 'upa', user_id: 'u_up', position: 'qa_auditor' }, { context: ADMIN } as any);
    const err = await refusalOf(() => h.engine.update(
      'sys_user_position', { id: 'upa', position: AUDITOR_POSITION_ID }, { context: ADMIN } as any,
    ));
    const env = envelopeOf(err);
    expect(env.code).toBe('VALIDATION_FAILED');
    expect(env.status).toBe(400);
    expect(env.fields[0]).toMatchObject({ field: 'position', code: 'reference_not_found', value: AUDITOR_POSITION_ID });
    expect((await assignmentsOf(h, 'u_up'))[0]?.position).toBe('qa_auditor');
  });

  it('a predicate update (multi) setting an unknown name is refused', async () => {
    const h = await boot();
    await h.engine.insert('sys_user_position', { id: 'upm', user_id: 'u_multi', position: 'qa_auditor' }, { context: ADMIN } as any);
    const err = await refusalOf(() => h.engine.update(
      'sys_user_position', { position: 'nope_position' }, { where: { user_id: 'u_multi' }, multi: true, context: ADMIN } as any,
    ));
    const env = envelopeOf(err);
    expect(env.code).toBe('VALIDATION_FAILED');
    expect(env.status).toBe(400);
    expect(env.fields[0]).toMatchObject({ field: 'position', code: 'reference_not_found', value: 'nope_position' });
    expect((await assignmentsOf(h, 'u_multi'))[0]?.position).toBe('qa_auditor');
  });

  it('an update that does not change position is not judged — a stored fossil stays editable', async () => {
    const h = await boot();
    // A row that predates the refusal, written where it is not judged (a system write).
    await h.engine.insert('sys_user_position', { id: 'fossil', user_id: 'u_fossil', position: 'gone_position' }, { context: SYS } as any);
    // Editing another column, with and without the unchanged value echoed back.
    await h.engine.update('sys_user_position', { id: 'fossil', reason: 'edited' }, { context: ADMIN } as any);
    await h.engine.update('sys_user_position', { id: 'fossil', position: 'gone_position', reason: 'echoed' }, { context: ADMIN } as any);
    const [row] = await assignmentsOf(h, 'u_fossil');
    expect(row).toMatchObject({ position: 'gone_position', reason: 'echoed' });
  });
});

// ---------------------------------------------------------------------------
// A position that is not a string is judged by its string form
// ---------------------------------------------------------------------------

describe('a non-string position is judged by its string form', () => {
  // The engine's `text` validation refuses none of these, and the write stores
  // each one with 201, so they are this refusal's to judge. The string form is
  // String(value) for a scalar and the JSON text for an object or array.

  it('insert: a number, a boolean, an object and an array are refused 400, reference_not_found at their string form', async () => {
    const h = await boot();
    for (const [position, text] of [
      [123, '123'],
      [true, 'true'],
      [{}, '{}'],
      // Judged as its JSON text, never as String(['qa_auditor']) === 'qa_auditor',
      // which would accept an array naming a real position that resolves nothing.
      [['qa_auditor'], '["qa_auditor"]'],
    ] as const) {
      const env = envelopeOf(await refusalOf(() => h.engine.insert(
        'sys_user_position', { user_id: 'u_ns', position }, { context: ADMIN } as any,
      )));
      expect([env.code, env.status], text).toEqual(['VALIDATION_FAILED', 400]);
      expect(env.fields, text).toHaveLength(1);
      expect(env.fields[0], text).toMatchObject({ field: 'position', code: 'reference_not_found', value: text });
      expect(env.fields[0].message, text).toBe(positionNotInCatalogMessage(text));
    }
    expect(await assignmentsOf(h, 'u_ns')).toHaveLength(0);
  });

  it('update by id: a numeric and a boolean position are refused 400; the stored row is untouched', async () => {
    const h = await boot();
    await h.engine.insert('sys_user_position', { id: 'ups', user_id: 'u_nsu', position: 'qa_auditor' }, { context: ADMIN } as any);
    for (const [position, text] of [[123, '123'], [true, 'true']] as const) {
      const env = envelopeOf(await refusalOf(() => h.engine.update(
        'sys_user_position', { id: 'ups', position }, { context: ADMIN } as any,
      )));
      expect([env.code, env.status], text).toEqual(['VALIDATION_FAILED', 400]);
      expect(env.fields[0], text).toMatchObject({ field: 'position', code: 'reference_not_found', value: text });
    }
    expect((await assignmentsOf(h, 'u_nsu'))[0]?.position).toBe('qa_auditor');
  });

  it('an operator object is the engine\'s to refuse: invalid_type (#5922), never reference_not_found', async () => {
    const h = await boot();
    for (const position of [{ $in: ['x'] }, { $in: [], a: 1 }]) {
      const label = JSON.stringify(position);
      const env = envelopeOf(await refusalOf(() => h.engine.insert(
        'sys_user_position', { user_id: 'u_op', position }, { context: ADMIN } as any,
      )));
      expect([env.code, env.status], label).toEqual(['VALIDATION_FAILED', 400]);
      expect(env.fields[0], label).toMatchObject({ field: 'position', code: 'invalid_type' });
    }
    expect(await assignmentsOf(h, 'u_op')).toHaveLength(0);
  });

  it('an object with no declared operator key is judged: { a: 1 } and { $foo: 1 } are refused reference_not_found', async () => {
    const h = await boot();
    for (const [position, text] of [[{ a: 1 }, '{"a":1}'], [{ $foo: 1 }, '{"$foo":1}']] as const) {
      const env = envelopeOf(await refusalOf(() => h.engine.insert(
        'sys_user_position', { user_id: 'u_plain', position }, { context: ADMIN } as any,
      )));
      expect([env.code, env.status], text).toEqual(['VALIDATION_FAILED', 400]);
      expect(env.fields[0], text).toMatchObject({ field: 'position', code: 'reference_not_found', value: text });
      expect(env.fields[0].message, text).toBe(positionNotInCatalogMessage(text));
    }
    expect(await assignmentsOf(h, 'u_plain')).toHaveLength(0);
    // Judged, not failed open: the catalog read never gave up on these names.
    expect(h.warn.mock.calls.filter((c) => String(c[0]).includes('could not be read'))).toHaveLength(0);
  });

  it('a placeholder-shaped name is compared literally, never resolved as a filter token', async () => {
    const h = await boot();
    for (const text of ['{nope_tok}', '{current_user_id}']) {
      const env = envelopeOf(await refusalOf(() => h.engine.insert(
        'sys_user_position', { user_id: 'u_tok', position: text }, { context: ADMIN } as any,
      )));
      expect([env.code, env.status], text).toEqual(['VALIDATION_FAILED', 400]);
      expect(env.fields[0], text).toMatchObject({ field: 'position', code: 'reference_not_found', value: text });
    }
    // A catalog position that really carries such a name is found, so the predicate holds.
    h.engine.registry.registerItem('position', { name: '{lit_pos}', label: 'Literal' } as any, 'name' as any, 'com.objectstack.qa.position-catalog-refusal');
    const created = await h.engine.insert(
      'sys_user_position', { user_id: 'u_tok_ok', position: '{lit_pos}' }, { context: ADMIN } as any,
    );
    expect(created).toMatchObject({ position: '{lit_pos}' });
    expect(h.warn.mock.calls.filter((c) => String(c[0]).includes('could not be read'))).toHaveLength(0);
  });

  it("update by id: 123 echoed over a stored '123' is an unchanged value, not judged", async () => {
    const h = await boot();
    // A row written where it is not judged (a system write), whose text names no catalog row.
    await h.engine.insert('sys_user_position', { id: 'upe', user_id: 'u_echo', position: '123' }, { context: SYS } as any);
    await h.engine.update('sys_user_position', { id: 'upe', position: 123, reason: 'echoed' }, { context: ADMIN } as any);
    expect((await assignmentsOf(h, 'u_echo'))[0]).toMatchObject({ reason: 'echoed' });
  });
});

// ---------------------------------------------------------------------------
// Scope: what it does NOT judge, pinned so the stand-down stays deliberate
// ---------------------------------------------------------------------------

describe('scope — the stand-downs are declared, not accidental', () => {
  it('an isSystem write is not judged (seed loader, invitation acceptance, platform bootstraps)', async () => {
    const h = await boot();
    const created = await h.engine.insert(
      'sys_user_position', { user_id: 'u_sys', position: 'not_in_catalog' }, { context: SYS } as any,
    );
    expect(created).toMatchObject({ position: 'not_in_catalog' });
  });

  it('authorization first: a caller who may not write the table gets 403, never the catalog verdict', async () => {
    const h = await boot();
    for (const [caller, missingName] of [
      [PLAIN_MEMBER, 'nope_position'],
      [ORG_ADMIN_LIKE, 'nope_position'],
    ] as const) {
      const err = await refusalOf(() => h.engine.insert(
        'sys_user_position', { user_id: 'u_x', position: missingName }, { context: caller } as any,
      ));
      const env = envelopeOf(err);
      expect(env.code, `caller ${caller.userId}`).toBe('PERMISSION_DENIED');
      expect(env.status, `caller ${caller.userId}`).toBe(403);
      // The identical write naming a REAL position is refused identically —
      // the answer does not depend on the catalog.
      const same = envelopeOf(await refusalOf(() => h.engine.insert(
        'sys_user_position', { user_id: 'u_x', position: 'qa_auditor' }, { context: caller } as any,
      )));
      expect([same.code, same.status]).toEqual([env.code, env.status]);
    }
  });
});

// ---------------------------------------------------------------------------
// A walled, two-organization posture
// ---------------------------------------------------------------------------

describe('walled posture, two organizations — the predicate reads the environment catalog, never an organization row', () => {
  // [ADR-0131 D3/D4] The catalog is environment-level: `qa_a_own` has a
  // definition in it and `qa_undeclared` has none, and no organization holds a
  // position of its own that could move either verdict.
  async function bootTwoOrgs() {
    const h = await boot({ walled: true });
    h.engine.registry.registerItem('position', { name: 'qa_a_own', label: 'A own' } as any, 'name' as any, 'com.objectstack.qa.position-catalog-refusal');
    return h;
  }
  const ORG_A_ADMIN = { ...ADMIN, tenantId: 'org_a' };

  it('a name that NO organization carries is refused from inside an organization', async () => {
    const h = await bootTwoOrgs();
    const env = envelopeOf(await refusalOf(() => h.engine.insert(
      'sys_user_position', { user_id: 'u_wa', position: 'nope_position' }, { context: ORG_A_ADMIN } as any,
    )));
    expect([env.code, env.status]).toEqual(['VALIDATION_FAILED', 400]);
    expect(env.fields[0]).toMatchObject({ field: 'position', code: 'reference_not_found', value: 'nope_position' });
  });

  it('a name the catalog does not hold is answered key for key like any other — by insert and by predicate update', async () => {
    // [ADR-0131 D3/D4] The verdict reads the environment catalog and nothing an
    // organization stores, so two names it does not hold get one answer: the
    // refusal is no oracle for anything an organization holds (#20297).
    const h = await bootTwoOrgs();
    const undeclared = envelopeOf(await refusalOf(() => h.engine.insert(
      'sys_user_position', { user_id: 'u_wb', position: 'qa_undeclared' }, { context: ORG_A_ADMIN } as any,
    )));
    expect([undeclared.code, undeclared.status]).toEqual(['VALIDATION_FAILED', 400]);
    expect(undeclared.fields).toHaveLength(1);
    expect(undeclared.fields[0]).toMatchObject({
      field: 'position',
      code: 'reference_not_found',
      value: 'qa_undeclared',
      constraint: { target: 'position', targetField: 'name' },
    });
    expect(undeclared.fields[0].message).toBe(positionNotInCatalogMessage('qa_undeclared'));
    // The same envelope, key for key, as another name nobody carries.
    const nowhere = envelopeOf(await refusalOf(() => h.engine.insert(
      'sys_user_position', { user_id: 'u_wb', position: 'nope_position' }, { context: ORG_A_ADMIN } as any,
    )));
    const shape = (e: typeof undeclared) => [e.code, e.status, e.fields.map((f) => [f.field, f.code, Object.keys(f).sort(), f.constraint])];
    expect(shape(undeclared)).toEqual(shape(nowhere));
    expect(await assignmentsOf(h, 'u_wb')).toHaveLength(0);

    // A predicate update that sets it reads the same catalog, and is refused the same way.
    await addMember(h, 'u_wm', 'org_a');
    await h.engine.insert('sys_user_position', { id: 'upw', user_id: 'u_wm', position: 'qa_a_own' }, { context: ORG_A_ADMIN } as any);
    const multi = envelopeOf(await refusalOf(() => h.engine.update(
      'sys_user_position', { position: 'qa_undeclared' }, { where: { user_id: 'u_wm' }, multi: true, context: ORG_A_ADMIN } as any,
    )));
    expect([multi.code, multi.status]).toEqual(['VALIDATION_FAILED', 400]);
    expect(multi.fields[0]).toMatchObject({ field: 'position', code: 'reference_not_found', value: 'qa_undeclared' });
    expect(multi.fields[0].message).toBe(positionNotInCatalogMessage('qa_undeclared'));
    expect((await assignmentsOf(h, 'u_wm'))[0]?.position).toBe('qa_a_own');
  });

  it('a name the catalog holds is accepted (control)', async () => {
    const h = await bootTwoOrgs();
    await addMember(h, 'u_wo', 'org_a');
    const created = await h.engine.insert(
      'sys_user_position', { user_id: 'u_wo', position: 'qa_a_own' }, { context: ORG_A_ADMIN } as any,
    );
    expect(created).toMatchObject({ position: 'qa_a_own', organization_id: 'org_a' });
  });

  it('the catalog read takes no organization — the same verdict for a writer in an organization and one in none', async () => {
    // Pinned at the function: on the isolated posture the security middleware
    // refuses a write with no active organization (403) before this refusal
    // runs, so the full chain cannot carry a writer naming none.
    const h = await bootTwoOrgs();
    const names = ['qa_undeclared', 'qa_a_own', 'nope_position'];
    expect(await namesWithoutCatalogRow({ ql: h.engine }, names, ADMIN)).toEqual(['qa_undeclared', 'nope_position']);
    expect(await namesWithoutCatalogRow({ ql: h.engine }, names, ORG_A_ADMIN)).toEqual(['qa_undeclared', 'nope_position']);
  });

  it("an update by id of ANOTHER organization's row answers exactly like an id that exists nowhere", async () => {
    // The by-id pre-image read stays a bare system read; this is why that is
    // safe: the security middleware refuses both ids, identically, before the
    // catalog refusal runs, so neither the pre-image nor the catalog verdict
    // is reachable for a row outside the writer's organization.
    const h = await bootTwoOrgs();
    await h.engine.insert('sys_user_position',
      { id: 'upb_foreign', user_id: 'u_bx', position: 'qa_undeclared' },
      { context: { isSystem: true, tenantId: 'org_b' } } as any);
    for (const position of ['nope_position', 'qa_a_own']) {
      const foreignErr = await refusalOf(() => h.engine.update(
        'sys_user_position', { id: 'upb_foreign', position }, { context: ORG_A_ADMIN } as any,
      ));
      const nowhereErr = await refusalOf(() => h.engine.update(
        'sys_user_position', { id: 'up_nowhere', position }, { context: ORG_A_ADMIN } as any,
      ));
      const foreign = envelopeOf(foreignErr);
      const nowhere = envelopeOf(nowhereErr);
      // [#21771] Ruling A: a row the writer cannot read answers what a
      // nonexistent id answers — the read door's not-found, for both ids.
      expect([foreign.code, foreign.status], position).toEqual(['RECORD_NOT_FOUND', 404]);
      expect([nowhere.code, nowhere.status], position).toEqual(['RECORD_NOT_FOUND', 404]);
      // The one difference the not-found sentence carries is the id the
      // writer itself supplied.
      expect(resolveThrownHttpError(foreignErr).message.replace('upb_foreign', 'ID'), position)
        .toBe(resolveThrownHttpError(nowhereErr).message.replace('up_nowhere', 'ID'));
    }
    const [row] = await h.engine.find('sys_user_position', { where: { id: 'upb_foreign' }, context: SYS });
    expect(row?.position).toBe('qa_undeclared');
  });

  it('the org boundary holds for a VALID foreign organization — 403 at the wall, whatever the name', async () => {
    // The leg the card carried as NOT MEASURED on a single-org posture: an
    // organization_a writer stamping organization_b on the row. The tenant wall
    // refuses it before the catalog is consulted, identically for a name the
    // catalog carries and a name nobody carries — so the catalog verdict leaks
    // nothing across the wall.
    const h = await bootTwoOrgs();
    for (const position of ['qa_auditor', 'nope_position']) {
      const env = envelopeOf(await refusalOf(() => h.engine.insert(
        'sys_user_position', { user_id: 'u_wf', position, organization_id: 'org_b' }, { context: ORG_A_ADMIN } as any,
      )));
      expect([env.code, env.status], position).toEqual(['PERMISSION_DENIED', 403]);
    }
    expect(await assignmentsOf(h, 'u_wf')).toHaveLength(0);
  });

  it('a record id is refused from inside an organization with the remedy, never an id-to-name hint', async () => {
    const h = await bootTwoOrgs();
    const reads = vi.spyOn(h.engine, 'find');
    for (const position of ['pos_b_only', 'pos_a_own']) {
      const env = envelopeOf(await refusalOf(() => h.engine.insert(
        'sys_user_position', { user_id: 'u_wc', position }, { context: ORG_A_ADMIN } as any,
      )));
      expect([env.code, env.status], position).toEqual(['VALIDATION_FAILED', 400]);
      expect(env.fields[0], position).toMatchObject({ field: 'position', code: 'reference_not_found', value: position });
      expect(env.fields[0].message, position).toBe(positionNotInCatalogMessage(position));
    }
    // [ADR-0131 D3] The catalog holds definitions by name only, so no record id
    // is looked up to offer one — least of all in the retired catalog table.
    expect(reads.mock.calls.map(([object]) => object)).not.toContain('sys_position');
  });
});

