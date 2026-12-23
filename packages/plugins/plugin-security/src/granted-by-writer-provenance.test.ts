// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `granted_by` on the two grant tables (`sys_user_permission_set`,
 * `sys_user_position`) is PROVENANCE — the user who wrote the grant — and is
 * pinned here as what is STORED, over a real `ObjectQL` engine and a real SQL
 * driver with the real `SecurityPlugin` middleware (and so the real
 * `DelegatedAdminGate`) in front of it.
 *
 * ## The contract, per writer case
 *
 *  - A NON-SYSTEM insert stores its writer, whatever the payload carried: a
 *    tenant-level admin and a scoped delegate alike, with a `granted_by` naming
 *    another existing user or with none. Before this, a supplied value was
 *    stored as sent on both paths, and a tenant-level admin's grant with none
 *    stored `null`.
 *  - A SYSTEM writer keeps the value it wrote: a plain system insert (the path
 *    the platform-admin promotion takes), invitation placement (the issuer),
 *    and the organization-admin reconcile (the attributed human).
 *  - A NON-SYSTEM update cannot rewrite it: the column is `readonly`, so the
 *    engine's update strip drops the caller's value and the row keeps its
 *    writer. Before this, the update landed.
 *  - The integrity audit files a granter that resolves to nothing under
 *    `provenance`, where it raises no warning. A business lookup that resolves
 *    to nothing on the same row is the positive control: it still lands in
 *    `dangling` and still warns.
 *
 * ## Why the stamp lives in the gate and survives
 *
 * The gate is engine middleware and assigns `granted_by` in place on the
 * payload rows. The engine's create-side static `readonly` strip does not
 * judge `sys_` objects, so on insert the stamp is what lands; the update strip
 * does judge them, which is what closes the update door. Both are measured
 * below rather than assumed.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { PermissionSetSchema } from '@objectstack/spec/security';

import { SecurityPlugin } from './security-plugin.js';
import { INVITATION_PLACEMENT_SERVICE, type InvitationPlacementService } from './invitation-placement.js';
import { SysUserPermissionSet, SysUserPosition } from './objects/index.js';
import { SysPermissionSet, SysPosition, SysPositionPermissionSet } from './__tests__/legacy-catalog-objects.testkit.js';
import { GRANT_TERMS } from './__tests__/grant-terms.testkit.js';

const SYS = { context: { isSystem: true } } as never;

const pk = { name: 'id', type: 'text' as const, primaryKey: true };
const text = (name: string) => ({ name, type: 'text' as const });
/** A minimal stand-in for an object this package does not ship. */
const inline = (name: string, fields: string[]) => ({
  name,
  label: name,
  fields: { id: pk, ...Object.fromEntries(fields.map((f) => [f, text(f)])) },
});

/** The baseline every caller holds: nothing. */
const MEMBER = PermissionSetSchema.parse({ name: 'qa_member', objects: {} });

/** ADR-0066 tenant-level admin: the superuser wildcard. */
const TENANT_ADMIN = PermissionSetSchema.parse({
  name: 'qa_tenant_admin',
  objects: {
    '*': {
      allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true,
      viewAllRecords: true, modifyAllRecords: true,
    },
  },
});

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, viewAllRecords: true };
const READ = { allowRead: true, viewAllRecords: true };
/** ADR-0090 D12 delegate: may assign `qa_plain` inside the `east` subtree. */
const DELEGATE = PermissionSetSchema.parse({
  name: 'qa_delegate',
  objects: {
    sys_user_permission_set: CRUD,
    sys_user_position: CRUD,
    sys_permission_set: READ,
    sys_position: READ,
    sys_user: READ,
    sys_business_unit: READ,
  },
  adminScope: {
    businessUnit: 'east',
    includeSubtree: true,
    manageAssignments: true,
    assignablePermissionSets: ['qa_plain'],
  },
});

const ADMIN = 'usr_admin';
const DELEGATE_USER = 'usr_delegate';
const TARGET = 'usr_target';
/** An existing user a caller names as the granter — not the writer. */
const OTHER = 'usr_other';
const ISSUER = 'usr_issuer';
/** A granter id with no `sys_user` row: a deleted user, as the audit sees one. */
const GONE = 'usr_gone';

const engines: ObjectQL[] = [];
afterEach(async () => {
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

interface Rig {
  engine: ObjectQL;
  warn: ReturnType<typeof vi.fn>;
  placement: InvitationPlacementService | undefined;
}

async function boot(opts: { security: boolean } = { security: true }): Promise<Rig> {
  const warn = vi.fn();
  const engine = new ObjectQL({ logger: { info: vi.fn(), warn, error: vi.fn(), debug: vi.fn() } } as never);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never,
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.granted-by-writer-provenance',
    name: 'granted_by writer provenance',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [
      // [C8 stage 8b] better-auth owns these two tables, as the platform declares
      // them: no injected organization column.
      { ...inline('sys_user', ['name', 'primary_business_unit_id']), managedBy: 'better-auth' },
      { ...inline('sys_organization', ['name']), managedBy: 'better-auth' },
      inline('sys_business_unit', ['name', 'parent_business_unit_id', 'organization_id']),
      {
        ...inline('sys_business_unit_member', ['user_id', 'business_unit_id', 'organization_id']),
        fields: {
          ...inline('sys_business_unit_member', ['user_id', 'business_unit_id', 'organization_id']).fields,
          is_primary: { name: 'is_primary', type: 'boolean' as const },
        },
      },
      inline('sys_member', ['user_id', 'organization_id', 'role', 'created_at']),
      SysPermissionSet,
      SysPosition,
      SysPositionPermissionSet,
      SysUserPermissionSet,
      SysUserPosition,
    ],
  } as never);
  await engine.syncSchemas();
  engines.push(engine);

  // Fixture rows go in past the middleware: setup is not the subject.
  // [ADR-0131 D3 / C8 stage 8b] The Default Organization a `single` boot holds
  // before anything writes: every organization-less platform insert below
  // derives it, as in production, rather than being refused for want of one.
  await engine.insert('sys_organization', { id: 'org_default', name: 'Default Organization' }, SYS);
  await engine.insert('sys_user', [ADMIN, DELEGATE_USER, TARGET, OTHER, ISSUER].map((id) => ({ id, name: id })), SYS);
  await engine.insert('sys_business_unit', [
    { id: 'bu_hq', name: 'hq', parent_business_unit_id: null },
    { id: 'bu_east', name: 'east', parent_business_unit_id: 'bu_hq' },
  ], SYS);
  await engine.insert('sys_business_unit_member', [{ id: 'bum_target', user_id: TARGET, business_unit_id: 'bu_east' }], SYS);
  // The target is a member of the organization the delegate's session names, so
  // a grant written in it names a holder the organization holds.
  await engine.insert('sys_member', [
    { id: 'mem_target_default', user_id: TARGET, organization_id: 'org_default', role: 'member', created_at: new Date().toISOString() },
  ], SYS);
  await engine.insert('sys_permission_set', [
    { id: 'ps_plain', name: 'qa_plain', label: 'Plain', active: true },
    { id: 'ps_oa', name: 'organization_admin', label: 'Organization admin', active: true },
    { id: 'ps_oa_nb', name: 'organization_admin_no_bypass', label: 'Organization admin (no bypass)', active: true },
  ], SYS);
  await engine.insert('sys_position', [{ id: 'pos_rep', name: 'qa_rep', label: 'Rep', active: true }], SYS);
  await engine.insert('sys_position_permission_set', [{ id: 'pps_rep', position_id: 'pos_rep', permission_set_id: 'ps_plain' }], SYS);
  // [ADR-0131 D3/D4] The security catalog the gate and the assignment refusal
  // read: the position's definition names the set; the rows above are the
  // grant id lookup's, nothing more.
  const QA_PKG = 'com.objectstack.qa.granted-by';
  engine.registry.registerItem('permission', { name: 'qa_plain', label: 'Plain' } as any, 'name' as any, QA_PKG);
  for (const name of ['organization_admin', 'organization_admin_no_bypass']) {
    engine.registry.registerItem('permission', { name, label: name } as any, 'name' as any, QA_PKG);
  }
  engine.registry.registerItem('position', { name: 'qa_rep', label: 'Rep', permissionSets: ['qa_plain'] } as any, 'name' as any, QA_PKG);

  let placement: InvitationPlacementService | undefined;
  if (opts.security) {
    const services: Record<string, unknown> = {
      manifest: { register: vi.fn() },
      objectql: engine,
      metadata: {
        // The catalog reads a set by name (ADR-0150 D3): served from the same list.
        get: async (type: string, name: string) =>
          (type === 'permission' ? ([MEMBER, TENANT_ADMIN, DELEGATE]).find((s: any) => s?.name === name) : engine.getSchema(name)) ?? null,
        list: async () => [MEMBER, TENANT_ADMIN, DELEGATE],
      },
    };
    const ctx = {
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      registerService: vi.fn((name: string, svc: unknown) => {
        if (name === INVITATION_PLACEMENT_SERVICE) placement = svc as InvitationPlacementService;
      }),
      hook: () => undefined,
      getService: (name: string) => {
        if (!(name in services)) throw new Error(`service not registered: ${name}`);
        return services[name];
      },
    };
    const plugin = new SecurityPlugin({ fallbackPermissionSet: 'qa_member' });
    await plugin.init(ctx as never);
    await plugin.start(ctx as never);
  }
  return { engine, warn, placement };
}

const CALLERS = {
  'a tenant-level admin': { userId: ADMIN, positions: [], permissions: ['qa_tenant_admin'] },
  // A delegated scope covers units of the active organization only (ADR-0123
  // D2): the delegate's session carries the Default Organization the fixture
  // rows were stamped with, as every `single` session does (ADR-0131 C1).
  'a scoped delegate': { userId: DELEGATE_USER, positions: [], permissions: ['qa_delegate'], tenantId: 'org_default' },
} as const;

/** Each grant table, and a row on it every caller above may write. */
const TABLES = {
  sys_user_permission_set: (extra: Record<string, unknown> = {}) => ({
    user_id: TARGET, permission_set: 'qa_plain', ...GRANT_TERMS, ...extra,
  }),
  sys_user_position: (extra: Record<string, unknown> = {}) => ({
    user_id: TARGET, position: 'qa_rep', business_unit_id: 'bu_east', ...extra,
  }),
} as const;

async function storedGrantedBy(engine: ObjectQL, object: string, id: unknown): Promise<unknown> {
  const row = (await engine.findOne(object, { where: { id }, context: { isSystem: true } } as never)) as any;
  expect(row, `${object}#${String(id)} was not stored`).toBeTruthy();
  return row.granted_by ?? null;
}

describe('granted_by — a non-system insert stores its writer', () => {
  for (const [object, row] of Object.entries(TABLES)) {
    for (const [who, caller] of Object.entries(CALLERS)) {
      it(`${object}: ${who} naming ANOTHER user as granter stores the writer`, async () => {
        const { engine } = await boot();
        const created: any = await engine.insert(object, row({ granted_by: OTHER }), { context: { ...caller } } as never);
        expect(await storedGrantedBy(engine, object, created.id)).toBe(caller.userId);
      });

      it(`${object}: ${who} naming no granter stores the writer`, async () => {
        const { engine } = await boot();
        const created: any = await engine.insert(object, row(), { context: { ...caller } } as never);
        expect(await storedGrantedBy(engine, object, created.id)).toBe(caller.userId);
      });
    }
  }
});

describe('granted_by — a system writer keeps the value it wrote', () => {
  for (const [object, row] of Object.entries(TABLES)) {
    it(`${object}: a system-context insert stores its own value (the platform-admin promotion's path)`, async () => {
      const { engine } = await boot();
      const created: any = await engine.insert(object, row({ granted_by: OTHER }), SYS);
      expect(await storedGrantedBy(engine, object, created.id)).toBe(OTHER);
    });
  }

  it('invitation placement stores the issuer on the assignment it applies', async () => {
    const { engine, placement } = await boot();
    expect(placement, 'the SecurityPlugin registers the invitation placement service').toBeTruthy();
    const res = await placement!.apply({
      intent: { businessUnitId: 'bu_east', positions: ['qa_rep'] },
      userId: TARGET,
      grantedBy: ISSUER,
    });
    expect(res).toEqual({ created: 1, skipped: 0 });
    const rows = (await engine.find('sys_user_position', { where: { user_id: TARGET }, context: { isSystem: true } } as never)) as any[];
    expect(rows.map((r) => r.granted_by)).toEqual([ISSUER]);
  });

  it('the organization-admin reconcile stores the human its membership write was attributed to', async () => {
    const { engine } = await boot();
    // better-auth's membership write: system context, attributed to the admin who clicked.
    await engine.insert(
      'sys_member',
      { id: 'mem_owner', user_id: TARGET, organization_id: 'org_1', role: 'owner', created_at: new Date().toISOString() },
      { context: { isSystem: true, attributedUserId: ISSUER } } as never,
    );
    const rows = (await engine.find('sys_user_permission_set', { where: { user_id: TARGET }, context: { isSystem: true } } as never)) as any[];
    expect(rows.map((r) => r.granted_by)).toEqual([ISSUER]);
  });
});

describe('granted_by — a non-system update cannot rewrite it', () => {
  for (const [object, row] of Object.entries(TABLES)) {
    for (const [who, caller] of Object.entries(CALLERS)) {
      it(`${object}: ${who} renaming the granter leaves the stored writer`, async () => {
        const { engine } = await boot();
        const created: any = await engine.insert(object, row({ granted_by: ISSUER }), SYS);
        await engine.update(object, { granted_by: OTHER }, { where: { id: created.id }, context: { ...caller } } as never);
        expect(await storedGrantedBy(engine, object, created.id)).toBe(ISSUER);
      });
    }
  }
});

describe('granted_by — the integrity audit files a granter that resolves to nothing under provenance', () => {
  const integrityWarnings = (warn: ReturnType<typeof vi.fn>) =>
    warn.mock.calls.filter(([msg]) => typeof msg === 'string' && msg.startsWith('[integrity]'));

  for (const [object, row] of Object.entries(TABLES)) {
    it(`${object}: a deleted granter lands in provenance, and no warning fires`, async () => {
      const { engine, warn } = await boot({ security: false });
      // A system write is exempt from the write-time reference check — the
      // shape a granter deleted after the grant leaves behind.
      const created: any = await engine.insert(object, row({ granted_by: GONE }), SYS);

      const report = await engine.inspectDanglingReferences({ objects: [object] });

      expect(report.dangling).toEqual([]);
      expect(report.provenance).toEqual([
        { objectName: object, recordId: String(created.id), field: 'granted_by', target: 'sys_user', value: GONE },
      ]);
      expect(integrityWarnings(warn)).toEqual([]);
    });

    it(`${object} (control): a business lookup that resolves to nothing still lands in dangling, and warns`, async () => {
      const { engine, warn } = await boot({ security: false });
      const created: any = await engine.insert(object, row({ user_id: GONE, granted_by: ADMIN }), SYS);

      const report = await engine.inspectDanglingReferences({ objects: [object] });

      expect(report.dangling).toEqual([
        { objectName: object, recordId: String(created.id), field: 'user_id', target: 'sys_user', value: GONE },
      ]);
      expect(report.provenance).toEqual([]);
      expect(integrityWarnings(warn)).toHaveLength(1);
    });
  }
});

/**
 * [ADR-0150 D8 R1] `permission_set_package` names which holder's set a grant
 * confers, so it is held to the same standard as `granted_by`, over the same
 * real engine and real `SecurityPlugin` (its write seam included):
 *
 *  - a NON-SYSTEM update that writes the column alone — a tenant-level admin's
 *    and a scoped delegate's, both of whom may edit the grant table — never
 *    moves it: the update strip drops the value (the default), or the write is
 *    refused whole under `strictReadonlyWrites`;
 *  - a NON-SYSTEM insert that carries the column has it replaced by the write
 *    seam's answer (the seam's own pin: "R1: a writer's own package value is
 *    replaced by the rule's answer — a system writer's too", in
 *    `stored-permission-set-package-backfill.test.ts`; measured here again at
 *    this door);
 *  - only a SYSTEM writer — the boot backfill, the operator's reviewed
 *    `os migrate stored-references bind` — writes it alone.
 */
describe('[ADR-0150 D8 R1] permission_set_package — only a system writer writes it alone', () => {
  const QA_PKG = 'com.objectstack.qa.granted-by';
  const FORGED = 'com.example.forged';
  const BOUND = 'com.example.reviewed';
  const GRANT = 'sys_user_permission_set';

  /** {@link boot}, with the bare-name holders sealed, as `kernel:bootstrapped` leaves them. */
  async function sealed(): Promise<Rig> {
    const rig = await boot();
    (rig.engine.registry as unknown as { sealBareNameHolders(): unknown }).sealBareNameHolders();
    return rig;
  }
  async function storedPackage(engine: ObjectQL, id: unknown): Promise<unknown> {
    const row = (await engine.findOne(GRANT, { where: { id }, context: { isSystem: true } } as never)) as any;
    expect(row, `${GRANT}#${String(id)} was not stored`).toBeTruthy();
    return row.permission_set_package ?? null;
  }

  it('control: a system insert is stamped with the one package holder of its set', async () => {
    const { engine } = await sealed();
    const created: any = await engine.insert(GRANT, TABLES[GRANT](), SYS);
    expect(await storedPackage(engine, created.id)).toBe(QA_PKG);
  });

  for (const [who, caller] of Object.entries(CALLERS)) {
    it(`${who} updating the column alone leaves it as stored (the update strip)`, async () => {
      const { engine } = await sealed();
      const created: any = await engine.insert(GRANT, TABLES[GRANT](), SYS);
      await engine.update(GRANT, { permission_set_package: FORGED }, { where: { id: created.id }, context: { ...caller } } as never);
      expect(await storedPackage(engine, created.id)).toBe(QA_PKG);
    });

    it(`${who} updating the column alone under strictReadonlyWrites is refused whole, and the column is unchanged`, async () => {
      const { engine } = await sealed();
      const created: any = await engine.insert(GRANT, TABLES[GRANT](), SYS);
      const err: any = await engine
        .update(GRANT, { permission_set_package: FORGED }, { where: { id: created.id }, context: { ...caller }, strictReadonlyWrites: true } as never)
        .catch((e: unknown) => e);
      expect(err?.code, String(err?.message ?? err)).toBe('ERR_READONLY_FIELD_REJECTED');
      expect(String(err.message)).toContain('permission_set_package');
      expect(await storedPackage(engine, created.id)).toBe(QA_PKG);
    });

    // [#32164, F3] BASE (main e40f2df2): the forged package was replaced by the
    // seam's answer and the grant stored as QA_PKG's. A package that does not
    // hold the set is now refused, never re-stamped (epic red line 1).
    it(`${who} inserting a grant that carries a package not holding its set is refused 409, and nothing is stored`, async () => {
      const { engine } = await sealed();
      const err: any = await engine
        .insert(GRANT, TABLES[GRANT]({ permission_set_package: FORGED }), { context: { ...caller } } as never)
        .catch((e: unknown) => e);
      expect(err?.code, String(err?.message ?? err)).toBe('RESOURCE_CONFLICT');
      expect(err?.refusal).toMatchObject({ reason: 'not-held-by-qualifier', callerPackageId: FORGED, candidates: [{ kind: 'package', packageId: QA_PKG }] });
      expect(await engine.find(GRANT, { where: {}, context: { isSystem: true } } as never)).toEqual([]);
    });

    it(`${who} inserting a grant that names the holder stores it`, async () => {
      const { engine } = await sealed();
      const created: any = await engine.insert(GRANT, TABLES[GRANT]({ permission_set_package: QA_PKG }), { context: { ...caller } } as never);
      expect(await storedPackage(engine, created.id)).toBe(QA_PKG);
    });
  }

  // [#32164, F3] BASE (main e40f2df2): a system update writing a package that
  // does not hold the set landed as written. The backfill and the reviewed
  // bind only ever write a holder (the bind re-asks the rule and requires the
  // package among its candidates), so their write still lands; a non-holder is
  // refused, the column unchanged.
  it('a system update writing the column alone — the backfill\'s and the reviewed bind\'s write — lands when it names a holder; a non-holder is refused', async () => {
    const { engine } = await sealed();
    const created: any = await engine.insert(GRANT, TABLES[GRANT](), SYS);
    // A grant written before the seal, package-less, as the backfill finds it.
    await (engine as any).getDriver(GRANT).knex(GRANT).where({ id: created.id }).update({ permission_set_package: null });
    await engine.update(GRANT, { permission_set_package: QA_PKG }, { where: { id: created.id }, context: { isSystem: true } } as never);
    expect(await storedPackage(engine, created.id)).toBe(QA_PKG);

    const err: any = await engine
      .update(GRANT, { permission_set_package: BOUND }, { where: { id: created.id }, context: { isSystem: true } } as never)
      .catch((e: unknown) => e);
    expect(err?.code, String(err?.message ?? err)).toBe('RESOURCE_CONFLICT');
    expect(err?.refusal).toMatchObject({ reason: 'not-held-by-qualifier', callerPackageId: BOUND });
    expect(await storedPackage(engine, created.id)).toBe(QA_PKG);
  });
});
