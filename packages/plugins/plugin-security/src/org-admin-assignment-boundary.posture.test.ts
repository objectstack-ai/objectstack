// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 20 — spawns the real producer once per single-cause fixture: a fresh real ObjectQL engine and SecurityPlugin per case across three postures, 128 cases that each write and read back the same holder's assignments, so no boot is shared across cases, save the three delegated cases split one `it` per table, whose tables run in order on one boot and write ids of their own, and the thirty-six three-officer cases (one per posture, caller and auditor variant, split from twelve so no case carries three variants' writes under vitest's 5 s per-test default), which share one boot per posture and remove every row each wrote; 17.5 s in a local run on a shared 4-core box (18.2 s before the split); slowest CI reading 10.9 s (scheduled full-battery run 41199450735, Test Core shard log) x 1.25, rounded up; the three-officer cases add 39% on one shared box (tests phase 29.0 s against 20.8 s without them), so 10.9 s projects to 15.2 s, 19.0 s with headroom

/**
 * [ADR-0090 D12, amended 2026-10-17] The organization administrator's
 * assignment boundary, measured on a REAL `ObjectQL` engine over a real SQL
 * driver with the REAL `SecurityPlugin` registered on it — the delegated-
 * administration gate, the shipped overrides, the CRUD check and the
 * grant-holder membership hooks all in their production order.
 *
 * Three postures (`single`, `group`, `isolated`) × four callers (a platform
 * administrator, `organization_admin`, `organization_admin_no_bypass`, a
 * member) × insert and delete × both assignment tables × an in-boundary and an
 * out-of-boundary set. Every refusal is identified by its ADR-0112 envelope —
 * `status` and `code` through `resolveThrownHttpError`, the resolver both HTTP
 * doors answer with — and an out-of-boundary refusal also names its set and
 * the failed condition. Every admission reads the stored row back.
 *
 * At the foot: under the walled postures, an organization administrator's
 * delete of a row it cannot read, and of an id naming no row, answers the
 * read door's not-found for that id (ruling of record 5985885287) — whole, and
 * equal to what step 2.7 answers the tenant-level administrator for the same
 * id; its update, a verb the right never holds, is refused before any row is
 * looked up, one refusal whatever the id names; a row it reads keeps the
 * boundary guidance. The same rule
 * for the delegated branch follows: a delegate holding an `adminScope` and an
 * organization administrator who holds one too are answered the not-found,
 * and a delegate whose read of the two tables is refused outright is answered
 * that read refusal; rows it reads keep their verdict and their guidance, in
 * every posture. Then a refusal names a stored value only when the caller
 * reads it or wrote it, in every posture — a column a field rule hides and a
 * column a masking rule partially masks alike. Last, the three-officer split:
 * an auditor's set that carries a platform-scoped capability is outside the
 * organization boundary, so only an allowlisting delegated scope (or the
 * platform administrator) changes who holds it.
 */

import { describe, it, expect, afterEach, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { recordNotFoundError } from '@objectstack/core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL } from '@objectstack/objectql';
import { defineCapability } from '@objectstack/spec/security';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveThrownHttpError } from '@objectstack/types';
import { SysUser, SysMember, SysBusinessUnit, SysBusinessUnitMember } from '@objectstack/platform-objects/identity';

import { SecurityPlugin } from './security-plugin.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { defaultPermissionSets } from './objects/index.js';
import { maskFieldValue } from './field-masker.js';
import { provisionRigUsers } from './__tests__/rig-users.testkit.js';
import { GRANT_TERMS } from './__tests__/grant-terms.testkit.js';

const SYS = { isSystem: true } as const;
const ORG_A = 'org_a';
const ORG_B = 'org_b';

/** An in-boundary set (no superuser bit, no adminScope, an org capability only). */
const QA_IN_SET = {
  name: 'qa_in_set',
  label: 'QA in-boundary',
  objects: { sys_user: { allowRead: true } },
  systemPermissions: ['manage_org_users'],
};
const POSITIONS = [
  { name: 'qa_in_pos', label: 'In', permissionSets: ['qa_in_set'] },
  // A mixed bundle: one set outside puts the whole position outside.
  { name: 'qa_out_pos', label: 'Out', permissionSets: ['qa_in_set', 'admin_full_access'] },
];
/**
 * The delegated branch's sets (the describe at the foot): one `adminScope` over
 * organization A's `a_ops` unit and its subtree, handing out `qa_in_set` only,
 * held with both tables' CRUD; with CRUD but no read; and with a field rule
 * that hides one column a refusal could name from the holder's reads.
 */
const A_OPS_SCOPE = { businessUnit: 'a_ops', includeSubtree: true, manageAssignments: true, assignablePermissionSets: ['qa_in_set'] };
const READ_WRITE = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const WRITE_ONLY = { allowCreate: true, allowEdit: true, allowDelete: true };
const HIDDEN = { readable: false, editable: false };
/** A delegate holding the `a_ops` scope and both tables' CRUD, with a field rule hiding `fields` from its reads. */
const delegateHiding = (name: string, fields: Record<string, typeof HIDDEN>) => ({
  name,
  label: `QA delegate, ${name}`,
  objects: { sys_user_position: READ_WRITE, sys_user_permission_set: READ_WRITE },
  fields,
  adminScope: A_OPS_SCOPE,
});
const DELEGATE_SETS = [
  { name: 'qa_delegate', label: 'QA delegate', objects: { sys_user_position: READ_WRITE, sys_user_permission_set: READ_WRITE }, adminScope: A_OPS_SCOPE },
  { name: 'qa_delegate_write_only', label: 'QA delegate, no read', objects: { sys_user_position: WRITE_ONLY, sys_user_permission_set: WRITE_ONLY }, adminScope: A_OPS_SCOPE },
  delegateHiding('qa_delegate_position_hidden', { 'sys_user_position.position': HIDDEN }),
  delegateHiding('qa_delegate_unit_hidden', { 'sys_user_position.business_unit_id': HIDDEN }),
  delegateHiding('qa_delegate_holder_hidden', { 'sys_user_permission_set.user_id': HIDDEN }),
  delegateHiding('qa_delegate_set_hidden', { 'sys_user_permission_set.permission_set': HIDDEN }),
];
/**
 * Field rules alone, held beside `organization_admin` by an organization
 * administrator: the two columns its removals are judged on, hidden from its reads.
 */
const ORG_ADMIN_FIELDS_HIDDEN = {
  name: 'qa_org_admin_fields_hidden',
  label: 'QA organization administrator, columns hidden',
  objects: {},
  fields: { 'sys_user_position.position': HIDDEN, 'sys_user_permission_set.permission_set': HIDDEN },
};
/** The third column a removal is judged on — the row's organization — hidden the same way, on both tables. */
const ORG_ADMIN_ORGANIZATION_HIDDEN = {
  name: 'qa_org_admin_organization_hidden',
  label: 'QA organization administrator, organization hidden',
  objects: {},
  fields: { 'sys_user_position.organization_id': HIDDEN, 'sys_user_permission_set.organization_id': HIDDEN },
};
/**
 * The three-officer split (the describe at the foot): an auditor's set in three
 * variants, each read-only and each carrying the org-scoped `view_all_audit_log`.
 * `org_only` carries nothing else, so it is inside the organization boundary —
 * the control. `setup` adds the built-in platform-scoped `setup.access`;
 * `declared` adds a capability the app declares, whose scope `defineCapability`
 * defaults to `platform`.
 */
const QA_AUDIT_OFFICER = defineCapability({ name: 'qa_audit_officer', label: 'QA audit officer' });
const CAPABILITIES = [QA_AUDIT_OFFICER];
const auditorSet = (variant: string, systemPermissions: string[]) => ({
  name: `qa_auditor_${variant}`,
  label: `QA auditor, ${variant}`,
  objects: { sys_user: { allowRead: true } },
  systemPermissions: ['view_all_audit_log', ...systemPermissions],
});
const AUDITOR_SETS = {
  org_only: auditorSet('org_only', []),
  setup: auditorSet('setup', ['setup.access']),
  declared: auditorSet('declared', [QA_AUDIT_OFFICER.name]),
} as const;
type AuditorVariant = keyof typeof AUDITOR_SETS;
const AUDITOR_VARIANTS = Object.keys(AUDITOR_SETS) as AuditorVariant[];
/** The position that distributes each variant, alone. */
const auditorPosition = (variant: AuditorVariant) => `${AUDITOR_SETS[variant].name}_pos`;
/** A delegated scope over `a_ops` that allowlists every auditor variant — the auditor's own administrator. */
const AUDITOR_DELEGATE = {
  name: 'qa_auditor_delegate',
  label: 'QA auditor delegate',
  objects: { sys_user_position: READ_WRITE, sys_user_permission_set: READ_WRITE },
  adminScope: { ...A_OPS_SCOPE, assignablePermissionSets: Object.values(AUDITOR_SETS).map((s) => s.name) },
};
const CATALOG_POSITIONS = [
  ...POSITIONS,
  ...AUDITOR_VARIANTS.map((v) => ({ name: auditorPosition(v), label: `Auditor, ${v}`, permissionSets: [AUDITOR_SETS[v].name] })),
];

const PERMISSIONS = [
  ...defaultPermissionSets, QA_IN_SET, ...DELEGATE_SETS, ORG_ADMIN_FIELDS_HIDDEN, ORG_ADMIN_ORGANIZATION_HIDDEN,
  ...Object.values(AUDITOR_SETS), AUDITOR_DELEGATE,
];

type Posture = 'single' | 'group' | 'isolated';
const POSTURES: Posture[] = ['single', 'group', 'isolated'];

/** [#29029] Every user this suite's writes name or act as: each gets a `sys_user` row. */
const RIG_USERS = [
  'u_auditor_delegate', 'u_delegate', 'u_holder_hidden_delegate', 'u_in_0', 'u_in_1', 'u_in_2', 'u_in_3', 'u_in_4',
  'u_in_5', 'u_member', 'u_org_admin', 'u_org_admin_auditor_delegate', 'u_org_admin_columns_hidden', 'u_org_admin_delegate',
  'u_org_admin_hiding', 'u_org_admin_nb', 'u_org_admin_organization_hidden',
  'u_org_admin_reads_masked', 'u_other_org', 'u_platform', 'u_position_hidden_delegate',
  'u_seeded', 'u_set_hidden_delegate', 'u_target', 'u_unit_hidden_delegate',
  'u_write_only_delegate',
];

/**
 * [#29029] The users organization A seats — every rig user but the one of
 * organization B — as `org_user_ids`, which the runtime fills from
 * `sys_member`: an organization-A caller's `sys_user` read returns them, as
 * the shipped sets' `id in current_user.org_user_ids` rule answers in a
 * deployment.
 */
const ORG_A_USERS = RIG_USERS.filter((id) => id !== 'u_other_org');

const CALLERS = {
  platform: { userId: 'u_platform', positions: [], permissions: ['admin_full_access'], posture: 'PLATFORM_ADMIN', tenantId: ORG_A, accessible_org_ids: [ORG_A], org_user_ids: ORG_A_USERS },
  orgAdmin: { userId: 'u_org_admin', positions: [], permissions: ['organization_admin'], tenantId: ORG_A, accessible_org_ids: [ORG_A], org_user_ids: ORG_A_USERS },
  orgAdminNoBypass: { userId: 'u_org_admin_nb', positions: [], permissions: ['organization_admin_no_bypass'], tenantId: ORG_A, accessible_org_ids: [ORG_A], org_user_ids: ORG_A_USERS },
  member: { userId: 'u_member', positions: [], permissions: ['member_default'], tenantId: ORG_A, accessible_org_ids: [ORG_A], org_user_ids: ORG_A_USERS },
} as const;
type Caller = keyof typeof CALLERS;

const MEMBERSHIPS = [
  { id: 'm_platform', user_id: 'u_platform', organization_id: ORG_A, role: 'member' },
  { id: 'm_admin', user_id: 'u_org_admin', organization_id: ORG_A, role: 'admin' },
  { id: 'm_admin_nb', user_id: 'u_org_admin_nb', organization_id: ORG_A, role: 'admin' },
  { id: 'm_member', user_id: 'u_member', organization_id: ORG_A, role: 'member' },
  { id: 'm_target', user_id: 'u_target', organization_id: ORG_A, role: 'member' },
  { id: 'm_seeded', user_id: 'u_seeded', organization_id: ORG_A, role: 'member' },
  { id: 'm_other', user_id: 'u_other_org', organization_id: ORG_B, role: 'member' },
];

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

/**
 * `boot`'s one variation: partial masking rules declared on columns of the two
 * assignment tables (a rule, not a field rule's `readable: false`), which serve
 * every non-system reader the masked value in place of the stored one.
 */
type MaskingRule = { keepHead: number; keepTail: number };
type BootOptions = { maskingRules?: Partial<Record<Table, Record<string, MaskingRule>>> };

/** `object` with a partial masking rule declared on each column `rules` names. */
function withMaskingRules(object: any, rules: Record<string, MaskingRule> | undefined) {
  if (!rules) return object;
  const fields = { ...object.fields };
  for (const [column, maskingRule] of Object.entries(rules)) fields[column] = { ...fields[column], maskingRule };
  return { ...object, fields };
}

async function boot(posture: Posture, options: BootOptions = {}) {
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.org-admin-assignment-boundary',
    name: 'Organization administrator assignment boundary',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [
      withMaskingRules(SysUserPosition, options.maskingRules?.sys_user_position),
      withMaskingRules(SysUserPermissionSet, options.maskingRules?.sys_user_permission_set),
      SysMember, SysBusinessUnit, SysBusinessUnitMember,
    ],
  } as any);
  await engine.syncSchemas();
  // [#29029] `sys_user` is provisioned with a row for every user the writes
  // name: the engine's `user_id` reference check reads the holder through the
  // caller's read door and finds it, and the membership hook is what judges
  // the holder.
  if (!engine.registry.getObject(SysUser.name)) engine.registry.registerObject(SysUser as never, 'qa.org-admin-boundary');
  await provisionRigUsers(engine, RIG_USERS);
  engines.push(engine);

  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    // [ADR-0131 D3/D4] The catalog the rows are judged against: the shipped
    // sets plus one in-boundary set, and the two positions; then the
    // three-officer split's auditor sets, their positions and the one
    // capability the app declares.
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'position' ? CATALOG_POSITIONS.find((p) => p.name === name)
          : type === 'permission' ? PERMISSIONS.find((p) => p.name === name)
          : type === 'capability' ? CAPABILITIES.find((c) => c.name === name)
          : engine.getSchema(name)) ?? null,
      list: async (type: string) => (type === 'position' ? CATALOG_POSITIONS : type === 'permission' ? PERMISSIONS : type === 'capability' ? CAPABILITIES : []),
    },
    ...(posture === 'single' ? {} : { 'org-scoping': { name: 'com.objectstack.org-scoping' }, tenancy: { posture } }),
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
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx);
  await plugin.start(ctx);
  vi.spyOn((engine as any).logger, 'warn').mockImplementation(() => undefined);

  for (const m of MEMBERSHIPS) {
    await engine.insert('sys_member', m, { context: { isSystem: true, tenantId: m.organization_id } } as any);
  }
  return { engine, plugin };
}

type Harness = Awaited<ReturnType<typeof boot>>;

/** The four writes of one (table, in/out) cell. */
const TABLES = {
  sys_user_position: { in: { position: 'qa_in_pos' }, out: { position: 'qa_out_pos' } },
  sys_user_permission_set: {
    in: { permission_set: 'qa_in_set', ...GRANT_TERMS }, out: { permission_set: 'admin_full_access', ...GRANT_TERMS },
  },
} as const;
type Table = keyof typeof TABLES;

async function outcome(run: () => Promise<unknown>): Promise<{ status: number; code?: string; message?: string }> {
  try {
    await run();
    return { status: 200 };
  } catch (e) {
    const r = resolveThrownHttpError(e);
    return { status: r.status, code: r.code, message: (e as Error).message };
  }
}

async function seed(h: Harness, table: Table, id: string, side: 'in' | 'out') {
  await h.engine.insert(table, { id, user_id: 'u_seeded', ...TABLES[table][side], organization_id: ORG_A },
    { context: { isSystem: true, tenantId: ORG_A } } as any);
}

async function stored(h: Harness, table: Table, where: Record<string, unknown>): Promise<any[]> {
  const rows = await h.engine.find(table, { where, context: SYS });
  return Array.isArray(rows) ? rows : [];
}

/** What each caller is answered — admitted, or refused with the envelope. */
const EXPECTED: Record<Caller, { in: 'admit' | 'deny'; out: 'admit' | 'deny' }> = {
  platform: { in: 'admit', out: 'admit' },
  orgAdmin: { in: 'admit', out: 'deny' },
  orgAdminNoBypass: { in: 'admit', out: 'deny' },
  member: { in: 'deny', out: 'deny' },
};

describe('[ADR-0090 D12, amended 2026-10-17] the organization administrator assigns inside the boundary — three postures', () => {
  for (const posture of POSTURES) {
    describe(`posture '${posture}'`, () => {
      for (const caller of Object.keys(CALLERS) as Caller[]) {
        for (const table of Object.keys(TABLES) as Table[]) {
          for (const side of ['in', 'out'] as const) {
            const expected = EXPECTED[caller][side];
            it(`${caller} · ${table} · ${side}-boundary: insert and delete ${expected === 'admit' ? 'admitted' : 'refused 403'}`, async () => {
              const h = await boot(posture);
              const context = CALLERS[caller];

              // insert
              const ins = await outcome(() => h.engine.insert(table, { user_id: 'u_target', ...TABLES[table][side] }, { context } as any));
              const insRows = await stored(h, table, { user_id: 'u_target' });
              // delete (of a row seeded by the system in org_a)
              await seed(h, table, `seed_${side}`, side);
              const del = await outcome(() => h.engine.delete(table, { where: { id: `seed_${side}` }, context } as any));
              const delRows = await stored(h, table, { id: `seed_${side}` });

              if (expected === 'admit') {
                expect(ins, 'insert').toEqual({ status: 200 });
                expect(insRows, 'insert stored').toHaveLength(1);
                expect(insRows[0]?.organization_id, 'insert stored in the organization').toBe(ORG_A);
                expect(del, 'delete').toEqual({ status: 200 });
                expect(delRows, 'delete removed the row').toHaveLength(0);
              } else {
                expect([ins.status, ins.code], `insert: ${ins.message}`).toEqual([403, 'PERMISSION_DENIED']);
                expect(insRows, 'insert stored nothing').toHaveLength(0);
                expect([del.status, del.code], `delete: ${del.message}`).toEqual([403, 'PERMISSION_DENIED']);
                expect(delRows, 'delete left the row').toHaveLength(1);
                if (caller !== 'member') {
                  // The org admin's refusal names the set and the condition that failed.
                  for (const m of [ins.message, del.message]) {
                    expect(m).toMatch(/organization boundary/);
                    expect(m).toContain("'admin_full_access'");
                    expect(m).toMatch(/by name/);
                  }
                }
              }
            });
          }
        }
      }

      it('an organization administrator assigning a member of ANOTHER organization is refused (the membership hook, 400)', async () => {
        const h = await boot(posture);
        for (const context of [CALLERS.orgAdmin, CALLERS.orgAdminNoBypass]) {
          const r = await outcome(() => h.engine.insert('sys_user_permission_set',
            { user_id: 'u_other_org', permission_set: 'qa_in_set' }, { context } as any));
          expect([r.status, r.code], r.message).toEqual([400, 'VALIDATION_FAILED']);
        }
        expect(await stored(h, 'sys_user_permission_set', { user_id: 'u_other_org' })).toHaveLength(0);
      });

      it('an organization administrator cannot assign a built-in identity position (refused for every writer, 400)', async () => {
        const h = await boot(posture);
        for (const context of [CALLERS.orgAdmin, CALLERS.orgAdminNoBypass]) {
          for (const position of ['platform_admin', 'org_owner', 'org_admin']) {
            const r = await outcome(() => h.engine.insert('sys_user_position', { user_id: 'u_target', position }, { context } as any));
            expect([r.status, r.code], `${position}: ${r.message}`).toEqual([400, 'VALIDATION_FAILED']);
          }
        }
        expect(await stored(h, 'sys_user_position', { user_id: 'u_target' })).toHaveLength(0);
      });

      it('an organization administrator may not edit an assignment in place', async () => {
        const h = await boot(posture);
        await seed(h, 'sys_user_position', 'seed_edit', 'in');
        for (const context of [CALLERS.orgAdmin, CALLERS.orgAdminNoBypass]) {
          const r = await outcome(() => h.engine.update('sys_user_position', { id: 'seed_edit', reason: 'edited' }, { context } as any));
          expect([r.status, r.code], r.message).toEqual([403, 'PERMISSION_DENIED']);
        }
        const [row] = await stored(h, 'sys_user_position', { id: 'seed_edit' });
        expect(row?.reason ?? null).toBeNull();
      });

      it('the delegable-scope report offers the org admin its in-boundary positions only, and explain admits it for its member', async () => {
        const h = await boot(posture);
        const security = h.plugin as any;
        // [#26641] Explain answers only for a user a `sys_user` row carries;
        // the boot gives the explained member one (`RIG_USERS`).
        for (const context of [CALLERS.orgAdmin, CALLERS.orgAdminNoBypass]) {
          const sets = await security.resolvePermissionSetsForContext(context);
          const report = await security.delegatedAdminGate.describeDelegableScope(sets, context);
          expect(report.isTenantAdmin).toBe(false);
          expect(report.assignablePositions).toContain('qa_in_pos');
          // Never a position carrying a set outside the boundary — the mixed
          // bundle, nor the built-in administrator positions.
          for (const outside of ['qa_out_pos', 'platform_admin', 'org_owner', 'org_admin']) {
            expect(report.assignablePositions).not.toContain(outside);
          }
          await expect(security.explainAccessForCaller({ object: 'sys_user_position', operation: 'read', userId: 'u_target' }, context))
            .resolves.toBeDefined();
          const refused = await outcome(() => security.explainAccessForCaller(
            { object: 'sys_user_position', operation: 'read', userId: 'u_other_org' }, context));
          expect([refused.status, refused.code]).toEqual([403, 'PERMISSION_DENIED']);
        }
        const memberRefused = await outcome(() => security.explainAccessForCaller(
          { object: 'sys_user_position', operation: 'read', userId: 'u_target' }, CALLERS.member));
        expect([memberRefused.status, memberRefused.code]).toEqual([403, 'PERMISSION_DENIED']);
      });
    });
  }
});

/** An id that names no row in either table. */
const NOWHERE = 'zz_nowhere_0001';

/** Everything a refusal carries: the envelope both doors resolve, its sentence and its details. */
async function answerOf(run: () => Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await run();
    return { status: 200 };
  } catch (e) {
    const r = resolveThrownHttpError(e);
    return { status: r.status, code: r.code, message: (e as Error).message, details: (e as any).details };
  }
}

/** An in-boundary row of `organizationId`, written by the system. */
async function seedIn(h: Harness, table: Table, id: string, organizationId: string, userId: string) {
  await h.engine.insert(table, { id, user_id: userId, ...TABLES[table].in, organization_id: organizationId },
    { context: { isSystem: true, tenantId: organizationId } } as any);
}

const ORG_ADMINS = ['orgAdmin', 'orgAdminNoBypass'] as const;

/** `caller`'s own by-id read of `id`: the read door's answer to it. */
function readAs(h: Harness, table: Table, id: string, caller: Caller) {
  const { positions, permissions, accessible_org_ids, ...rest } = CALLERS[caller];
  const context = { ...rest, positions: [...positions], permissions: [...permissions], accessible_org_ids: [...accessible_org_ids] };
  return h.engine.findOne(table, { where: { id }, context });
}

const write =(h: Harness, table: Table, op: 'update' | 'delete', id: string, context: object) =>
  answerOf(() => op === 'update'
    ? h.engine.update(table, { reason: 'edited' }, { where: { id }, context } as any)
    : h.engine.delete(table, { where: { id }, context } as any));

/** The WHOLE of a refusal: the envelope both doors resolve, the error's name and sentence, and every own field it carries. */
async function wholeAnswerOf(run: () => Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await run();
    return { status: 200 };
  } catch (e) {
    const r = resolveThrownHttpError(e);
    return { status: r.status, code: r.code, name: (e as Error).name, message: (e as Error).message, fields: { ...(e as object) } };
  }
}

const wholeWrite = (h: Harness, table: Table, op: 'update' | 'delete', id: string, context: object) =>
  wholeAnswerOf(() => op === 'update'
    ? h.engine.update(table, { reason: 'edited' }, { where: { id }, context: structuredClone(context) } as any)
    : h.engine.delete(table, { where: { id }, context: structuredClone(context) } as any));

/**
 * The read door's not-found for row `id` of `table`, whole — built by its one
 * producer, the call step 2.7 makes for every other object.
 */
const readDoorNotFound = (table: Table, id: string) =>
  wholeAnswerOf(async () => { throw recordNotFoundError(table, id); });

describe("[ADR-0090 D12; ruling of record 5985885287] an organization administrator's assignment removal of a row it cannot read, or of an id naming none, answers the read door's not-found; its edit in place is refused before any row is looked up", () => {
  for (const posture of ['group', 'isolated'] as const) {
    describe(`posture '${posture}'`, () => {
      it("delete of a row the caller cannot read, and of an id naming no row, answers the read door's not-found for that id, whole, as step 2.7 answers the tenant-level administrator; update, a verb the right never holds, gets one refusal whatever the id names — and the row stays", async () => {
        const h = await boot(posture);
        for (const table of Object.keys(TABLES) as Table[]) {
          const id = `unreadable_${table}`;
          await seedIn(h, table, id, ORG_B, 'u_other_org');
          const before = await stored(h, table, { id });
          expect(before, `${table}: the row exists`).toHaveLength(1);
          for (const op of ['update', 'delete'] as const) {
            for (const target of [id, NOWHERE]) {
              const notFound = await readDoorNotFound(table, target);
              expect([notFound.status, notFound.code], `${table} ${target}`).toEqual([404, 'RECORD_NOT_FOUND']);
              // The answer step 2.7 gives for this id, measured: the tenant-level
              // administrator passes the gate, and is answered by the write door.
              expect(await wholeWrite(h, table, op, target, CALLERS.platform), `platform ${op} ${table} ${target}`).toEqual(notFound);
              for (const caller of ORG_ADMINS) {
                // The precondition, read off the read door: this caller reads no such row.
                expect(await readAs(h, table, target, caller), `${caller} reads ${table} ${target}`).toBeFalsy();
                const answer = await wholeWrite(h, table, op, target, CALLERS[caller]);
                if (op === 'delete') {
                  expect(answer, `${caller} ${op} ${table} ${target}`).toEqual(notFound);
                } else {
                  // An edit in place is never part of the right: refused before the
                  // row is looked up, so a row and no row answer alike.
                  expect([answer.status, answer.code], `${caller} ${op} ${table} ${target}: ${answer.message}`).toEqual([403, 'PERMISSION_DENIED']);
                  expect(answer, `${caller} ${op} ${table} ${target}: the same refusal as for no row`)
                    .toEqual(await wholeWrite(h, table, op, NOWHERE, CALLERS[caller]));
                }
              }
            }
          }
          expect(await stored(h, table, { id }), `${table}: refused means untouched`).toEqual(before);
        }
      });

      it('control: a row of its own organization, which it reads, keeps the boundary guidance and the refusal of an edit in place; the platform administrator is answered as before', async () => {
        const h = await boot(posture);
        for (const table of Object.keys(TABLES) as Table[]) {
          await seed(h, table, 'own_out', 'out');
          for (const caller of ORG_ADMINS) {
            const context = CALLERS[caller];
            expect(await readAs(h, table, 'own_out', caller), `${caller} reads ${table}`).toBeTruthy();
            const own = await write(h, table, 'delete', 'own_out', context);
            expect([own.status, own.code], `${caller} ${table}: ${own.message}`).toEqual([403, 'PERMISSION_DENIED']);
            expect(own.message).toMatch(/'admin_full_access'.*by name/);
            expect(own, `${caller} ${table}: a row it reads is not answered as no row`).not.toEqual(await write(h, table, 'delete', NOWHERE, context));
            // An edit of a row it reads is refused as an edit, never as no row.
            const edit = await write(h, table, 'update', 'own_out', context);
            expect([edit.status, edit.code], `${caller} ${table} edit: ${edit.message}`).toEqual([403, 'PERMISSION_DENIED']);
          }
          expect(await stored(h, table, { id: 'own_out' }), `${table}: refused means untouched`).toHaveLength(1);

          // A tenant-level administrator passes the gate: the engine answers
          // its by-id writes, and the row it addresses outside its active
          // organization answers that engine's not-found, as no row does.
          const id = `platform_${table}`;
          await seedIn(h, table, id, ORG_B, 'u_other_org');
          for (const op of ['update', 'delete'] as const) {
            const row = await write(h, table, op, id, CALLERS.platform);
            const none = await write(h, table, op, NOWHERE, CALLERS.platform);
            expect([none.status, none.code], `platform ${op} ${table}: ${none.message}`).toEqual([404, 'RECORD_NOT_FOUND']);
            expect({ ...row, message: String(row.message).split(id).join('ID') }, `platform ${op} ${table}`)
              .toEqual({ ...none, message: String(none.message).split(NOWHERE).join('ID') });
          }
          expect(await stored(h, table, { id }), `${table}: refused means untouched`).toHaveLength(1);
        }
      });
    });
  }

  it("control, 'single': a row of another organization that the caller reads keeps the guidance that names its organization; a removal of an id naming no row answers the read door's not-found, and an edit gets one refusal whatever the id names", async () => {
    const h = await boot('single');
    for (const table of Object.keys(TABLES) as Table[]) {
      const id = `readable_${table}`;
      await seedIn(h, table, id, ORG_B, 'u_other_org');
      for (const caller of ORG_ADMINS) {
        const context = CALLERS[caller];
        expect(await readAs(h, table, id, caller), `${caller} reads ${table}`).toBeTruthy();
        const row = await write(h, table, 'delete', id, context);
        expect([row.status, row.code], `${caller} ${table}: ${row.message}`).toEqual([403, 'PERMISSION_DENIED']);
        expect(row.message).toMatch(/belongs to organization 'org_b'/);
        expect(await wholeWrite(h, table, 'delete', NOWHERE, context), `${caller} delete ${table}, no row`)
          .toEqual(await readDoorNotFound(table, NOWHERE));
        const edit = await wholeWrite(h, table, 'update', id, context);
        expect([edit.status, edit.code], `${caller} update ${table}: ${edit.message}`).toEqual([403, 'PERMISSION_DENIED']);
        expect(await wholeWrite(h, table, 'update', NOWHERE, context), `${caller} update ${table}, no row`).toEqual(edit);
      }
      expect(await stored(h, table, { id }), `${table}: refused means untouched`).toHaveLength(1);
    }
  });
});

// ── The delegated branch ────────────────────────────────────────────────────

const delegateContext = (userId: string, permissions: string[]) =>
  ({ userId, positions: [] as string[], permissions, tenantId: ORG_A, accessible_org_ids: [ORG_A], org_user_ids: ORG_A_USERS });
type DelegateContext = ReturnType<typeof delegateContext>;

/** Three principal classes the delegated walk judges, each holding the `a_ops` scope of organization A. */
const DELEGATES = {
  delegate: delegateContext('u_delegate', ['qa_delegate']),
  // Refused by the organization boundary, then judged by its scope.
  orgAdminDelegate: delegateContext('u_org_admin_delegate', ['organization_admin', 'qa_delegate']),
  // The read door refuses its read of both tables outright.
  writeOnlyDelegate: delegateContext('u_write_only_delegate', ['qa_delegate_write_only']),
} as const;
type Delegate = keyof typeof DELEGATES;
/** Delegates of the `a_ops` scope whose field rules each hide one column a refusal could name. */
const HIDING = {
  position: delegateContext('u_position_hidden_delegate', ['qa_delegate_position_hidden']),
  unit: delegateContext('u_unit_hidden_delegate', ['qa_delegate_unit_hidden']),
  holder: delegateContext('u_holder_hidden_delegate', ['qa_delegate_holder_hidden']),
  set: delegateContext('u_set_hidden_delegate', ['qa_delegate_set_hidden']),
} as const;
const POSITION_HIDDEN = HIDING.position;

/** Members of organization A seated in `a_ops`: one holder per in-scope row a case writes. */
const IN_SCOPE_HOLDERS = ['u_in_0', 'u_in_1', 'u_in_2', 'u_in_3', 'u_in_4', 'u_in_5'];

/** Units in both organizations, the delegates' memberships, and where each holder sits. */
async function seedDelegation(h: Harness) {
  const inA = { context: { isSystem: true, tenantId: ORG_A } } as any;
  const inB = { context: { isSystem: true, tenantId: ORG_B } } as any;
  await h.engine.insert('sys_business_unit', [
    { id: 'bu_a_ops', name: 'a_ops', parent_business_unit_id: null, organization_id: ORG_A },
    { id: 'bu_a_other', name: 'a_other', parent_business_unit_id: null, organization_id: ORG_A },
  ], inA);
  await h.engine.insert('sys_business_unit', { id: 'bu_b1', name: 'b1', parent_business_unit_id: null, organization_id: ORG_B }, inB);
  for (const context of [...Object.values(DELEGATES), ...Object.values(HIDING)]) {
    const role = context.permissions.includes('organization_admin') ? 'admin' : 'member';
    await h.engine.insert('sys_member', { id: `m_${context.userId}`, user_id: context.userId, organization_id: ORG_A, role }, inA);
  }
  for (const userId of IN_SCOPE_HOLDERS) {
    await h.engine.insert('sys_member', { id: `m_${userId}`, user_id: userId, organization_id: ORG_A, role: 'member' }, inA);
    await h.engine.insert('sys_business_unit_member', { id: `bum_${userId}`, user_id: userId, business_unit_id: 'bu_a_ops', organization_id: ORG_A }, inA);
  }
  await h.engine.insert('sys_business_unit_member', { id: 'bum_u_seeded', user_id: 'u_seeded', business_unit_id: 'bu_a_other', organization_id: ORG_A }, inA);
  await h.engine.insert('sys_business_unit_member', { id: 'bum_u_other_org', user_id: 'u_other_org', business_unit_id: 'bu_b1', organization_id: ORG_B }, inB);
}

/** A row of `organizationId` holding `qa_in_set` — directly, or through `qa_in_pos` anchored at `businessUnitId`. */
async function seedHolding(h: Harness, table: Table, id: string, organizationId: string, userId: string, businessUnitId: string) {
  const row = table === 'sys_user_position'
    ? { id, user_id: userId, position: 'qa_in_pos', business_unit_id: businessUnitId, organization_id: organizationId }
    : { id, user_id: userId, permission_set: 'qa_in_set', organization_id: organizationId };
  await h.engine.insert(table, row, { context: { isSystem: true, tenantId: organizationId } } as any);
}

/** What `context`'s own by-id read of `id` answers: a row, none, or a refusal. */
async function readOutcome(h: Harness, table: Table, id: string, context: DelegateContext): Promise<'row' | 'none' | number> {
  try {
    return (await h.engine.findOne(table, { where: { id }, context: structuredClone(context) })) ? 'row' : 'none';
  } catch (e) {
    return resolveThrownHttpError(e).status;
  }
}

/** `write`, and how many times it read row `id` of `table` by id under a caller's context. */
async function writeCountingCallerReads(h: Harness, table: Table, op: 'update' | 'delete', id: string, context: object) {
  const findOne = vi.spyOn(h.engine, 'findOne');
  try {
    const answer = await write(h, table, op, id, context);
    const reads = findOne.mock.calls.filter(([object, opts]: any[]) =>
      object === table && !opts?.context?.isSystem && JSON.stringify(opts?.where) === JSON.stringify({ id })).length;
    return { answer, reads };
  } finally {
    findOne.mockRestore();
  }
}

/**
 * One booted, delegation-seeded engine shared by the cases of the enclosing
 * `describe`, destroyed after its last case. For a case split into one `it`
 * per table only: the `it`s run in file order, so the shared engine sees
 * exactly the operations the one case ran before, in the same order, and
 * each table's writes name ids of their own — every read reads what it read
 * when the case was whole. The engine leaves the per-case teardown's list.
 */
function sharedDelegationBoot(posture: Posture) {
  let h: Harness | undefined;
  beforeAll(async () => {
    h = await boot(posture);
    engines.splice(engines.indexOf(h.engine), 1);
    await seedDelegation(h);
  });
  // The per-case teardown restores every spy: keep the engine's warn quiet in each case, as `boot` does.
  beforeEach(() => { vi.spyOn((h!.engine as any).logger, 'warn').mockImplementation(() => undefined); });
  afterAll(async () => { await h?.engine.destroy(); });
  return () => h!;
}

const TABLE_NAMES = Object.keys(TABLES) as Table[];

describe("[ADR-0090 D12; ruling of record 5985885287] a delegated administrator's assignment write to a row it cannot read, or to an id naming none, answers the read door's not-found", () => {
  for (const posture of ['group', 'isolated'] as const) {
    describe(`posture '${posture}'`, () => {
      describe("update and delete of a row the caller cannot read, and of an id naming no row, answer the read door's not-found for that id, whole, for every delegated principal class — and a caller the read door refuses gets that refusal — and leave the row", () => {
        const harness = sharedDelegationBoot(posture);
        for (const table of TABLE_NAMES) {
          it(table, async () => {
            const h = harness();
            const id = `unreadable_${table}`;
            await seedHolding(h, table, id, ORG_B, 'u_other_org', 'bu_b1');
            const before = await stored(h, table, { id });
            expect(before, `${table}: the row exists`).toHaveLength(1);
            for (const caller of Object.keys(DELEGATES) as Delegate[]) {
              const context = DELEGATES[caller];
              for (const target of [id, NOWHERE]) {
                // The precondition, read off the read door: no row for this caller.
                expect(await readOutcome(h, table, target, context), `${caller} reads ${table} ${target}`)
                  .toBe(caller === 'writeOnlyDelegate' ? 403 : 'none');
                const readDoor = caller === 'writeOnlyDelegate'
                  ? await wholeAnswerOf(() => h.engine.findOne(table, { where: { id: target }, context: structuredClone(context) }))
                  : await readDoorNotFound(table, target);
                for (const op of ['update', 'delete'] as const) {
                  expect(await wholeWrite(h, table, op, target, context), `${caller} ${op} ${table} ${target}`).toEqual(readDoor);
                }
              }
            }
            expect(await stored(h, table, { id }), `${table}: refused means untouched`).toEqual(before);
          });
        }
      });

      describe('control: a row it reads keeps its verdict and its guidance — admitted inside the scope, refused outside it after one read as the caller, judged on the stored row', () => {
        const harness = sharedDelegationBoot(posture);
        TABLE_NAMES.forEach((table, t) => {
          it(table, async () => {
            const h = harness();
            // Two in-scope holders per table, in table order.
            let holder = t * 2;
            for (const caller of ['delegate', 'orgAdminDelegate'] as const) {
              const context = DELEGATES[caller];
              // Inside the scope: admitted.
              const id = `in_scope_${caller}_${table}`;
              await seedHolding(h, table, id, ORG_A, IN_SCOPE_HOLDERS[holder++], 'bu_a_ops');
              expect(await readOutcome(h, table, id, context), `${caller} reads ${table} ${id}`).toBe('row');
              for (const op of ['update', 'delete'] as const) {
                const r = await write(h, table, op, id, context);
                expect(r, `${caller} ${op} ${table}: ${r.message}`).toEqual({ status: 200 });
              }
              expect(await stored(h, table, { id }), `${caller} ${table}: the delete landed`).toHaveLength(0);
            }
            // Outside the scope, in its own organization: the guidance names the
            // unit or the holder, and is not the answer for no row. The row is
            // read as the caller once: the gate's read is the operation's own
            // pre-image read, which the refusal's read-door question reuses.
            const outId = `out_of_scope_${table}`;
            await seedHolding(h, table, outId, ORG_A, 'u_seeded', 'bu_a_other');
            for (const op of ['update', 'delete'] as const) {
              const { answer: out, reads } = await writeCountingCallerReads(h, table, op, outId, DELEGATES.delegate);
              expect(reads, `delegate ${op} ${table}: caller reads of the row`).toBe(1);
              expect([out.status, out.code], `delegate ${op} ${table}: ${out.message}`).toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
              expect(out.message).toMatch(table === 'sys_user_position' ? /business unit 'bu_a_other' is outside/ : /target user 'u_seeded' is outside/);
              expect(out).not.toEqual(await write(h, table, op, NOWHERE, DELEGATES.delegate));
            }
            expect(await stored(h, table, { id: outId }), `${table}: refused means untouched`).toHaveLength(1);
          });
        });

        // A position the holder's field rules hide from its reads: still held
        // to the allowlist, because the stored row is what is judged — and
        // the refusal names no value the holder cannot read.
        it('a position the holder\'s field rules hide', async () => {
          const h = harness();
          await h.engine.insert('sys_user_position',
            { id: 'hidden_out', user_id: IN_SCOPE_HOLDERS[TABLE_NAMES.length * 2], position: 'qa_out_pos', business_unit_id: 'bu_a_ops', organization_id: ORG_A },
            { context: { isSystem: true, tenantId: ORG_A } } as any);
          const seen = await h.engine.findOne('sys_user_position', { where: { id: 'hidden_out' }, context: structuredClone(POSITION_HIDDEN) });
          expect(seen, 'the holder reads the row').toBeTruthy();
          expect(seen, 'without its position').not.toHaveProperty('position');
          for (const op of ['update', 'delete'] as const) {
            const r = await write(h, 'sys_user_position', op, 'hidden_out', POSITION_HIDDEN);
            expect([r.status, r.code], `${op}: ${r.message}`).toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
            expect(JSON.stringify(r), `${op}: no hidden value in the refusal`).not.toMatch(/qa_out_pos|admin_full_access/);
          }
          expect(await stored(h, 'sys_user_position', { id: 'hidden_out' })).toHaveLength(1);
        });
      });
    });
  }

  describe("control, 'single': a row of another organization that a delegate reads keeps its guidance, and every in-scope write it made before still lands — except a stored grant without read, which writes nothing — reading the row as the caller once", () => {
    const harness = sharedDelegationBoot('single');
    TABLE_NAMES.forEach((table, t) => {
      it(table, async () => {
        const h = harness();
        const id = `readable_${table}`;
        await seedHolding(h, table, id, ORG_B, 'u_other_org', 'bu_b1');
        for (const caller of ['delegate', 'orgAdminDelegate'] as const) {
          expect(await readOutcome(h, table, id, DELEGATES[caller]), `${caller} reads ${table}`).toBe('row');
          for (const op of ['update', 'delete'] as const) {
            const r = await write(h, table, op, id, DELEGATES[caller]);
            expect([r.status, r.code], `${caller} ${op} ${table}: ${r.message}`).toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
            expect(r.message).toMatch(table === 'sys_user_position' ? /business unit 'bu_b1' is outside/ : /target user 'u_other_org' is outside/);
          }
        }
        expect(await stored(h, table, { id }), `${table}: refused means untouched`).toHaveLength(1);

        // One in-scope holder per delegate, in table order.
        let holder = t * Object.keys(DELEGATES).length;
        for (const caller of Object.keys(DELEGATES) as Delegate[]) {
          const inId = `in_scope_${caller}_${table}`;
          await seedHolding(h, table, inId, ORG_A, IN_SCOPE_HOLDERS[holder++], 'bu_a_ops');
          for (const op of ['update', 'delete'] as const) {
            const { answer: r, reads } = await writeCountingCallerReads(h, table, op, inId, DELEGATES[caller]);
            if (caller === 'writeOnlyDelegate') {
              // An object permission that edits or deletes a record also reads
              // it: the stored write grant without read grants neither verb.
              expect([r.status, r.code], `${caller} ${op} ${table}: ${r.message}`).toEqual([403, 'PERMISSION_DENIED']);
              continue;
            }
            expect(r, `${caller} ${op} ${table}: ${r.message}`).toEqual({ status: 200 });
            // The gate's read is the pre-image the write door's own read question
            // asks after it.
            expect(reads, `${caller} ${op} ${table}: caller reads of the row`).toBe(1);
          }
          expect(await stored(h, table, { id: inId }), `${caller} ${table}: the delete landed — or, refused, the row is untouched`)
            .toHaveLength(caller === 'writeOnlyDelegate' ? 1 : 0);
        }
      });
    });
  });
});

describe('[ADR-0090 D12; ruling of record 6649064874] an administrator\'s refused assignment write names a value only when the caller reads it, or wrote it', () => {
  /**
   * One row of organization A per hidden column, each outside the `a_ops`
   * scope on the axis that column decides — the hidden values it carries, and
   * the delegate whose field rule hides them.
   */
  const CASES = [
    { column: 'position', table: 'sys_user_position', id: 'out_by_position', hiding: HIDING.position, hidden: ['qa_out_pos', 'admin_full_access'],
      row: { user_id: 'u_in_0', position: 'qa_out_pos', business_unit_id: 'bu_a_ops' } },
    { column: 'business_unit_id', table: 'sys_user_position', id: 'out_by_unit', hiding: HIDING.unit, hidden: ['bu_a_other'],
      row: { user_id: 'u_in_1', position: 'qa_in_pos', business_unit_id: 'bu_a_other' } },
    { column: 'user_id', table: 'sys_user_permission_set', id: 'out_by_holder', hiding: HIDING.holder, hidden: ['u_seeded'],
      row: { user_id: 'u_seeded', permission_set: 'qa_in_set' } },
    { column: 'permission_set', table: 'sys_user_permission_set', id: 'out_by_set', hiding: HIDING.set, hidden: ['admin_full_access'],
      row: { user_id: 'u_in_2', permission_set: 'admin_full_access' } },
  ] as const;

  /**
   * An explicit budget, sized to the measured work. Each posture boots a fresh
   * real engine and SecurityPlugin. It then seeds four hidden-column rows and
   * sends each an update and a delete from two delegates, rewrites one, and
   * sends the organization branch six removals over two tables, reading the
   * stored row back after each verdict. Every write is part of what the case
   * claims, so none is cut.
   *
   * Readings: the slowest `Test Core` reading across the three postures is
   * 2949 ms (`main` push and merge group runs, 2026-11-03..06, n=3 per
   * posture); local idle, 624-694 ms.
   *
   * The rule is 3x the slowest reading, rounded up to the next second (the rule
   * and why 3x: plugin-sharing's `share-link-password-webcontainer.test.ts`):
   * 3 x 2949 = 8847, so the budget is 9000. If the rows or the postures grow,
   * re-measure and re-size.
   */
  const HIDDEN_COLUMN_BUDGET_MS = 9_000;

  for (const posture of POSTURES) {
    it(`posture '${posture}': a column the caller's field rules hide is never named in the refusal, and a delegate is still judged on its stored value; an administrator who reads it is told the value`, async () => {
      const h = await boot(posture);
      await seedDelegation(h);
      for (const c of CASES) {
        await h.engine.insert(c.table, { id: c.id, ...c.row, organization_id: ORG_A }, { context: { isSystem: true, tenantId: ORG_A } } as any);
        const seen = await h.engine.findOne(c.table, { where: { id: c.id }, context: structuredClone(c.hiding) });
        expect(seen, `${c.column}: the holder reads the row`).toBeTruthy();
        expect(seen, `${c.column}: without the hidden column`).not.toHaveProperty(c.column);
        for (const op of ['update', 'delete'] as const) {
          const hiddenTo = await write(h, c.table, op, c.id, c.hiding);
          expect([hiddenTo.status, hiddenTo.code], `${c.column} ${op}: ${hiddenTo.message}`).toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
          for (const value of c.hidden) {
            expect(JSON.stringify(hiddenTo), `${c.column} ${op}: '${value}' is not in the refusal`).not.toContain(value);
          }
          // Control: the delegate who reads every column gets the same verdict, naming the value.
          const readTo = await write(h, c.table, op, c.id, DELEGATES.delegate);
          expect([readTo.status, readTo.code], `${c.column} ${op}, read: ${readTo.message}`).toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
          expect(readTo.message, `${c.column} ${op}, read`).toContain(`'${c.hidden[0]}'`);
        }
        expect(await stored(h, c.table, { id: c.id }), `${c.column}: refused means untouched`).toHaveLength(1);
      }

      // A value the caller wrote is its own, so its refusal names it.
      const rewrote = await answerOf(() => h.engine.update('sys_user_position', { business_unit_id: 'bu_a_other' },
        { where: { id: 'out_by_unit' }, context: structuredClone(HIDING.unit) } as any));
      expect([rewrote.status, rewrote.code], String(rewrote.message)).toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
      expect(rewrote.message).toContain("'bu_a_other'");

      // The organization branch holds the same rule, and is judged on the
      // stored row too: an organization administrator whose field rules hide
      // the column a removal is judged on is refused a row outside the
      // boundary by the boundary itself, without the value, and removes a row
      // inside it; one who reads the column is told the value.
      const orgAdminHiding = { userId: 'u_org_admin_hiding', positions: [] as string[], permissions: ['organization_admin', ORG_ADMIN_FIELDS_HIDDEN.name], tenantId: ORG_A, accessible_org_ids: [ORG_A] };
      await h.engine.insert('sys_member', { id: 'm_u_org_admin_hiding', user_id: orgAdminHiding.userId, organization_id: ORG_A, role: 'admin' },
        { context: { isSystem: true, tenantId: ORG_A } } as any);
      for (const table of Object.keys(TABLES) as Table[]) {
        const id = `org_out_${table}`;
        await h.engine.insert(table, { id, user_id: 'u_seeded', ...TABLES[table].out, organization_id: ORG_A },
          { context: { isSystem: true, tenantId: ORG_A } } as any);
        const hiddenTo = await write(h, table, 'delete', id, orgAdminHiding);
        expect([hiddenTo.status, hiddenTo.code], `${table}: ${hiddenTo.message}`).toEqual([403, 'PERMISSION_DENIED']);
        expect(hiddenTo.message, `${table}: the boundary refuses it, on the stored row`).toMatch(/is not inside the organization boundary/);
        expect(JSON.stringify(hiddenTo), `${table}: the refusal names no value the caller does not read`).not.toMatch(/qa_out_pos|admin_full_access/);
        const readTo = await write(h, table, 'delete', id, CALLERS.orgAdmin);
        expect([readTo.status, readTo.code], `${table}, read: ${readTo.message}`).toEqual([403, 'PERMISSION_DENIED']);
        expect(readTo.message, `${table}, read`).toContain("'admin_full_access'");
        expect(await stored(h, table, { id }), `${table}: refused means untouched`).toHaveLength(1);

        const inId = `org_in_${table}`;
        await h.engine.insert(table, { id: inId, user_id: 'u_target', ...TABLES[table].in, organization_id: ORG_A },
          { context: { isSystem: true, tenantId: ORG_A } } as any);
        const admitted = await write(h, table, 'delete', inId, orgAdminHiding);
        expect(admitted, `${table}, inside the boundary: ${admitted.message}`).toEqual({ status: 200 });
        expect(await stored(h, table, { id: inId }), `${table}: the removal landed`).toHaveLength(0);
      }
    }, HIDDEN_COLUMN_BUDGET_MS);
  }

  it("a partially masked column is never named either — neither its masked nor its stored value — and the delegate is still judged on the stored value", async () => {
    const rule = { keepHead: 3, keepTail: 0 };
    const h = await boot('isolated', { maskingRules: { sys_user_position: { position: rule } } });
    await seedDelegation(h);
    const inA = { context: { isSystem: true, tenantId: ORG_A } } as any;
    // Outside the scope only by its position, whose stored value distributes a set off the allowlist.
    await h.engine.insert('sys_user_position',
      { id: 'masked_out', user_id: 'u_in_0', position: 'qa_out_pos', business_unit_id: 'bu_a_ops', organization_id: ORG_A }, inA);
    // Inside the scope by its stored position, which the caller reads masked too.
    await h.engine.insert('sys_user_position',
      { id: 'masked_in', user_id: 'u_in_1', position: 'qa_in_pos', business_unit_id: 'bu_a_ops', organization_id: ORG_A }, inA);

    const masked = String(maskFieldValue('qa_out_pos', rule));
    const seen = await h.engine.findOne('sys_user_position', { where: { id: 'masked_out' }, context: structuredClone(DELEGATES.delegate) });
    expect(seen?.position, 'the delegate reads the position masked, not deleted').toBe(masked);
    expect(masked, 'and the masked value is not the stored one').not.toBe('qa_out_pos');

    for (const op of ['update', 'delete'] as const) {
      const r = await write(h, 'sys_user_position', op, 'masked_out', DELEGATES.delegate);
      // The stored position is what is judged: its sets are off the allowlist, so it is refused.
      expect([r.status, r.code], `${op}: ${r.message}`).toEqual([403, 'DELEGATION_SCOPE_VIOLATION']);
      for (const value of [masked, 'qa_out_pos', 'admin_full_access']) {
        expect(JSON.stringify(r), `${op}: '${value}' is not in the refusal`).not.toContain(value);
      }
    }
    expect(await stored(h, 'sys_user_position', { id: 'masked_out' }), 'refused means untouched').toHaveLength(1);

    // ...and a stored position inside the scope is admitted, whatever the read showed.
    for (const op of ['update', 'delete'] as const) {
      const r = await write(h, 'sys_user_position', op, 'masked_in', DELEGATES.delegate);
      expect(r, `${op}: ${r.message}`).toEqual({ status: 200 });
    }
    expect(await stored(h, 'sys_user_position', { id: 'masked_in' }), 'the delete landed').toHaveLength(0);
  });
});

// ── The organization branch: judged on the stored row ──────────────────────

describe("[ADR-0090 D12; ruling of record 6649064874] an organization administrator's removal is judged on the stored row, and its refusal names only values the caller can read", () => {
  const inA = { context: { isSystem: true, tenantId: ORG_A } } as any;
  const MASK: MaskingRule = { keepHead: 3, keepTail: 0 };

  /** An administrator of organization A holding `organization_admin` beside `fieldRules`, enrolled as an admin member. */
  async function orgAdminWith(h: Harness, userId: string, fieldRules: string[]) {
    await h.engine.insert('sys_member', { id: `m_${userId}`, user_id: userId, organization_id: ORG_A, role: 'admin' }, inA);
    return { userId, positions: [] as string[], permissions: ['organization_admin', ...fieldRules], tenantId: ORG_A, accessible_org_ids: [ORG_A] };
  }

  /** The column of `table` that names the set its row distributes. */
  const DISTRIBUTES: Record<Table, 'position' | 'permission_set'> = { sys_user_position: 'position', sys_user_permission_set: 'permission_set' };

  /** An in-boundary and an out-of-boundary row of organization A in `table`. */
  async function seedPair(h: Harness, table: Table, tag: string) {
    await h.engine.insert(table, { id: `in_${tag}`, user_id: 'u_target', ...TABLES[table].in, organization_id: ORG_A }, inA);
    await h.engine.insert(table, { id: `out_${tag}`, user_id: 'u_seeded', ...TABLES[table].out, organization_id: ORG_A }, inA);
  }

  /** What the security plugin's own delegated-administration gate answers a by-id removal, asked as the write door asks it. */
  const gateAnswer = (h: Harness, table: Table, id: string, context: object) =>
    answerOf(() => (h.plugin as any).delegatedAdminGate.assert({
      object: table, operation: 'delete', options: { where: { id } }, context: structuredClone(context),
    }));

  /** Every value the stored out-of-boundary row of `table` distributes — the stored name and the sets behind it. */
  const OUT_VALUES: Record<Table, string[]> = {
    sys_user_position: ['qa_out_pos', 'admin_full_access', 'qa_in_set'],
    sys_user_permission_set: ['admin_full_access'],
  };

  for (const posture of ['group', 'isolated'] as const) {
    describe(`posture '${posture}'`, () => {
      for (const how of ['hidden by a field rule', 'partially masked'] as const) {
        it(`a position or a permission set ${how}: the removal of an in-boundary row is admitted, and of an out-of-boundary row refused by the boundary, naming neither the stored nor the masked value`, async () => {
          const masked = how === 'partially masked';
          const h = masked
            ? await boot(posture, { maskingRules: { sys_user_position: { position: MASK }, sys_user_permission_set: { permission_set: MASK } } })
            : await boot(posture);
          const caller = await orgAdminWith(h, masked ? 'u_org_admin_reads_masked' : 'u_org_admin_columns_hidden', masked ? [] : [ORG_ADMIN_FIELDS_HIDDEN.name]);
          for (const table of Object.keys(TABLES) as Table[]) {
            const column = DISTRIBUTES[table];
            await seedPair(h, table, table);
            // The precondition, read off the read door: the caller reads the
            // row, and not the stored value of the column it is judged on.
            const seen = await h.engine.findOne(table, { where: { id: `out_${table}` }, context: structuredClone(caller) });
            expect(seen, `${table}: the caller reads the row`).toBeTruthy();
            const maskedValue = String(maskFieldValue((TABLES[table].out as Record<string, string>)[column], MASK));
            if (masked) expect(seen?.[column], `${table}: read masked`).toBe(maskedValue);
            else expect(seen, `${table}: read without the column`).not.toHaveProperty(column);

            const out = await write(h, table, 'delete', `out_${table}`, caller);
            expect([out.status, out.code], `${table}, outside: ${out.message}`).toEqual([403, 'PERMISSION_DENIED']);
            expect(out.message, `${table}, outside`).toMatch(/is not inside the organization boundary/);
            for (const value of [...OUT_VALUES[table], maskedValue]) {
              expect(JSON.stringify(out), `${table}, outside: '${value}' is not in the refusal`).not.toContain(value);
            }
            expect(await stored(h, table, { id: `out_${table}` }), `${table}: refused means untouched`).toHaveLength(1);

            const inside = await write(h, table, 'delete', `in_${table}`, caller);
            expect(inside, `${table}, inside: ${inside.message}`).toEqual({ status: 200 });
            expect(await stored(h, table, { id: `in_${table}` }), `${table}: the removal landed`).toHaveLength(0);
          }
        });

        it(`the row's organization ${how}: the gate admits the removal of an in-boundary row on its stored organization, and refuses an out-of-boundary row naming only the values the caller reads`, async () => {
          const masked = how === 'partially masked';
          const h = masked
            ? await boot(posture, { maskingRules: { sys_user_position: { organization_id: MASK }, sys_user_permission_set: { organization_id: MASK } } })
            : await boot(posture);
          const caller = await orgAdminWith(h, masked ? 'u_org_admin_reads_masked' : 'u_org_admin_organization_hidden', masked ? [] : [ORG_ADMIN_ORGANIZATION_HIDDEN.name]);
          const maskedOrganization = String(maskFieldValue(ORG_A, MASK));
          for (const table of Object.keys(TABLES) as Table[]) {
            await seedPair(h, table, table);
            const seen = await h.engine.findOne(table, { where: { id: `in_${table}` }, context: structuredClone(caller) });
            expect(seen, `${table}: the caller reads the row`).toBeTruthy();
            if (masked) expect(seen?.organization_id, `${table}: read masked`).toBe(maskedOrganization);
            else expect(seen, `${table}: read without the column`).not.toHaveProperty('organization_id');

            // The gate's own verdict, asked as the write door asks it. (The
            // write door asks its other row-level questions of the same write
            // separately; they are not this gate's.)
            expect(await gateAnswer(h, table, `in_${table}`, caller), `${table}, inside`).toEqual({ status: 200 });

            // Outside the boundary by the set it distributes, which the caller
            // reads: the refusal names that, and nothing of the organization.
            for (const out of [await gateAnswer(h, table, `out_${table}`, caller), await write(h, table, 'delete', `out_${table}`, caller)]) {
              expect([out.status, out.code], `${table}, outside: ${out.message}`).toEqual([403, 'PERMISSION_DENIED']);
              expect(out.message, `${table}, outside`).toMatch(/'admin_full_access'.*by name/);
              expect(JSON.stringify(out), `${table}, outside: the organization is not in the refusal`).not.toContain(maskedOrganization);
            }
            expect(await stored(h, table, { id: `out_${table}` }), `${table}: refused means untouched`).toHaveLength(1);
          }
        });
      }

      it("control: a caller whose field rules hide a judged column is still answered the read door's not-found, whole, when it removes a row it cannot read or an id naming no row", async () => {
        const h = await boot(posture);
        const callers = [
          await orgAdminWith(h, 'u_org_admin_columns_hidden', [ORG_ADMIN_FIELDS_HIDDEN.name]),
          await orgAdminWith(h, 'u_org_admin_organization_hidden', [ORG_ADMIN_ORGANIZATION_HIDDEN.name]),
        ];
        for (const table of Object.keys(TABLES) as Table[]) {
          const id = `unreadable_${table}`;
          await seedIn(h, table, id, ORG_B, 'u_other_org');
          for (const target of [id, NOWHERE]) {
            const notFound = await readDoorNotFound(table, target);
            for (const caller of callers) {
              expect(await h.engine.findOne(table, { where: { id: target }, context: structuredClone(caller) }), `${caller.userId} reads ${table} ${target}`).toBeFalsy();
              // A removal only: an edit in place is no part of the right, and
              // where its refusal falls is not what this describe pins.
              expect(await wholeWrite(h, table, 'delete', target, caller), `${caller.userId} delete ${table} ${target}`).toEqual(notFound);
            }
          }
          expect(await stored(h, table, { id }), `${table}: refused means untouched`).toHaveLength(1);
        }
      });
    });
  }

  it("control, 'single': an organization the caller's field rules hide is judged on the stored row too — its own organization's in-boundary row is removed, another organization's row is refused without naming that organization", async () => {
    const h = await boot('single');
    const caller = await orgAdminWith(h, 'u_org_admin_organization_hidden', [ORG_ADMIN_ORGANIZATION_HIDDEN.name]);
    for (const table of Object.keys(TABLES) as Table[]) {
      await seedPair(h, table, table);
      const foreign = `foreign_${table}`;
      await seedIn(h, table, foreign, ORG_B, 'u_other_org');
      const seen = await h.engine.findOne(table, { where: { id: foreign }, context: structuredClone(caller) });
      expect(seen, `${table}: the caller reads the other organization's row`).toBeTruthy();
      expect(seen, `${table}: without its organization`).not.toHaveProperty('organization_id');

      const refused = await write(h, table, 'delete', foreign, caller);
      expect([refused.status, refused.code], `${table}: ${refused.message}`).toEqual([403, 'PERMISSION_DENIED']);
      expect(refused.message, table).toMatch(/does not belong to the organization you administer/);
      expect(JSON.stringify(refused), `${table}: the organization is not in the refusal`).not.toContain(ORG_B);
      expect(await stored(h, table, { id: foreign }), `${table}: refused means untouched`).toHaveLength(1);

      const inside = await write(h, table, 'delete', `in_${table}`, caller);
      expect(inside, `${table}, inside: ${inside.message}`).toEqual({ status: 200 });
      expect(await stored(h, table, { id: `in_${table}` }), `${table}: the removal landed`).toHaveLength(0);
    }
  });
});

// ── The three-officer split ─────────────────────────────────────────────────

/**
 * Who answers each auditor variant, and how. An organization administrator's
 * right covers a set inside the organization boundary only (ADR-0090 D12,
 * amended); the delegated branch admits what an allowlist names and refuses
 * the rest, whichever capabilities the set carries.
 */
const OFFICER_CALLERS = {
  orgAdmin: CALLERS.orgAdmin,
  orgAdminNoBypass: CALLERS.orgAdminNoBypass,
  // A delegated security administrator whose allowlist does not name the auditor's set.
  delegate: DELEGATES.delegate,
  // The same, also holding the organization administrator's set.
  orgAdminDelegate: DELEGATES.orgAdminDelegate,
  // The auditor's own administrator: an allowlist naming every variant.
  auditorDelegate: delegateContext('u_auditor_delegate', [AUDITOR_DELEGATE.name]),
  orgAdminAuditorDelegate: delegateContext('u_org_admin_auditor_delegate', ['organization_admin', AUDITOR_DELEGATE.name]),
} as const;
type OfficerCaller = keyof typeof OFFICER_CALLERS;

type OfficerVerdict = 'admit' | 'PERMISSION_DENIED' | 'DELEGATION_SCOPE_VIOLATION';
const OUTSIDE_REFUSED: Record<AuditorVariant, OfficerVerdict> = {
  org_only: 'admit', setup: 'PERMISSION_DENIED', declared: 'PERMISSION_DENIED',
};
const OFFICER_EXPECTED: Record<OfficerCaller, Record<AuditorVariant, OfficerVerdict>> = {
  orgAdmin: OUTSIDE_REFUSED,
  orgAdminNoBypass: OUTSIDE_REFUSED,
  delegate: { org_only: 'DELEGATION_SCOPE_VIOLATION', setup: 'DELEGATION_SCOPE_VIOLATION', declared: 'DELEGATION_SCOPE_VIOLATION' },
  // Refused by the organization boundary, then judged by its scope.
  orgAdminDelegate: { org_only: 'admit', setup: 'DELEGATION_SCOPE_VIOLATION', declared: 'DELEGATION_SCOPE_VIOLATION' },
  auditorDelegate: { org_only: 'admit', setup: 'admit', declared: 'admit' },
  orgAdminAuditorDelegate: { org_only: 'admit', setup: 'admit', declared: 'admit' },
};

/** The protocol's bulk delete door over the harness engine: one delete by id per row, each judged on its own. */
interface BulkDeleteDoor {
  deleteManyData(req: { object: string; ids: string[]; options?: { continueOnError?: boolean }; context?: unknown }):
    Promise<{ succeeded: number; failed: number; results: Array<{ id: string; success: boolean; errors?: Array<{ code?: string }> }> }>;
}
const bulkDoorOver = (engine: ObjectQL): BulkDeleteDoor =>
  new ObjectStackProtocolImplementation(engine as never, () => new Map(), undefined) as unknown as BulkDeleteDoor;

/** An auditor holding of `variant` for `userId`, in organization A's `a_ops` unit, written by the system. */
async function seedAuditorHolding(h: Harness, table: Table, id: string, userId: string, variant: AuditorVariant) {
  const row = table === 'sys_user_position'
    ? { id, user_id: userId, position: auditorPosition(variant), business_unit_id: 'bu_a_ops', organization_id: ORG_A }
    : { id, user_id: userId, permission_set: AUDITOR_SETS[variant].name, organization_id: ORG_A };
  await h.engine.insert(table, row, { context: { isSystem: true, tenantId: ORG_A } } as any);
}

describe('[ADR-0090 D12, amended 2026-10-17] the three-officer split: an auditor set carrying a platform-scoped capability is outside the organization boundary, and only an allowlisting delegated scope changes who holds it', () => {
  for (const posture of ['single', 'isolated'] as const) {
    describe(`posture '${posture}'`, () => {
      // One delegation-seeded engine per posture; each case removes every row it
      // wrote or seeded before the next one runs.
      const harness = sharedDelegationBoot(posture);
      beforeAll(async () => {
        const inA = { context: { isSystem: true, tenantId: ORG_A } } as any;
        for (const userId of ['u_auditor_delegate', 'u_org_admin_auditor_delegate']) {
          const role = userId === 'u_org_admin_auditor_delegate' ? 'admin' : 'member';
          await harness().engine.insert('sys_member', { id: `m_${userId}`, user_id: userId, organization_id: ORG_A, role }, inA);
        }
      });
      // One case per caller and variant: each does one variant's grant insert,
      // removal by id, bulk removal and position holding, so no single case
      // carries three variants' writes under vitest's per-test default.
      for (const caller of Object.keys(OFFICER_CALLERS) as OfficerCaller[]) {
        for (const variant of AUDITOR_VARIANTS) {
          it(`${caller} · ${variant}: adding and removing a holder — a grant, its removal by id, its bulk removal, a position holding — answers as the variant's verdict says`, async () => {
            const h = harness();
            const context = OFFICER_CALLERS[caller];
            const door = bulkDoorOver(h.engine);
            // Holders seated in `a_ops`: one receives each insert, the others hold the seeded rows.
            const holders = IN_SCOPE_HOLDERS.slice(0, 4);
            const [inserted, removed, bulkA, bulkB] = holders;
            try {
              const expected = OFFICER_EXPECTED[caller][variant];
              const setName = AUDITOR_SETS[variant].name;
              const cell = `${caller} · ${variant}`;
              const answers: Array<[string, Record<string, unknown>]> = [];

              for (const table of TABLE_NAMES) {
                const holding = table === 'sys_user_position'
                  ? { position: auditorPosition(variant), business_unit_id: 'bu_a_ops' }
                  : { permission_set: setName, ...GRANT_TERMS };
                // Add a holder.
                answers.push([`${table} insert`, await answerOf(() =>
                  h.engine.insert(table, { user_id: inserted, ...holding }, { context: structuredClone(context) } as any))]);
                const insertedRows = await stored(h, table, { user_id: inserted, ...(table === 'sys_user_position' ? { position: holding.position } : { permission_set: setName }) });
                expect(insertedRows, `${cell} · ${table} insert stored`).toHaveLength(expected === 'admit' ? 1 : 0);
                // Remove a holder by id.
                const byId = `${variant}_${table}_by_id`;
                await seedAuditorHolding(h, table, byId, removed, variant);
                answers.push([`${table} delete by id`, await write(h, table, 'delete', byId, structuredClone(context))]);
                expect(await stored(h, table, { id: byId }), `${cell} · ${table} delete by id`).toHaveLength(expected === 'admit' ? 0 : 1);
                // Remove holders through the bulk door.
                const ids = [`${variant}_${table}_bulk_a`, `${variant}_${table}_bulk_b`];
                await seedAuditorHolding(h, table, ids[0], bulkA, variant);
                await seedAuditorHolding(h, table, ids[1], bulkB, variant);
                const bulk = await door.deleteManyData({ object: table, ids, options: { continueOnError: true }, context: structuredClone(context) });
                if (expected === 'admit') {
                  expect([bulk.succeeded, bulk.failed], `${cell} · ${table} bulk`).toEqual([2, 0]);
                } else {
                  expect([bulk.succeeded, bulk.failed], `${cell} · ${table} bulk`).toEqual([0, 2]);
                  for (const r of bulk.results) expect(r.errors?.[0]?.code, `${cell} · ${table} bulk ${r.id}`).toBe(expected);
                }
                expect(await stored(h, table, { id: { $in: ids } }), `${cell} · ${table} bulk rows`).toHaveLength(expected === 'admit' ? 0 : 2);
              }

              for (const [what, answer] of answers) {
                if (expected === 'admit') {
                  expect(answer, `${cell} · ${what}: ${answer.message}`).toEqual({ status: 200 });
                } else {
                  expect([answer.status, answer.code], `${cell} · ${what}: ${answer.message}`).toEqual([403, expected]);
                }
              }
              if (expected === 'PERMISSION_DENIED') {
                // The organization administrator's refusal names the set, read from the
                // grant or from the position that distributes it.
                for (const [what, answer] of answers) {
                  expect((answer.details as any)?.permissionSet, `${cell} · ${what}`).toBe(setName);
                }
              }
            } finally {
              for (const table of TABLE_NAMES) {
                await h.engine.delete(table, { where: { user_id: { $in: holders } }, multi: true, context: SYS } as any);
              }
            }
          });
        }
      }
    });
  }
});
