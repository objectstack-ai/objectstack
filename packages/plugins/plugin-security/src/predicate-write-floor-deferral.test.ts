// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#35802] The #5492 floor composition on the PREDICATE write path.
//
// The by-id write pre-image gate (step 2.7) lets `ISharingService`'s tri-state
// write verdict replace the platform's own ownership floor (`owner_only_writes`
// / `owner_only_deletes`, `created_by == current_user.id`) for the one row it
// names: `allow` replaces it, `abstain` and `deny` keep it. A predicate write
// (`multi: true` update, delete by `where`) names no row, so that deferral was
// never reached and the floor stayed an unconditional AND on its Layer 1: a
// Modify All holder, a non-creator owner and an `edit`-share target matched
// only the rows they had created, and the write answered a smaller success.
//
// The fix gives each matched row the floor would refuse the by-id decision for
// that row. So the pin is a comparison, row for row, against the by-id path as
// it stands: for every caller and both verbs, the rows a predicate write over
// the 4-row owner x creator matrix changes are exactly the rows a by-id write
// of each id admits, measured on a second copy of the matrix. Each case also
// names the set it expects, so the comparison cannot pass by both paths
// drifting together.
//
// ## The rig
//
// The real `SecurityPlugin` over a real `ObjectQL` and SQL driver
// (better-sqlite3, in memory), the real `SharingService` as the kernel's
// `sharing` service with its middleware on the engine after this plugin's,
// and the platform's own `member_default` set carrying the ownership floor —
// the rig `controlled-by-parent-owner-may-edit.test.ts` boots. The #5492 file
// (`row-write-widener-composition.test.ts`) drives the same composition over
// an engine double, which cannot run a predicate write's composed AST, its
// nested read questions or the sharing middleware's bulk scope; every one of
// them decides a row here.
//
//   pwf_deal   owner_id + created_by, `public_read` OWD: every member reads
//              every row, and record sharing enforces on writes.
//   pwf_memo   `ownership: 'none'` (no owner_id): record sharing abstains, so
//              the platform floor is the only row-level write gate (the #5492
//              E2 control).
//
// Both are ORDINARY tenant business objects — tenancy left on, no
// `access.default: 'private'` — because that posture is what withholds the
// Layer 1 superuser short-circuit (ADR-0066 ①): on a tenancy-disabled object
// a Modify All holder skips business row-level security altogether, and the
// floor this file is about would never be composed for them.
//
// The matrix, one fresh copy per write (`batch` is the predicate):
//
//   r1  owner ALICE  created by ALICE
//   r2  owner ALICE  created by CAROL
//   r3  owner BOB    created by ALICE
//   r4  owner BOB    created by CAROL
//
// DAVE holds an `edit`-level share on r2 and r3.
//
// Every sharing write verdict the service is asked is recorded
// (`verdictCalls`), so a case can say which rows a predicate write asked
// about, and with which verb, besides which rows it wrote.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingService, buildSharingMiddleware, SysRecordShare } from '@objectstack/plugin-sharing';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';
import { idsOfReadableScope } from './security-plugin-authz-middleware.js';
import { predicateWriteFloorDropIds } from './security-plugin-sharing-verdicts.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { wireEngineSecuritySource } from './engine-security-source.testkit.js';

const SYS = { context: { isSystem: true } } as never;
const MEMBER_DEFAULT = defaultPermissionSets.find((p) => p.name === 'member_default')!;

const DEAL = 'pwf_deal';
const MEMO = 'pwf_memo';
/** The master of the `controlled_by_parent` details below: `private`, so its owner, a share or Modify All decides who edits it. */
const ORDER = 'pwf_order';
/** A `controlled_by_parent` detail of {@link ORDER}, its master required. */
const LINE = 'pwf_line';
/** The same detail declaring `writeRequiresMasterRead`: READ on the master is the master question. */
const LINE_MASTER_READ = 'pwf_line_master_read';
/** The same detail declaring `ownerMayEdit`: a by-id update by the row's owner asks READ on the master. */
const LINE_OWNER_MAY_EDIT = 'pwf_line_owner_may_edit';
/** The same detail with an OPTIONAL master: a row that names none is its owner's. */
const LINE_OPTIONAL = 'pwf_line_optional';
/** [#36367] The same detail carrying a `stage`, for an APP-AUTHORED update / delete policy to read. */
const LINE_STAGED = 'pwf_line_staged';
const LINES = [LINE, LINE_MASTER_READ, LINE_OWNER_MAY_EDIT, LINE_OPTIONAL, LINE_STAGED] as const;
type LineObject = (typeof LINES)[number];
const ORG = 'org_pwf';

/** Owns r1 and r2, created r1 and r3: the owner who created some of what they own. */
const ALICE = 'usr_alice';
/** Owns r3 and r4, created none of them: the non-creator owner. */
const BOB = 'usr_bob';
/** Created r2 and r4, owns none of them: the creator who is not the owner. */
const CAROL = 'usr_carol';
/** Holds View and Modify All on both objects; owns and created nothing. */
const MANAGER = 'usr_manager';
/** Holds an `edit`-level share on r2 and r3; owns and created nothing. */
const DAVE = 'usr_dave';
/** Holds Modify All under an authored update policy that admits only open deals. */
const NARROW = 'usr_narrow';
/**
 * A delegator outside the floor: an organization ADMIN (the floor binds the
 * `org_member` position only) holding Modify All through a stored grant, so
 * neither the floor nor the sharing write scope narrows its half of an
 * on-behalf-of write.
 */
const ERIN = 'usr_erin';
/** Holds Modify All under the two wideners; owns nothing, and created only what a case seeds as theirs. */
const WIDE_MANAGER = 'usr_wide_manager';
/**
 * [#37535] A delegator who holds the two wideners and no Modify All: an
 * ordinary member, so her half of an on-behalf-of write keeps a sharing write
 * scope (the rows she owns, none of the matrix) for an authored scope to widen.
 */
const FRANK = 'usr_frank';

const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const MODIFY_ALL = { ...CRUD, viewAllRecords: true, modifyAllRecords: true };
const onOrderAndLines = <T,>(grant: T) => Object.fromEntries([ORDER, ...LINES].map((object) => [object, grant]));
const REP_SET = PermissionSetSchema.parse({ name: 'pwf_rep', objects: { [DEAL]: CRUD, [MEMO]: CRUD, ...onOrderAndLines(CRUD) } });
const MANAGER_SET = PermissionSetSchema.parse({
  name: 'pwf_manager',
  objects: { [DEAL]: MODIFY_ALL, [MEMO]: MODIFY_ALL, ...onOrderAndLines(MODIFY_ALL) },
});
/**
 * Modify All, and an APP-AUTHORED update policy beside it. On an ordinary
 * business object Modify All does not bypass write-side row-level security
 * (ADR-0066 ①), so the policy still binds every row whose floor is replaced.
 */
const NARROW_SET = PermissionSetSchema.parse({
  name: 'pwf_narrow',
  objects: { [DEAL]: MODIFY_ALL },
  rowLevelSecurity: [{ name: 'pwf_open_deals_only', object: DEAL, operation: 'update', using: "stage == 'open'" }],
});
/**
 * APP-AUTHORED wideners beside the platform floor: any open deal, whoever
 * created it, may be updated, and deleted.
 */
const OPEN_DEALS_UPDATE = { name: 'pwf_open_deals_widener', object: DEAL, operation: 'update', using: "stage == 'open'" } as const;
const OPEN_DEALS_DELETE = { name: 'pwf_open_deals_delete_widener', object: DEAL, operation: 'delete', using: "stage == 'open'" } as const;
const WIDENER_SET = PermissionSetSchema.parse({
  name: 'pwf_widener',
  objects: { [DEAL]: CRUD },
  rowLevelSecurity: [OPEN_DEALS_UPDATE, OPEN_DEALS_DELETE],
});
/** [#37535] The update widener alone: it widens update and never delete. */
const UPDATE_WIDENER_SET = PermissionSetSchema.parse({
  name: 'pwf_update_widener',
  objects: { [DEAL]: CRUD },
  rowLevelSecurity: [OPEN_DEALS_UPDATE],
});
/** [#37535] The delete widener alone: it widens delete and never update. */
const DELETE_WIDENER_SET = PermissionSetSchema.parse({
  name: 'pwf_delete_widener',
  objects: { [DEAL]: CRUD },
  rowLevelSecurity: [OPEN_DEALS_DELETE],
});
/** Modify All, under the same two wideners. */
const MODIFY_ALL_WIDENER_SET = PermissionSetSchema.parse({
  name: 'pwf_modify_all_widener',
  objects: { [DEAL]: MODIFY_ALL },
  rowLevelSecurity: [OPEN_DEALS_UPDATE, OPEN_DEALS_DELETE],
});
/**
 * The update widener, and a restriction the author wrote beside it: an
 * updated deal must stay an EMEA deal (a `check`, which bounds every image
 * whatever admitted the row).
 */
const WIDENER_EMEA_CHECK_SET = PermissionSetSchema.parse({
  name: 'pwf_widener_emea_check',
  objects: { [DEAL]: CRUD },
  rowLevelSecurity: [OPEN_DEALS_UPDATE, { name: 'pwf_widened_stays_in_emea', object: DEAL, operation: 'update', check: "region == 'emea'" }],
});
/** Wideners on the owner-less memo, which admit no memo this file seeds (every memo is named 'as seeded'). */
const MEMO_WIDENER_SET = PermissionSetSchema.parse({
  name: 'pwf_memo_widener',
  objects: { [MEMO]: CRUD },
  rowLevelSecurity: [
    { name: 'pwf_open_memos_widener', object: MEMO, operation: 'update', using: "name == 'open'" },
    { name: 'pwf_open_memos_delete_widener', object: MEMO, operation: 'delete', using: "name == 'open'" },
  ],
});
/** A CHECK-only update policy: an updated deal must be an EMEA deal. It has no `using`, so it narrows no match. */
const EMEA_CHECK_SET = PermissionSetSchema.parse({
  name: 'pwf_emea_check',
  objects: { [DEAL]: CRUD },
  rowLevelSecurity: [{ name: 'pwf_stays_in_emea', object: DEAL, operation: 'update', check: "region == 'emea'" }],
});
/**
 * [#36367] APP-AUTHORED row-level write policies on the staged detail, one
 * verb each: only an open line may be updated, or deleted. The grants are
 * REP_SET's, so the caller's standing on the order is what it is there.
 */
const OPEN_LINES_UPDATE_SET = PermissionSetSchema.parse({
  name: 'pwf_open_lines_update',
  objects: onOrderAndLines(CRUD),
  rowLevelSecurity: [{ name: 'pwf_open_lines_update_only', object: LINE_STAGED, operation: 'update', using: "stage == 'open'" }],
});
const OPEN_LINES_DELETE_SET = PermissionSetSchema.parse({
  name: 'pwf_open_lines_delete',
  objects: onOrderAndLines(CRUD),
  rowLevelSecurity: [{ name: 'pwf_open_lines_delete_only', object: LINE_STAGED, operation: 'delete', using: "stage == 'open'" }],
});
const SETS = [
  MEMBER_DEFAULT, REP_SET, MANAGER_SET, NARROW_SET, WIDENER_SET, EMEA_CHECK_SET,
  MODIFY_ALL_WIDENER_SET, WIDENER_EMEA_CHECK_SET, MEMO_WIDENER_SET, UPDATE_WIDENER_SET, DELETE_WIDENER_SET,
  OPEN_LINES_UPDATE_SET, OPEN_LINES_DELETE_SET,
];

/** The execution context `resolveAuthzContext` hands the middleware for an organization member holding the sets. */
const memberOf = (userId: string, set: string) => ({
  userId,
  tenantId: ORG,
  positions: ['org_member'],
  permissions: [set, 'member_default'],
  posture: 'MEMBER',
});

type Role = 'r1' | 'r2' | 'r3' | 'r4';
const ROLES: readonly Role[] = ['r1', 'r2', 'r3', 'r4'];
const MATRIX: Record<Role, { owner_id: string; created_by: string }> = {
  r1: { owner_id: ALICE, created_by: ALICE },
  r2: { owner_id: ALICE, created_by: CAROL },
  r3: { owner_id: BOB, created_by: ALICE },
  r4: { owner_id: BOB, created_by: CAROL },
};
/** The rows DAVE's `edit` shares name. */
const SHARED_WITH_DAVE: readonly Role[] = ['r2', 'r3'];

/** A `controlled_by_parent` detail of {@link ORDER}: an ordinary tenant object carrying the owner x creator pair. */
const lineObject = (name: string, label: string, extra: Record<string, unknown> = {}, masterRequired = true) => ({
  name,
  label,
  sharingModel: 'controlled_by_parent',
  fields: {
    id: { name: 'id', type: 'text', primaryKey: true },
    name: { name: 'name', type: 'text' },
    batch: { name: 'batch', type: 'text' },
    order: { name: 'order', type: 'master_detail', reference: ORDER, required: masterRequired },
    owner_id: { name: 'owner_id', type: 'text' },
    created_by: { name: 'created_by', type: 'text' },
    organization_id: { name: 'organization_id', type: 'text' },
  },
  ...extra,
});

let engine: ObjectQL;
let securityPlugin: SecurityPlugin;
let sharing: SharingService | undefined;
let seq = 0;

/** Every write verdict the sharing service was asked, in order: per row, or per id of a set-form call. */
const verdictCalls: { verb: 'edit' | 'delete'; object: string; recordId: string }[] = [];
/** [#35934] Every set-form call (`checkEditMany` / `checkDeleteMany`) the sharing service was asked. */
const setFormCalls: { verb: 'edit' | 'delete'; object: string; count: number }[] = [];
/** The `where` each update of a deal reached the driver side of the middleware chain with, while `captureWhere` is on. */
const capturedWheres: unknown[] = [];
let captureWhere = false;

beforeAll(async () => {
  engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never,
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.predicate-write-floor-deferral',
    name: 'The platform ownership floor on a predicate write',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [
      SysRecordShare,
      SysUser,
      SysOrganization,
      SysMember,
      SysUserPosition,
      SysUserPermissionSet,
      {
        name: DEAL,
        label: 'Deal',
        sharingModel: 'public_read',
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          name: { name: 'name', type: 'text' },
          batch: { name: 'batch', type: 'text' },
          stage: { name: 'stage', type: 'text' },
          region: { name: 'region', type: 'text' },
          owner_id: { name: 'owner_id', type: 'text' },
          created_by: { name: 'created_by', type: 'text' },
          organization_id: { name: 'organization_id', type: 'text' },
        },
      },
      {
        name: MEMO,
        label: 'Memo',
        sharingModel: 'public_read',
        ownership: 'none',
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          name: { name: 'name', type: 'text' },
          batch: { name: 'batch', type: 'text' },
          created_by: { name: 'created_by', type: 'text' },
          organization_id: { name: 'organization_id', type: 'text' },
        },
      },
      {
        name: ORDER,
        label: 'Order',
        sharingModel: 'private',
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          name: { name: 'name', type: 'text' },
          owner_id: { name: 'owner_id', type: 'text' },
          created_by: { name: 'created_by', type: 'text' },
          organization_id: { name: 'organization_id', type: 'text' },
        },
      },
      lineObject(LINE, 'Order line'),
      lineObject(LINE_MASTER_READ, 'Order line, written with read on the order', {
        sharing: { controlledByParent: { writeRequiresMasterRead: true } },
      }),
      lineObject(LINE_OWNER_MAY_EDIT, 'Order line, edited by its owner', {
        sharing: { controlledByParent: { ownerMayEdit: true } },
      }),
      lineObject(LINE_OPTIONAL, 'Order line, order optional', {}, false),
      {
        ...lineObject(LINE_STAGED, 'Order line, with a stage'),
        fields: { ...lineObject(LINE_STAGED, '').fields, stage: { name: 'stage', type: 'text' } },
      },
    ],
  } as never);
  await engine.syncSchemas();
  await engine.insert('sys_user', [ALICE, BOB, CAROL, MANAGER, DAVE, NARROW, ERIN, WIDE_MANAGER, FRANK].map((id) => ({
    id, name: id, email: `${id}@pwf.test`,
  })), SYS);
  await engine.insert('sys_organization', [{ id: ORG, name: 'PWF', slug: 'pwf' }], SYS);
  // The two delegators of the on-behalf-of cases. A delegator's sets are
  // resolved from the store (its membership and its stored grants), never
  // from the request; the live callers' come from the request alone, so these
  // rows change nothing about CAROL as a caller. CAROL is an ordinary member
  // (the floor binds her) holding Modify All (so her sharing write scope is
  // the organization); ERIN is an admin holding Modify All (no floor).
  await engine.insert('sys_member', [
    { id: 'mem_carol', user_id: CAROL, organization_id: ORG, role: 'member' },
    { id: 'mem_erin', user_id: ERIN, organization_id: ORG, role: 'admin' },
    { id: 'mem_frank', user_id: FRANK, organization_id: ORG, role: 'member' },
  ], SYS);
  const grants = (engine as any).getDriver('sys_user_permission_set');
  for (const userId of [CAROL, ERIN]) {
    await grants.create('sys_user_permission_set', {
      id: `ups_${userId}`, user_id: userId, permission_set: MANAGER_SET.name, organization_id: ORG,
    });
  }
  await grants.create('sys_user_permission_set', {
    id: `ups_${FRANK}`, user_id: FRANK, permission_set: WIDENER_SET.name, organization_id: ORG,
  });

  let securityService: unknown;
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        type === 'permission' ? SETS.find((s) => s.name === name) ?? null : engine.getSchema(name) ?? null,
      list: async () => SETS,
    },
    get sharing() { return sharing; },
    // The isolated posture: Layer 0, the tenant wall, is composed onto every
    // write this file makes (the default `single` posture composes none).
    tenancy: { posture: 'isolated' },
  };
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: (name: string, svc: unknown) => { if (name === 'security') securityService = svc; },
    hook: () => undefined,
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  securityPlugin = plugin;
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  wireEngineSecuritySource(engine, () => plugin);
  sharing = new SharingService({ engine: engine as never, securityService: () => securityService as never });
  const service = sharing as any;
  const checkEdit = service.checkEdit.bind(service);
  const checkDelete = service.checkDelete.bind(service);
  service.checkEdit = (object: string, recordId: string, context: unknown) => {
    verdictCalls.push({ verb: 'edit', object, recordId });
    return checkEdit(object, recordId, context);
  };
  service.checkDelete = (object: string, recordId: string, context: unknown) => {
    verdictCalls.push({ verb: 'delete', object, recordId });
    return checkDelete(object, recordId, context);
  };
  // [#35934] The set form, recorded per id the same way, and per call.
  const checkEditMany = service.checkEditMany.bind(service);
  const checkDeleteMany = service.checkDeleteMany.bind(service);
  service.checkEditMany = (object: string, recordIds: string[], context: unknown) => {
    setFormCalls.push({ verb: 'edit', object, count: recordIds.length });
    for (const recordId of recordIds) verdictCalls.push({ verb: 'edit', object, recordId });
    return checkEditMany(object, recordIds, context);
  };
  service.checkDeleteMany = (object: string, recordIds: string[], context: unknown) => {
    setFormCalls.push({ verb: 'delete', object, count: recordIds.length });
    for (const recordId of recordIds) verdictCalls.push({ verb: 'delete', object, recordId });
    return checkDeleteMany(object, recordIds, context);
  };
  engine.registerMiddleware(buildSharingMiddleware(sharing, ctx.logger) as never, { object: '*' });
  // Registered last, so it runs after this plugin's and the sharing
  // middleware's composition: what it records is the predicate the write runs.
  engine.registerMiddleware((async (opCtx: any, next: () => Promise<unknown>) => {
    if (captureWhere && opCtx.object === DEAL && opCtx.operation === 'update' && opCtx.ast) {
      capturedWheres.push(JSON.parse(JSON.stringify(opCtx.ast.where ?? null)));
    }
    return next();
  }) as never, { object: '*' });
});

afterAll(async () => {
  try { await engine?.destroy(); } catch { /* noop */ }
});

type Ids = Record<Role, string>;

type Overrides = Partial<Record<Role, Record<string, unknown>>>;

/** A fresh copy of the matrix under one `batch`, with DAVE's shares on it. */
async function seedDeals(overrides: Overrides = {}): Promise<{ batch: string; ids: Ids }> {
  const batch = `batch_${++seq}`;
  const ids = Object.fromEntries(ROLES.map((role) => [role, `${batch}_${role}`])) as Ids;
  await engine.insert(DEAL, ROLES.map((role) => ({
    id: ids[role], name: 'as seeded', batch, stage: 'open', region: 'emea', organization_id: ORG, ...MATRIX[role],
    ...overrides[role],
  })), SYS);
  for (const role of SHARED_WITH_DAVE) {
    await engine.insert('sys_record_share', {
      object_name: DEAL, record_id: ids[role], recipient_type: 'user', recipient_id: DAVE,
      access_level: 'edit', source: 'manual', organization_id: ORG,
    }, SYS);
  }
  return { batch, ids };
}

const storedDeal = (id: string) =>
  engine.findOne(DEAL, { where: { id }, context: { isSystem: true } } as never) as Promise<Record<string, unknown> | null>;

/** Which rows of the matrix a write changed: renamed (update) or gone (delete). */
async function changedRows(object: string, ids: Ids, verb: 'update' | 'delete', roles: readonly Role[] = ROLES): Promise<Role[]> {
  const out: Role[] = [];
  for (const role of roles) {
    const row = (await engine.findOne(object, { where: { id: ids[role] }, context: { isSystem: true } } as never)) as
      | Record<string, unknown>
      | null;
    if (verb === 'delete' ? row == null : row?.name === 'written') out.push(role);
  }
  return out;
}

const predicateWrite = (object: string, verb: 'update' | 'delete', batch: string, caller: object): Promise<unknown> =>
  verb === 'update'
    ? engine.update(object, { name: 'written' }, { where: { batch }, multi: true, context: { ...caller } } as never)
    : engine.delete(object, { where: { batch }, multi: true, context: { ...caller } } as never);

/**
 * The ORACLE: a by-id write of each row, one at a time, on its own copy of the
 * matrix. A row is admitted when the write answers and the row changed; a
 * refusal must be the record-level denial or the read door's not-found, never
 * anything else.
 */
async function byIdAdmits(object: string, verb: 'update' | 'delete', ids: Ids, caller: object, roles: readonly Role[] = ROLES): Promise<Role[]> {
  const admitted: Role[] = [];
  for (const role of roles) {
    try {
      if (verb === 'update') {
        await engine.update(object, { name: 'written' }, { where: { id: ids[role] }, context: { ...caller } } as never);
      } else {
        await engine.delete(object, { where: { id: ids[role] }, context: { ...caller } } as never);
      }
    } catch (e: any) {
      const status = e?.statusCode ?? e?.status;
      expect([403, 404], `by-id ${verb} of ${role}: ${String(e?.message)}`).toContain(status);
      continue;
    }
    admitted.push(role);
  }
  // Admitted means the row really changed, not only that no error came back.
  expect(await changedRows(object, ids, verb, roles)).toEqual(admitted);
  return admitted;
}

/** The verdicts asked since `from` about the rows of one copy of the matrix, as `verb:role`, in matrix order. */
function verdictsAsked(from: number, ids: Ids): string[] {
  const roleOf = new Map(ROLES.map((role) => [ids[role], role] as const));
  return verdictCalls
    .slice(from)
    .filter((c) => c.object === DEAL && roleOf.has(c.recordId))
    .map((c) => `${c.verb}:${roleOf.get(c.recordId)}`)
    .sort();
}

/**
 * Predicate write on one copy, by-id writes on another; both must name
 * `expected`. Answers the verdicts the PREDICATE write asked, as `verb:role`.
 */
async function expectPredicateMatchesById(
  verb: 'update' | 'delete',
  caller: object,
  expected: readonly Role[],
  overrides: Overrides = {},
): Promise<string[]> {
  const predicateCopy = await seedDeals(overrides);
  const from = verdictCalls.length;
  await predicateWrite(DEAL, verb, predicateCopy.batch, caller);
  const asked = verdictsAsked(from, predicateCopy.ids);
  const byPredicate = await changedRows(DEAL, predicateCopy.ids, verb);

  const byIdCopy = await seedDeals(overrides);
  const byId = await byIdAdmits(DEAL, verb, byIdCopy.ids, caller);

  expect(byPredicate, 'the predicate write changes exactly the rows the by-id path admits').toEqual(byId);
  expect(byId, 'the by-id oracle answers the set this case expects').toEqual([...expected]);
  return asked;
}

/** A caller acting on behalf of `delegator` (ADR-0090 D10). */
const onBehalfOf = (caller: object, delegator: string) => ({ ...caller, onBehalfOf: { userId: delegator } });


describe('[#35802] a predicate write composes the platform ownership floor per row, as the by-id write does', () => {
  describe('(a) the owner who created some of what they own — ALICE', () => {
    it('predicate update: the rows she owns, created by her or not (r1, r2)', async () => {
      const asked = await expectPredicateMatchesById('update', memberOf(ALICE, REP_SET.name), ['r1', 'r2']);
      // The rows the floor already admits (r1 and r3, which she created) are
      // set aside: a verdict is asked only about the two it refuses.
      expect(asked).toEqual(['edit:r2', 'edit:r4']);
    });
    it('predicate delete: the rows she owns (r1, r2); r3, which she created and does not own, stays', async () => {
      const asked = await expectPredicateMatchesById('delete', memberOf(ALICE, REP_SET.name), ['r1', 'r2']);
      expect(asked).toEqual(['delete:r2', 'delete:r4']);
    });
  });

  describe('(b) the owner who created none of it — BOB', () => {
    it('predicate update: every row he owns (r3, r4)', async () => {
      await expectPredicateMatchesById('update', memberOf(BOB, REP_SET.name), ['r3', 'r4']);
    });
    it('predicate delete: every row he owns (r3, r4)', async () => {
      await expectPredicateMatchesById('delete', memberOf(BOB, REP_SET.name), ['r3', 'r4']);
    });
  });

  describe('(c) the creator who owns none of it — CAROL (no allow verdict on any row)', () => {
    it('predicate update: nothing — creating a row is not owning it', async () => {
      await expectPredicateMatchesById('update', memberOf(CAROL, REP_SET.name), []);
    });
    it('predicate delete: nothing', async () => {
      await expectPredicateMatchesById('delete', memberOf(CAROL, REP_SET.name), []);
    });
  });

  describe('(d) the Modify All manager — owns and created nothing', () => {
    it('predicate update: every row', async () => {
      await expectPredicateMatchesById('update', memberOf(MANAGER, MANAGER_SET.name), ['r1', 'r2', 'r3', 'r4']);
    });
    it('predicate delete: every row', async () => {
      await expectPredicateMatchesById('delete', memberOf(MANAGER, MANAGER_SET.name), ['r1', 'r2', 'r3', 'r4']);
    });
    it('an authored update policy still binds the rows whose floor is replaced (ADR-0066 ①)', async () => {
      // r1 and r4 are closed: the manager's own set admits updates of open
      // deals only, so Modify All replaces the PLATFORM floor and leaves the
      // authored policy standing — by id and by predicate alike.
      const asked = await expectPredicateMatchesById('update', memberOf(NARROW, NARROW_SET.name), ['r2', 'r3'], {
        r1: { stage: 'closed' },
        r4: { stage: 'closed' },
      });
      // Where an authored write-class policy remains once the floor is
      // replaced, replacing it admits no row the floor refused (policies
      // compose by OR, so such a row fails the authored policy too), and no
      // verdict is asked about r1 or r4. The open r2 and r3 the floored Layer
      // 1 admits are asked for their post-image alone: a Modify All holder's
      // by-id write whose floor its `allow` replaced is checked with its owner
      // term (ruling of record 7403226966, B). [#40216] And every matched row
      // is asked once more, with the bypass withheld, whether record access
      // alone admits it for the holder: here nothing does (the manager owns
      // none, holds no share and sits in no queue), so the rows stay r2, r3.
      expect(asked).toEqual(['edit:r1', 'edit:r2', 'edit:r2', 'edit:r3', 'edit:r3', 'edit:r4']);
    });
  });

  describe('the edit-share target — DAVE, shares on r2 and r3', () => {
    it('predicate update: the shared rows (r2, r3)', async () => {
      const asked = await expectPredicateMatchesById('update', memberOf(DAVE, REP_SET.name), ['r2', 'r3']);
      expect(asked).toEqual(['edit:r1', 'edit:r2', 'edit:r3', 'edit:r4']);
    });
    it('predicate delete: nothing — an edit share widens update, never delete (ADR-0111 D3)', async () => {
      const asked = await expectPredicateMatchesById('delete', memberOf(DAVE, REP_SET.name), []);
      // The verb reaches the verdict: a delete asks `checkDelete`, which no
      // share answers `allow`, and never `checkEdit`. (The rows alone cannot
      // show it: the sharing middleware's bulk delete scope is the owner set,
      // so r2 and r3 would stay even if the edit verdict were asked.)
      expect(asked).toEqual(['delete:r1', 'delete:r2', 'delete:r3', 'delete:r4']);
    });
  });

  describe('CONTROL: where record sharing abstains, the floor is the only row-level write gate and it stays', () => {
    async function seedMemos(): Promise<{ batch: string; ids: Ids }> {
      const batch = `memo_batch_${++seq}`;
      const ids = Object.fromEntries(ROLES.map((role) => [role, `${batch}_${role}`])) as Ids;
      await engine.insert(MEMO, ROLES.map((role) => ({
        id: ids[role], name: 'as seeded', batch, created_by: MATRIX[role].created_by, organization_id: ORG,
      })), SYS);
      return { batch, ids };
    }

    for (const verb of ['update', 'delete'] as const) {
      it(`predicate ${verb} by ALICE on an owner-less object: only the rows she created (r1, r3)`, async () => {
        const caller = memberOf(ALICE, REP_SET.name);
        const predicateCopy = await seedMemos();
        await predicateWrite(MEMO, verb, predicateCopy.batch, caller);
        const byPredicate = await changedRows(MEMO, predicateCopy.ids, verb);

        const byIdCopy = await seedMemos();
        const byId = await byIdAdmits(MEMO, verb, byIdCopy.ids, caller);

        expect(byPredicate).toEqual(byId);
        expect(byId).toEqual(['r1', 'r3']);
      });
    }
  });

  describe("a write on another user's behalf: the caller's own floor stays, the delegator's half is the delegator's own write, as by id (ADR-0090 D10)", () => {
    // CAROL, the delegator, is an ordinary member (the floor binds her) with
    // Modify All (her sharing write scope is the organization); ERIN is an
    // admin with Modify All, whom no floor binds. The caller here is another
    // PERSON holding the member baseline, which no OAuth ceiling carries, so
    // the caller's half keeps that floor. [#46791, ruling of record
    // 5578140650] CAROL's half asks what CAROL's own write is given: her
    // `allow` replaces her floor per row, asked once for each row it refuses.
    for (const verb of ['update', 'delete'] as const) {
      it(`BOB on behalf of CAROL, ${verb}: nothing — r4 (his, created by her) is refused by his own floor alone`, async () => {
        const asked = await expectPredicateMatchesById(verb, onBehalfOf(memberOf(BOB, REP_SET.name), CAROL), []);
        expect(asked).toEqual([`${verb === 'update' ? 'edit' : verb}:r1`, `${verb === 'update' ? 'edit' : verb}:r2`, `${verb === 'update' ? 'edit' : verb}:r3`]);
      });
    }
    it("ALICE on behalf of CAROL, update: r1 and r3, the rows ALICE created — CAROL's Modify All admits every row, ALICE's own floor holds back r2 and r4", async () => {
      const asked = await expectPredicateMatchesById('update', onBehalfOf(memberOf(ALICE, REP_SET.name), CAROL), ['r1', 'r3']);
      expect(asked).toEqual(['edit:r1', 'edit:r2', 'edit:r3']);
    });
    // The positive case. ERIN's Modify All is the depth her agent leg acts
    // at (ADR-0090 D10, ruled 2026-09-08: a ceiling that declares no depth
    // leaves the delegator's standing), so the sharing scope reaches every
    // row; ALICE's own floor is what holds back r2 and r4, which she did not
    // create. Acting for herself she writes r2 (she owns it).
    for (const verb of ['update', 'delete'] as const) {
      it(`ALICE on behalf of ERIN, ${verb}: r1 and r3, the rows she created — her own floor still holds back r2 and r4`, async () => {
        const asked = await expectPredicateMatchesById(verb, onBehalfOf(memberOf(ALICE, REP_SET.name), ERIN), ['r1', 'r3']);
        expect(asked).toEqual([]);
      });
    }
  });

  describe('the relief only ever adds rows', () => {
    it('an owner-creator under an authored widener still writes the closed row she created and owns; verdicts are asked for the post-image alone', async () => {
      // [#35917] The by-id write of r1 is admitted as well: replacing the
      // floor never takes it out of an OR an authored term stands in, so the
      // floor still admits r1, which she created, closed or not. By id, the
      // open r3 and r4 are written too: an authored row-write policy that
      // admits a row answers the sharing gate there. [#37535] And so they are
      // by predicate: the sharing middleware ORs the authored policies' own
      // scope into its bulk write scope (ruling record 7190344023, term (v)).
      const caller = memberOf(ALICE, WIDENER_SET.name);
      const overrides: Overrides = { r1: { stage: 'closed' } };
      const copy = await seedDeals(overrides);
      const from = verdictCalls.length;
      await predicateWrite(DEAL, 'update', copy.batch, caller);
      // Every row is admitted by the floored Layer 1, so none is added; each
      // is asked its by-id verdict for the check its new image is held to
      // (no stand-in where the `allow` replaces the floor, ruling of record
      // 7403226966, B), as its by-id write is.
      expect(verdictsAsked(from, copy.ids)).toEqual(['edit:r1', 'edit:r2', 'edit:r3', 'edit:r4']);
      expect(await changedRows(DEAL, copy.ids, 'update')).toEqual(['r1', 'r2', 'r3', 'r4']);

      const byIdCopy = await seedDeals(overrides);
      expect(await byIdAdmits(DEAL, 'update', byIdCopy.ids, caller)).toEqual(['r1', 'r2', 'r3', 'r4']);
    });
  });

  describe('S1, the declared narrowing: a newly matched row that fails a check-only policy refuses the whole update', () => {
    it('ALICE under a check-only EMEA policy, r2 in APAC: by id r1 is written and r2 refused; by predicate the write is refused whole', async () => {
      // Before this change the predicate write matched r1 alone (the floor)
      // and answered success with r1 written. r2 is now matched, because its
      // by-id write would replace the floor, and its new image fails the
      // check that by-id write is held to; a predicate update is refused whole
      // by the first image that fails.
      const caller = memberOf(ALICE, EMEA_CHECK_SET.name);
      const overrides: Overrides = { r2: { region: 'apac' } };
      const copy = await seedDeals(overrides);
      const refusal = (await predicateWrite(DEAL, 'update', copy.batch, caller).then(
        () => null,
        (e: unknown) => e,
      )) as { code?: unknown; statusCode?: unknown; status?: unknown } | null;
      expect(refusal, 'the predicate update is refused').not.toBeNull();
      expect(refusal?.code).toBe('PERMISSION_DENIED');
      expect(refusal?.statusCode ?? refusal?.status).toBe(403);
      expect(await changedRows(DEAL, copy.ids, 'update')).toEqual([]);

      const byIdCopy = await seedDeals(overrides);
      expect(await byIdAdmits(DEAL, 'update', byIdCopy.ids, caller)).toEqual(['r1']);
    });
  });

  describe('S5, the declared narrowing on delete: a newly matched row a beforeDelete hook refuses refuses the whole delete', () => {
    /** Ids the hook refuses; empty outside these cases, so the hook is inert for every other case in the file. */
    const refuseDeleteOf = new Set<string>();
    beforeAll(() => {
      engine.registerHook(
        'beforeDelete',
        async (ctx: any) => {
          if (refuseDeleteOf.has(String(ctx.input?.id))) {
            throw Object.assign(new Error('refused by the beforeDelete hook'), { status: 409 });
          }
        },
        { object: DEAL },
      );
    });

    const refusalOf = (p: Promise<unknown>) =>
      p.then(
        () => null,
        (e: unknown) => e,
      ) as Promise<{ statusCode?: unknown; status?: unknown; message?: unknown } | null>;

    it('ALICE: by id r1 is deleted and r2 refused; by predicate the delete is refused whole and r1 stays', async () => {
      // Before this change the predicate delete matched r1 alone (the floor)
      // and answered success with r1 deleted. r2 is now matched too, because
      // its by-id delete would replace the floor, and the hook refuses it, so
      // the whole delete is refused and nothing is deleted.
      const caller = memberOf(ALICE, REP_SET.name);
      const copy = await seedDeals();
      refuseDeleteOf.add(copy.ids.r2);
      try {
        const refusal = await refusalOf(predicateWrite(DEAL, 'delete', copy.batch, caller));
        expect(refusal, 'the predicate delete is refused').not.toBeNull();
        expect(refusal?.statusCode ?? refusal?.status).toBe(409);
        expect(await changedRows(DEAL, copy.ids, 'delete')).toEqual([]);

        const byIdCopy = await seedDeals();
        refuseDeleteOf.add(byIdCopy.ids.r2);
        expect(await refusalOf(engine.delete(DEAL, { where: { id: byIdCopy.ids.r1 }, context: { ...caller } } as never))).toBeNull();
        const r2ById = await refusalOf(engine.delete(DEAL, { where: { id: byIdCopy.ids.r2 }, context: { ...caller } } as never));
        expect(r2ById?.statusCode ?? r2ById?.status).toBe(409);
        expect(await changedRows(DEAL, byIdCopy.ids, 'delete')).toEqual(['r1']);
      } finally {
        refuseDeleteOf.clear();
      }
    });

    it('a Modify All holder: the predicate delete now matches all four rows and is refused whole by the hook on r2', async () => {
      // Before this change the manager's predicate delete matched no row (the
      // floor: they created none) and answered success with nothing deleted.
      const caller = memberOf(MANAGER, MANAGER_SET.name);
      const copy = await seedDeals();
      refuseDeleteOf.add(copy.ids.r2);
      try {
        const refusal = await refusalOf(predicateWrite(DEAL, 'delete', copy.batch, caller));
        expect(refusal, 'the predicate delete is refused').not.toBeNull();
        expect(refusal?.statusCode ?? refusal?.status).toBe(409);
        expect(await changedRows(DEAL, copy.ids, 'delete')).toEqual([]);
      } finally {
        refuseDeleteOf.clear();
      }
    });
  });

  it('a predicate write over more candidates than one verdict batch (25) asks about each row once and writes every one', async () => {
    const batch = `bulk_${++seq}`;
    const ids = Array.from({ length: 60 }, (_, i) => `${batch}_${String(i).padStart(2, '0')}`);
    await engine.insert(DEAL, ids.map((id) => ({
      id, name: 'as seeded', batch, stage: 'open', region: 'emea', organization_id: ORG, owner_id: BOB, created_by: CAROL,
    })), SYS);
    const from = verdictCalls.length;
    await predicateWrite(DEAL, 'update', batch, memberOf(BOB, REP_SET.name));
    const asked = verdictCalls.slice(from).filter((c) => c.object === DEAL && ids.includes(c.recordId));
    expect(asked.map((c) => `${c.verb}:${c.recordId}`).sort()).toEqual(ids.map((id) => `edit:${id}`));
    const rows = (await engine.find(DEAL, { where: { batch }, fields: ['id', 'name'], context: { isSystem: true } } as never)) as
      Array<{ id: string; name: string }>;
    expect(rows.filter((r) => r.name === 'written').map((r) => r.id).sort()).toEqual(ids);
  });

  it('[#35934] those 60 candidates are asked in ONE set-form call, not one verdict per row', async () => {
    const batch = `bulk_set_${++seq}`;
    const ids = Array.from({ length: 60 }, (_, i) => `${batch}_${String(i).padStart(2, '0')}`);
    await engine.insert(DEAL, ids.map((id) => ({
      id, name: 'as seeded', batch, stage: 'open', region: 'emea', organization_id: ORG, owner_id: BOB, created_by: CAROL,
    })), SYS);
    const fromSet = setFormCalls.length;
    const from = verdictCalls.length;
    await predicateWrite(DEAL, 'update', batch, memberOf(BOB, REP_SET.name));
    expect(setFormCalls.slice(fromSet)).toEqual([{ verb: 'edit', object: DEAL, count: 60 }]);
    expect(verdictCalls.slice(from).filter((c) => c.object === DEAL)).toHaveLength(60);
  });

  it('the tenant wall (Layer 0) is composed back around the relieved Layer 1', async () => {
    const { batch, ids } = await seedDeals();
    capturedWheres.length = 0;
    captureWhere = true;
    try {
      await predicateWrite(DEAL, 'update', batch, memberOf(BOB, REP_SET.name));
    } finally {
      captureWhere = false;
    }
    // The relief ran (BOB created neither row he owns) ...
    expect(await changedRows(DEAL, ids, 'update')).toEqual(['r3', 'r4']);
    // ... and the predicate the write ran with still names the organization.
    expect(capturedWheres).toHaveLength(1);
    expect(JSON.stringify(capturedWheres[0])).toContain(JSON.stringify(ORG));
  });

  it('idsOfReadableScope keeps every scalar row-address kind, bigint included, and nothing else', () => {
    expect(idsOfReadableScope({ id: { $in: ['a', 2, 3n, null, undefined, true, { $eq: 'x' }] } })).toEqual(['a', 2, 3n]);
    expect(idsOfReadableScope({ id: 'a' })).toEqual([]);
    expect(idsOfReadableScope({})).toEqual([]);
  });

  it('the matched rows are written once each, and a row outside the predicate is never touched', async () => {
    const inside = await seedDeals();
    const outside = await seedDeals();
    await predicateWrite(DEAL, 'update', inside.batch, memberOf(MANAGER, MANAGER_SET.name));
    expect(await changedRows(DEAL, inside.ids, 'update')).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(await changedRows(DEAL, outside.ids, 'update')).toEqual([]);
    expect((await storedDeal(inside.ids.r4))?.owner_id).toBe(BOB);
  });
});

describe('[#35917] beside an authored widener, the by-id write keeps the floor as a term of the OR, as the predicate write does', () => {
  // The by-id composition (step 2.7) used to take the platform floor OUT of
  // Layer 1 on a sharing `allow`. Layer 1 is an OR of permissive policies, so
  // beside an authored widener that left the widener as the only term, and a
  // row the floor alone admitted (the caller's own closed deal) was refused by
  // id, while the predicate write, which keeps the floor beside an authored
  // term ({@link predicateWriteFloorRelief}), wrote it. Replacing the floor now
  // drops it only where it is the OR's last term; beside an authored term it
  // stays, so the replacement adds rows and never takes one away.
  //
  // The matrix keeps closed every row the caller neither owns nor holds a
  // share on, so these cases measure the floor's term alone: an OPEN such row
  // is admitted through the authored-policy lift of the sharing refusal, by id
  // and (since #37535) by predicate, and the #37535 matrix below measures
  // that. Each case names its expected set and compares the two paths row for
  // row, as the #35802 cases do.
  const ALL_CLOSED: Overrides = {
    r1: { stage: 'closed' }, r2: { stage: 'closed' }, r3: { stage: 'closed' }, r4: { stage: 'closed' },
  };

  describe('the owner-creator, ALICE, under the wideners', () => {
    // [ruling of record 7288570890 (C)] On delete the owner half of the OR
    // term admits r2 as well: she owns it, CAROL created it. [ruling of record
    // 7403226966 (B)] On update the whole update `allow` admits it too.
    for (const [verb, expected] of [['update', ['r1', 'r2']], ['delete', ['r1', 'r2']]] as const) {
      it(`by-id ${verb} of her own closed rows is admitted (${expected.join(', ')}), and the predicate ${verb} agrees row for row`, async () => {
        await expectPredicateMatchesById(verb, memberOf(ALICE, WIDENER_SET.name), expected, ALL_CLOSED);
      });
    }
    for (const verb of ['update', 'delete'] as const) {
      it(`${verb}: her own closed r1 by the floor, the open r2 she owns by the widener`, async () => {
        await expectPredicateMatchesById(verb, memberOf(ALICE, WIDENER_SET.name), ['r1', 'r2'], {
          ...ALL_CLOSED, r2: { stage: 'open' },
        });
      });
    }
  });

  describe('the rest of the #35802 matrix under the wideners, every row closed', () => {
    // [ruling of record 7288570890 (C)] BOB owns r3 and r4 and created
    // neither: ownership admits his delete of both beside the widener, by id
    // and by predicate alike; [ruling of record 7403226966 (B)] his update too.
    for (const [verb, expected] of [['update', ['r3', 'r4']], ['delete', ['r3', 'r4']]] as const) {
      it(`BOB (owner, created none), ${verb}: ${expected.length ? expected.join(', ') : 'nothing'}`, async () => {
        await expectPredicateMatchesById(verb, memberOf(BOB, WIDENER_SET.name), expected, ALL_CLOSED);
      });
    }
    for (const verb of ['update', 'delete'] as const) {
      it(`CAROL (created r2 and r4, owns none), ${verb}: nothing — the floor admits them, record sharing does not`, async () => {
        await expectPredicateMatchesById(verb, memberOf(CAROL, WIDENER_SET.name), [], ALL_CLOSED);
      });
      it(`the Modify All holder under the wideners, ${verb}: nothing, unchanged (ADR-0066 ①)`, async () => {
        await expectPredicateMatchesById(verb, memberOf(WIDE_MANAGER, MODIFY_ALL_WIDENER_SET.name), [], ALL_CLOSED);
      });
    }
    // [ruling of record 7403226966 (B)] The `edit` share admits the update
    // beside the widener, as without it; it earns no delete (ADR-0111 D3).
    for (const [verb, expected] of [['update', ['r2', 'r3']], ['delete', []]] as const) {
      it(`the edit-share target DAVE under the wideners, ${verb}: ${expected.length ? expected.join(', ') : 'nothing'}, the shared rows closed`, async () => {
        await expectPredicateMatchesById(verb, memberOf(DAVE, WIDENER_SET.name), expected, ALL_CLOSED);
      });
    }
    it('the Modify All holder still writes only the open rows the widener admits (r2, r3), unchanged', async () => {
      await expectPredicateMatchesById('update', memberOf(WIDE_MANAGER, MODIFY_ALL_WIDENER_SET.name), ['r2', 'r3'], {
        r1: { stage: 'closed' }, r4: { stage: 'closed' },
      });
    });
    it('the Modify All holder writes a closed row they created: the floor admits it, by id as by predicate', async () => {
      await expectPredicateMatchesById('update', memberOf(WIDE_MANAGER, MODIFY_ALL_WIDENER_SET.name), ['r1'], {
        ...ALL_CLOSED, r1: { stage: 'closed', created_by: WIDE_MANAGER },
      });
    });
    it('the edit-share target updates the open row shared with him (r2), and the closed one (r3) by the share (ruling 7403226966 B)', async () => {
      await expectPredicateMatchesById('update', memberOf(DAVE, WIDENER_SET.name), ['r2', 'r3'], {
        ...ALL_CLOSED, r2: { stage: 'open' },
      });
    });
    // The verb boundary beside the floor term: an `edit` share earns `allow`
    // on an update, so the floor stays beside the widener and admits the
    // closed row the share holder created; on a delete the share earns no
    // `allow`, and the sharing gate refuses it (ADR-0111 D3).
    it('the edit-share target who created the closed shared r2: the update is admitted, and r3 by the share (ruling 7403226966 B)', async () => {
      await expectPredicateMatchesById('update', memberOf(DAVE, WIDENER_SET.name), ['r2', 'r3'], {
        ...ALL_CLOSED, r2: { stage: 'closed', created_by: DAVE },
      });
    });
    it('the edit-share target who created the closed shared r2: the delete is still refused', async () => {
      await expectPredicateMatchesById('delete', memberOf(DAVE, WIDENER_SET.name), [], {
        ...ALL_CLOSED, r2: { stage: 'closed', created_by: DAVE },
      });
    });
  });

  describe('CONTROLS', () => {
    it('a restriction the author wrote still refuses the owner-creator: her closed r1 moved out of EMEA is refused, in EMEA it is written', async () => {
      const caller = memberOf(ALICE, WIDENER_EMEA_CHECK_SET.name);
      const apac = await seedDeals({ r1: { stage: 'closed', region: 'apac' } });
      const refusal = (await engine
        .update(DEAL, { name: 'written' }, { where: { id: apac.ids.r1 }, context: { ...caller } } as never)
        .then(() => null, (e: unknown) => e)) as { code?: unknown; statusCode?: unknown; status?: unknown } | null;
      expect(refusal, 'the update is refused').not.toBeNull();
      expect(refusal?.code).toBe('PERMISSION_DENIED');
      expect(refusal?.statusCode ?? refusal?.status).toBe(403);
      expect(await changedRows(DEAL, apac.ids, 'update', ['r1'])).toEqual([]);

      const emea = await seedDeals({ r1: { stage: 'closed' } });
      expect(await byIdAdmits(DEAL, 'update', emea.ids, caller, ['r1'])).toEqual(['r1']);
    });

    // r1 sits in another organization and stays refused; r2, which she owns in
    // hers, is admitted by the update `allow` (ruling of record 7403226966 (B)).
    it('the tenant wall still refuses the owner-creator her own closed row in another organization', async () => {
      await expectPredicateMatchesById('update', memberOf(ALICE, WIDENER_SET.name), ['r2'], {
        ...ALL_CLOSED, r1: { stage: 'closed', organization_id: 'org_other' },
      });
    });

    describe('where record sharing abstains (no owner field), the floor stays beside the wideners', () => {
      async function seedMemos(): Promise<{ batch: string; ids: Ids }> {
        const batch = `memo_widener_batch_${++seq}`;
        const ids = Object.fromEntries(ROLES.map((role) => [role, `${batch}_${role}`])) as Ids;
        await engine.insert(MEMO, ROLES.map((role) => ({
          id: ids[role], name: 'as seeded', batch, created_by: MATRIX[role].created_by, organization_id: ORG,
        })), SYS);
        return { batch, ids };
      }
      for (const verb of ['update', 'delete'] as const) {
        it(`ALICE, ${verb}: the rows she created (r1, r3); r2 and r4, which she did not, are refused`, async () => {
          const caller = memberOf(ALICE, MEMO_WIDENER_SET.name);
          const predicateCopy = await seedMemos();
          await predicateWrite(MEMO, verb, predicateCopy.batch, caller);
          const byPredicate = await changedRows(MEMO, predicateCopy.ids, verb);
          const byIdCopy = await seedMemos();
          const byId = await byIdAdmits(MEMO, verb, byIdCopy.ids, caller);
          expect(byPredicate).toEqual(byId);
          expect(byId).toEqual(['r1', 'r3']);
        });
      }
    });
  });

  it('security/explain answers the verdict the write gets: the owner-creator may update and delete her closed r1', async () => {
    const caller = memberOf(ALICE, WIDENER_SET.name);
    const { ids } = await seedDeals(ALL_CLOSED);
    for (const operation of ['update', 'delete'] as const) {
      const decision = (await securityPlugin.explainAccessForCaller(
        { object: DEAL, operation, recordId: ids.r1 } as never,
        { ...caller } as never,
      )) as { record?: { visible?: boolean } };
      expect(decision.record?.visible, `explain ${operation} of r1`).toBe(true);
      const other = (await securityPlugin.explainAccessForCaller(
        { object: DEAL, operation, recordId: ids.r4 } as never,
        { ...caller } as never,
      )) as { record?: { visible?: boolean } };
      expect(other.record?.visible, `explain ${operation} of r4`).toBe(false);
    }
  });
});

describe('[#37535] a predicate write honours an app-authored update / delete policy, as the by-id write does', () => {
  // Ruling record 7190344023 (2a). By id, a row an APP-AUTHORED `using` policy
  // admits is written although the caller neither owns it nor holds a share on
  // it: the sharing gate defers to `checkAuthoredRowWrite`. The predicate write
  // now reaches the same rows: the sharing middleware ORs the authored
  // policies' own scope (`getAuthoredRowWriteFilter`, floor taken out, tenant
  // wall kept) into its bulk write scope, verb for verb; this plugin's own
  // layers are untouched and still decide. Every case is the #35802
  // comparison: the rows the predicate write changes, the rows the by-id
  // write of each admits, and the set the case names.
  describe('the authored policy widens the predicate write to the rows it admits', () => {
    for (const verb of ['update', 'delete'] as const) {
      it(`ALICE under the wideners, ${verb}, every deal open: r1 to r4 — r3 and r4 by the policy alone`, async () => {
        await expectPredicateMatchesById(verb, memberOf(ALICE, WIDENER_SET.name), ['r1', 'r2', 'r3', 'r4']);
      });
    }
    it('BOB under the wideners, update, r1 closed: r3 and r4 (his) and the open r2 — not the closed r1', async () => {
      await expectPredicateMatchesById('update', memberOf(BOB, WIDENER_SET.name), ['r2', 'r3', 'r4'], {
        r1: { stage: 'closed' },
      });
    });
    it('CAROL (owns nothing) under the wideners, delete, r2 closed: the open r1, r3 and r4 — not r2, which she created', async () => {
      await expectPredicateMatchesById('delete', memberOf(CAROL, WIDENER_SET.name), ['r1', 'r3', 'r4'], {
        r2: { stage: 'closed' },
      });
    });
    it('the tenant wall stays in the authored scope: an open deal in another organization is not written', async () => {
      await expectPredicateMatchesById('update', memberOf(ALICE, WIDENER_SET.name), ['r1', 'r2', 'r3'], {
        r4: { organization_id: 'org_other' },
      });
    });
  });

  describe('verb for verb', () => {
    it('an update policy widens update (r1 to r4) and not delete (r1, r2)', async () => {
      await expectPredicateMatchesById('update', memberOf(ALICE, UPDATE_WIDENER_SET.name), ['r1', 'r2', 'r3', 'r4']);
      await expectPredicateMatchesById('delete', memberOf(ALICE, UPDATE_WIDENER_SET.name), ['r1', 'r2']);
    });
    it('a delete policy widens delete (r1 to r4) and not update (r1, r2)', async () => {
      await expectPredicateMatchesById('delete', memberOf(ALICE, DELETE_WIDENER_SET.name), ['r1', 'r2', 'r3', 'r4']);
      await expectPredicateMatchesById('update', memberOf(ALICE, DELETE_WIDENER_SET.name), ['r1', 'r2']);
    });
  });

  describe('CONTROLS: nothing is widened', () => {
    for (const verb of ['update', 'delete'] as const) {
      it(`a caller who holds no authored policy, ${verb}: ALICE r1 and r2, CAROL nothing — the scope answers none`, async () => {
        await expectPredicateMatchesById(verb, memberOf(ALICE, REP_SET.name), ['r1', 'r2']);
        await expectPredicateMatchesById(verb, memberOf(CAROL, REP_SET.name), []);
        expect(await securityPlugin.getAuthoredRowWriteFilter(DEAL, verb, memberOf(ALICE, REP_SET.name))).toBeUndefined();
      });
    }
    it('a check-only policy declares no rows: ALICE r1 and r2, and the scope answers none', async () => {
      await expectPredicateMatchesById('update', memberOf(ALICE, EMEA_CHECK_SET.name), ['r1', 'r2']);
      expect(await securityPlugin.getAuthoredRowWriteFilter(DEAL, 'update', memberOf(ALICE, EMEA_CHECK_SET.name))).toBeUndefined();
    });
    // Both principals hold the wideners, so each one's own row-level layer
    // admits every open deal; ALICE owns r1 and r2, FRANK nothing. By id,
    // sharing refuses every row for one principal or the other and the
    // authored-policy deferral abstains on a delegated write. Were the
    // authored scope ORed in here, the predicate write would change r1 to r4.
    for (const verb of ['update', 'delete'] as const) {
      it(`a delegated write, ${verb}: ALICE on behalf of FRANK, both under the wideners, writes nothing, as by id, and the scope is never asked`, async () => {
        const spy = vi.spyOn(securityPlugin, 'getAuthoredRowWriteFilter');
        try {
          const caller = onBehalfOf(memberOf(ALICE, WIDENER_SET.name), FRANK);
          await expectPredicateMatchesById(verb, caller, []);
          expect(spy, 'the by-id probe abstains on a delegated write, and the bulk scope is not asked').not.toHaveBeenCalled();
        } finally {
          spy.mockRestore();
        }
      });
    }
  });

  describe("an absent or failing member leaves today's scope", () => {
    /** The predicate update by ALICE under the wideners, every deal open, with the security service the sharing service sees replaced. */
    async function predicateUpdateWithService(replace: (svc: Record<string, unknown>) => Record<string, unknown>): Promise<Role[]> {
      const service = sharing as any;
      const kept = service.securityService;
      service.securityService = () => replace({ ...kept() });
      try {
        const copy = await seedDeals();
        await predicateWrite(DEAL, 'update', copy.batch, memberOf(ALICE, WIDENER_SET.name));
        return await changedRows(DEAL, copy.ids, 'update');
      } finally {
        service.securityService = kept;
      }
    }
    it('a security service without the member: the sharing scope alone (r1, r2)', async () => {
      expect(await predicateUpdateWithService((svc) => ({ ...svc, getAuthoredRowWriteFilter: undefined }))).toEqual(['r1', 'r2']);
    });
    it('a member that rejects: the sharing scope alone (r1, r2), and the write still answers', async () => {
      expect(await predicateUpdateWithService((svc) => ({
        ...svc,
        getAuthoredRowWriteFilter: async () => { throw new Error('authored scope unavailable'); },
      }))).toEqual(['r1', 'r2']);
    });
    it('an internal failure answers none, never a throw', async () => {
      const spy = vi.spyOn(securityPlugin as any, 'computeLayeredRlsFilter').mockRejectedValueOnce(new Error('compile failed'));
      try {
        expect(await securityPlugin.getAuthoredRowWriteFilter(DEAL, 'update', memberOf(ALICE, WIDENER_SET.name))).toBeUndefined();
      } finally {
        spy.mockRestore();
      }
    });
  });

  it('one answer: a row matches the scope iff checkAuthoredRowWrite admits it, for both verbs', async () => {
    const caller = memberOf(ALICE, WIDENER_SET.name);
    const { batch, ids } = await seedDeals({ r1: { stage: 'closed' }, r3: { organization_id: 'org_other' } });
    for (const verb of ['update', 'delete'] as const) {
      const scope = await securityPlugin.getAuthoredRowWriteFilter(DEAL, verb, caller);
      expect(scope, `the ${verb} scope`).toBeDefined();
      const matched = (await engine.find(DEAL, { where: { $and: [{ batch }, scope] }, fields: ['id'], context: { isSystem: true } } as never)) as { id: string }[];
      const byScope = ROLES.filter((role) => matched.some((row) => row.id === ids[role]));
      const byVerdict: Role[] = [];
      for (const role of ROLES) {
        if ((await securityPlugin.checkAuthoredRowWrite(DEAL, ids[role], verb, caller)) === 'admit') byVerdict.push(role);
      }
      expect(byScope, `${verb}: the scope and the verdict name the same rows`).toEqual(byVerdict);
      expect(byScope).toEqual(['r2', 'r4']);
    }
  });
});

describe('[#35934] a sharing service without the set form keeps the per-row path, with the same answers', () => {
  // The set form is optional on `ISharingService`: plugin-security
  // feature-detects `checkEditMany` / `checkDeleteMany` and asks
  // `checkEdit` / `checkDelete` once per row where they are absent. Each case
  // runs the #35802 comparison twice, with and without the set form, and
  // holds both to the same rows written and the same rows asked about.
  async function withoutSetForm<T>(run: () => Promise<T>): Promise<T> {
    const service = sharing as any;
    const kept = { checkEditMany: service.checkEditMany, checkDeleteMany: service.checkDeleteMany };
    service.checkEditMany = undefined;
    service.checkDeleteMany = undefined;
    try {
      return await run();
    } finally {
      Object.assign(service, kept);
    }
  }

  const CASES: [string, object, readonly Role[], readonly Role[]][] = [
    ['ALICE, the owner-creator', memberOf(ALICE, REP_SET.name), ['r1', 'r2'], ['r1', 'r2']],
    ['BOB, the non-creator owner', memberOf(BOB, REP_SET.name), ['r3', 'r4'], ['r3', 'r4']],
    ['CAROL, the creator who owns nothing', memberOf(CAROL, REP_SET.name), [], []],
    ['the Modify All manager', memberOf(MANAGER, MANAGER_SET.name), ['r1', 'r2', 'r3', 'r4'], ['r1', 'r2', 'r3', 'r4']],
    ['DAVE, the edit-share target', memberOf(DAVE, REP_SET.name), ['r2', 'r3'], []],
    ['BOB on behalf of CAROL (delegated)', onBehalfOf(memberOf(BOB, REP_SET.name), CAROL), [], []],
    ['ALICE on behalf of ERIN (delegated)', onBehalfOf(memberOf(ALICE, REP_SET.name), ERIN), ['r1', 'r3'], ['r1', 'r3']],
  ];
  for (const [name, caller, updates, deletes] of CASES) {
    for (const verb of ['update', 'delete'] as const) {
      it(`${name}, ${verb}: the same rows, asked about row by row`, async () => {
        const expected = verb === 'update' ? updates : deletes;
        const fromSet = setFormCalls.length;
        const askedWithSet = await expectPredicateMatchesById(verb, caller, expected);
        const usedSet = setFormCalls.length > fromSet;

        const fromSetAgain = setFormCalls.length;
        const askedPerRow = await withoutSetForm(() => expectPredicateMatchesById(verb, caller, expected));
        expect(setFormCalls.length, 'no set-form call where the service serves none').toBe(fromSetAgain);
        expect(askedPerRow, 'the per-row path asks about the rows the set form asked about').toEqual(askedWithSet);
        // A predicate write that asks anything at all asks it as one set where it can.
        expect(usedSet).toBe(askedWithSet.length > 0);
      });
    }
  }
});

describe('[#35802] predicateWriteFloorDropIds: the by-id floor decision, asked per row', () => {
  // A double of the by-id decision that answers like a write authority with an
  // `edit` share on every row: the floor is replaced for an update, never for
  // a delete. It records what it was asked, as `verb:id:delegated`.
  const shareHolder = (log: string[]) => ({
    resolvePreImageFloorDrop: async (op: string, _object: string, id: string, _ctx: unknown, _sets: unknown, delegated: boolean) => {
      log.push(`${op}:${id}:${delegated}`);
      return op === 'update';
    },
  });

  it('asks the verb it is handed, about each row, and answers the rows whose floor that verb replaces', async () => {
    const log: string[] = [];
    expect(await predicateWriteFloorDropIds.call(shareHolder(log) as never, 'update', DEAL, ['a', 'b'], {}, [], false)).toEqual(['a', 'b']);
    expect(await predicateWriteFloorDropIds.call(shareHolder(log) as never, 'delete', DEAL, ['a', 'b'], {}, [], false)).toEqual([]);
    expect(log).toEqual(['update:a:false', 'update:b:false', 'delete:a:false', 'delete:b:false']);
  });

  it('asks nothing for a delegated write', async () => {
    const log: string[] = [];
    expect(await predicateWriteFloorDropIds.call(shareHolder(log) as never, 'update', DEAL, ['a', 'b'], {}, [], true)).toEqual([]);
    expect(log).toEqual([]);
  });

  it('asks about every candidate exactly once, at most 25 at a time, and keeps each id as it came', async () => {
    let inFlight = 0;
    let peak = 0;
    const asked: string[] = [];
    const host = {
      resolvePreImageFloorDrop: async (_op: string, _object: string, id: string) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        asked.push(id);
        await new Promise((resolve) => setTimeout(resolve, 0));
        inFlight -= 1;
        return Number(id) % 2 === 0;
      },
    };
    const ids = Array.from({ length: 60 }, (_, i) => i);
    const dropped = await predicateWriteFloorDropIds.call(host as never, 'update', DEAL, ids, {}, [], false);
    expect(asked).toEqual(ids.map(String));
    expect(dropped).toEqual(ids.filter((i) => i % 2 === 0));
    expect(peak).toBe(25);
  });
});

describe('[#35934] predicateWriteFloorDropIds through the set form: one call, normalised, fail-closed', () => {
  // A host whose floor test is the plugin's own (the platform floor binds an
  // ordinary member) and whose kernel `sharing` service is a double.
  const hostWith = (sharingDouble: Record<string, unknown>, errors: unknown[] = []) => ({
    collectRLSPolicies: (...a: unknown[]) => (securityPlugin as any).collectRLSPolicies(...a),
    logger: { error: (...a: unknown[]) => errors.push(a), warn: () => undefined },
    resolveKernelService: (name: string) => (name === 'sharing' ? sharingDouble : undefined),
    resolvePermissionSetsForContext: async () => [MEMBER_DEFAULT, REP_SET],
    resolveWriteScopeForSharing: async () => 'own',
    resolvePreImageFloorDrop: async () => {
      throw new Error('the per-row decision is not asked where the set form is served');
    },
  });
  const caller = memberOf(ALICE, REP_SET.name);
  const sets = [MEMBER_DEFAULT, REP_SET];

  it('asks the verb it is handed once, with every id as a string, and drops exactly the allowed rows', async () => {
    const asked: unknown[] = [];
    const host = hostWith({
      checkEditMany: async (object: string, ids: string[], ctx: any) => {
        asked.push(['edit', object, ids, ctx.__writeScope]);
        return ids.map((id) => (id === '2' ? 'deny' : id === '3' ? 'abstain' : 'allow'));
      },
      checkDeleteMany: async (object: string, ids: string[]) => {
        asked.push(['delete', object, ids]);
        return ids.map(() => 'deny');
      },
    });
    expect(await predicateWriteFloorDropIds.call(host as never, 'update', DEAL, [1, 2, 3, 4n], caller, sets, false)).toEqual([1, 4n]);
    expect(await predicateWriteFloorDropIds.call(host as never, 'delete', DEAL, ['a'], caller, sets, false)).toEqual([]);
    expect(asked).toEqual([['edit', DEAL, ['1', '2', '3', '4'], 'own'], ['delete', DEAL, ['a']]]);
  });

  it('an answer that is not a verdict is no allow, and a probe that throws or answers the wrong length denies every row, logged once', async () => {
    const strange = hostWith({ checkEditMany: async (_o: string, ids: string[]) => ids.map(() => true) });
    expect(await predicateWriteFloorDropIds.call(strange as never, 'update', DEAL, ['a', 'b'], caller, sets, false)).toEqual([]);
    for (const answer of [async () => { throw new Error('sharing store down'); }, async () => ['allow']]) {
      const errors: unknown[] = [];
      const host = hostWith({ checkEditMany: answer }, errors);
      expect(await predicateWriteFloorDropIds.call(host as never, 'update', DEAL, ['a', 'b'], caller, sets, false)).toEqual([]);
      expect(errors).toHaveLength(1);
    }
  });

  it('a delegated write asks nothing, and a write the floor does not bind asks nothing', async () => {
    let asked = 0;
    const host = hostWith({ checkEditMany: async (_o: string, ids: string[]) => { asked += 1; return ids.map(() => 'allow'); } });
    expect(await predicateWriteFloorDropIds.call(host as never, 'update', DEAL, ['a'], caller, sets, true)).toEqual([]);
    const admin = { ...caller, positions: ['org_admin'] };
    expect(await predicateWriteFloorDropIds.call(host as never, 'update', DEAL, ['a'], admin, sets, false)).toEqual([]);
    expect(asked).toBe(0);
  });
});

// [#35802 · ruling record 7073030861] The other half of the card: its own
// repro object, a `controlled_by_parent` detail.
//
// Record sharing abstains on such a detail (its access derives from the
// master), so the composition above never replaces its floor. The by-id write
// hands the floor to ADR-0055's master gate instead (step 2.8): a caller who
// may edit the master writes every detail row under it, whoever created the
// row. The gate judges a predicate write too, every master of the rows it
// selects, and refuses the write whole on the first the caller may not write
// under; yet the floor stayed on that path, so the master's owner changed only
// the rows they had created and a Modify All holder changed none.
//
// Ruled: once the gate has passed every master a non-delegated addressed
// predicate write reaches, the floor is handed to it there as well. The pins
// are the same comparison as above, row for row against the by-id write, on
//
//   pwf_order                the master: `private`, owned by ALICE. DAVE holds
//                            an `edit` share on it; BOB and CAROL a `read` share.
//   pwf_line                 the detail, master required.
//   pwf_line_master_read     … declaring `writeRequiresMasterRead`.
//   pwf_line_owner_may_edit  … declaring `ownerMayEdit`.
//   pwf_line_optional        … its master optional.
//
// Each copy of the matrix hangs under a fresh order; a second order of BOB's,
// which ALICE reads through a share and may not edit, is there for the rows a
// case moves under it.
describe('[#35802] a predicate write of a controlled_by_parent detail writes the rows its by-id writes do', () => {
  type LineSeed = {
    /** Rows that hang under BOB's order, which ALICE can read and may not edit. */
    underOtherOrder?: readonly Role[];
    /** Rows that name no order (the optional-master detail only). */
    noOrder?: readonly Role[];
    /** Per-row column values beside the matrix's (the staged detail's `stage`). */
    overrides?: Overrides;
  };

  async function seedLines(object: LineObject, seed: LineSeed = {}): Promise<{ batch: string; ids: Ids }> {
    const batch = `line_batch_${++seq}`;
    const order = `${batch}_order`;
    const otherOrder = `${batch}_other_order`;
    await engine.insert(ORDER, [
      { id: order, name: 'order', owner_id: ALICE, created_by: ALICE, organization_id: ORG },
      { id: otherOrder, name: 'other order', owner_id: BOB, created_by: BOB, organization_id: ORG },
    ], SYS);
    const shares: Array<[record: string, recipient: string, level: 'read' | 'edit']> = [
      [order, DAVE, 'edit'],
      [order, BOB, 'read'],
      [order, CAROL, 'read'],
      [otherOrder, ALICE, 'read'],
    ];
    for (const [recordId, recipient, level] of shares) {
      await engine.insert('sys_record_share', {
        object_name: ORDER, record_id: recordId, recipient_type: 'user', recipient_id: recipient,
        access_level: level, source: 'manual', organization_id: ORG,
      }, SYS);
    }
    const ids = Object.fromEntries(ROLES.map((role) => [role, `${batch}_${role}`])) as Ids;
    await engine.insert(object, ROLES.map((role) => ({
      id: ids[role],
      name: 'as seeded',
      batch,
      order: seed.noOrder?.includes(role) ? null : seed.underOtherOrder?.includes(role) ? otherOrder : order,
      organization_id: ORG,
      ...MATRIX[role],
      ...seed.overrides?.[role],
    })), SYS);
    return { batch, ids };
  }

  /** Predicate write on one copy, by-id writes on another; both must name `expected`. */
  async function expectLinesMatchById(
    object: LineObject,
    verb: 'update' | 'delete',
    caller: object,
    expected: readonly Role[],
    seed: LineSeed = {},
  ): Promise<void> {
    const predicateCopy = await seedLines(object, seed);
    await predicateWrite(object, verb, predicateCopy.batch, caller);
    const byPredicate = await changedRows(object, predicateCopy.ids, verb);

    const byIdCopy = await seedLines(object, seed);
    const byId = await byIdAdmits(object, verb, byIdCopy.ids, caller);

    expect(byPredicate, 'the predicate write changes exactly the rows the by-id path admits').toEqual(byId);
    expect(byId, 'the by-id oracle answers the set this case expects').toEqual([...expected]);
  }

  type Refusal = { code?: unknown; statusCode?: unknown; status?: unknown } | null;
  const refusalOf = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e) as Promise<Refusal>;

  /** The predicate write is refused by the master gate and changes no row; the by-id writes admit `byIdExpected`. */
  async function expectRefusedWhole(
    object: LineObject,
    verb: 'update' | 'delete',
    caller: object,
    byIdExpected: readonly Role[],
    seed: LineSeed = {},
  ): Promise<void> {
    const copy = await seedLines(object, seed);
    const refusal = await refusalOf(predicateWrite(object, verb, copy.batch, caller));
    expect(refusal, 'the predicate write is refused').not.toBeNull();
    expect(refusal?.code).toBe('PERMISSION_DENIED');
    expect(refusal?.statusCode ?? refusal?.status).toBe(403);
    expect(await changedRows(object, copy.ids, verb), 'nothing was written').toEqual([]);

    const byIdCopy = await seedLines(object, seed);
    expect(await byIdAdmits(object, verb, byIdCopy.ids, caller)).toEqual([...byIdExpected]);
  }

  const ALL: readonly Role[] = ['r1', 'r2', 'r3', 'r4'];

  for (const verb of ['update', 'delete'] as const) {
    describe(`predicate ${verb}`, () => {
      it("the master's owner (ALICE): every row under her order, the two CAROL created included", async () => {
        await expectLinesMatchById(LINE, verb, memberOf(ALICE, REP_SET.name), ALL);
      });

      it('a member who may edit the master and created none of the rows (DAVE, an edit share on the order): every row', async () => {
        await expectLinesMatchById(LINE, verb, memberOf(DAVE, REP_SET.name), ALL);
      });

      it('the Modify All manager, who owns and created nothing: every row', async () => {
        await expectLinesMatchById(LINE, verb, memberOf(MANAGER, MANAGER_SET.name), ALL);
      });

      it('a member who may not edit ONE of the masters (r4 under an order ALICE only reads): refused whole, nothing written', async () => {
        await expectRefusedWhole(LINE, verb, memberOf(ALICE, REP_SET.name), ['r1', 'r2', 'r3'], { underOtherOrder: ['r4'] });
      });

      it('a member who only reads the master (CAROL): refused whole, the rows she created included', async () => {
        await expectRefusedWhole(LINE, verb, memberOf(CAROL, REP_SET.name), []);
      });

      it('a detail declaring writeRequiresMasterRead: a member who only reads the master (CAROL) writes every row', async () => {
        await expectLinesMatchById(LINE_MASTER_READ, verb, memberOf(CAROL, REP_SET.name), ALL);
      });

      it("a detail declaring ownerMayEdit: the master's owner writes every row", async () => {
        await expectLinesMatchById(LINE_OWNER_MAY_EDIT, verb, memberOf(ALICE, REP_SET.name), ALL);
      });

      it('a detail declaring ownerMayEdit, unchanged: its owner leg is a by-id update only, so BOB, who reads the master, is refused whole', async () => {
        // Ruling 6398566164: by id BOB updates the two rows he owns and
        // deletes none; a predicate write still asks EDIT on the master.
        await expectRefusedWhole(LINE_OWNER_MAY_EDIT, verb, memberOf(BOB, REP_SET.name), verb === 'update' ? ['r3', 'r4'] : []);
      });

      it('rows that name no master are their owner\'s: ALICE writes the two she owns, created by her or not', async () => {
        await expectLinesMatchById(LINE_OPTIONAL, verb, memberOf(ALICE, REP_SET.name), ['r1', 'r2'], { noOrder: ALL });
      });

      it('rows that name no master, the Modify All manager: every row', async () => {
        await expectLinesMatchById(LINE_OPTIONAL, verb, memberOf(MANAGER, MANAGER_SET.name), ALL, { noOrder: ALL });
      });

      it("a write on another user's behalf keeps both floors (ADR-0090 D10): ALICE for ERIN writes only the rows ALICE created", async () => {
        await expectLinesMatchById(LINE, verb, onBehalfOf(memberOf(ALICE, REP_SET.name), ERIN), ['r1', 'r3']);
      });
    });
  }

  // [#36367 · ruling record 7073030861, item 1] With the floor handed to the
  // master gate, an APP-AUTHORED write-class policy with a `using` on the
  // detail bounds the predicate write alone: the rows the caller created that
  // the policy does not admit are no longer matched through the floor as one
  // more OR term. By id they were already refused, so this is the by-id
  // comparison again. On the staged detail ALICE, the order's owner, created
  // r1 and r3 and they are closed; CAROL created r2 and r4 and they are open.
  describe('[#36367] an app-authored update / delete policy with a using on the detail bounds the vouched write alone', () => {
    const STAGES: Overrides = { r1: { stage: 'closed' }, r2: { stage: 'open' }, r3: { stage: 'closed' }, r4: { stage: 'open' } };
    const POLICY_ON = { update: OPEN_LINES_UPDATE_SET, delete: OPEN_LINES_DELETE_SET } as const;
    const OTHER_VERB = { update: 'delete', delete: 'update' } as const;

    for (const verb of ['update', 'delete'] as const) {
      it(`${verb}: the master's owner writes the open r2 and r4 the policy admits, and skips the closed r1 and r3 she created`, async () => {
        expect([MATRIX.r1.created_by, MATRIX.r3.created_by]).toEqual([ALICE, ALICE]);
        await expectLinesMatchById(LINE_STAGED, verb, memberOf(ALICE, POLICY_ON[verb].name), ['r2', 'r4'], { overrides: STAGES });
      });

      it(`${verb}: CONTROL — a policy on the other verb binds nothing here, so every row is written, the closed ones included`, async () => {
        await expectLinesMatchById(LINE_STAGED, verb, memberOf(ALICE, POLICY_ON[OTHER_VERB[verb]].name), ALL, { overrides: STAGES });
      });
    }
  });

  // [#36367] The #35802 sharing relief (`predicateWriteFloorRelief`, which
  // asks {@link predicateWriteFloorDropIds}) replaces the floor row by row; a
  // write the master gate vouched for has no floor left to replace, and the
  // middleware skips the relief for it. The first case is that outcome end to
  // end. The skip itself moves no row on any fixture here, so the second case
  // pins why: each of three facts alone would make an asked verdict change
  // nothing.
  describe('[#36367] a vouched predicate write asks no sharing write verdict', () => {
    const STAGED: LineSeed = { overrides: { r1: { stage: 'closed' }, r2: { stage: 'open' }, r3: { stage: 'closed' }, r4: { stage: 'open' } } };
    const policySetFor = (verb: 'update' | 'delete') => (verb === 'update' ? OPEN_LINES_UPDATE_SET : OPEN_LINES_DELETE_SET);
    const askedAbout = (object: string, fromRow: number, fromSet: number) => [
      ...verdictCalls.slice(fromRow).filter((c) => c.object === object),
      ...setFormCalls.slice(fromSet).filter((c) => c.object === object),
    ];

    for (const verb of ['update', 'delete'] as const) {
      it(`${verb}: the master's owner writes beyond the floor and is asked no verdict, with or without an authored policy; a by-id write of the same detail is`, async () => {
        const runs: [LineObject, object, LineSeed, readonly Role[]][] = [
          [LINE, memberOf(ALICE, REP_SET.name), {}, ALL],
          [LINE_STAGED, memberOf(ALICE, policySetFor(verb).name), STAGED, ['r2', 'r4']],
        ];
        for (const [object, caller, seed, written] of runs) {
          const { batch, ids } = await seedLines(object, seed);
          const fromRow = verdictCalls.length;
          const fromSet = setFormCalls.length;
          await predicateWrite(object, verb, batch, caller);
          expect(askedAbout(object, fromRow, fromSet), `${object}: verdicts the predicate write asked`).toEqual([]);
          // The gate vouched: CAROL's r2 and r4 are written, which the floor alone refuses.
          expect(await changedRows(object, ids, verb), `${object}: the rows written`).toEqual([...written]);

          // The recorder sees this detail: a by-id write of one of its rows asks.
          const byId = await seedLines(object, seed);
          const fromById = verdictCalls.length;
          expect(await byIdAdmits(object, verb, byId.ids, caller, ['r2'])).toEqual(['r2']);
          expect(askedAbout(object, fromById, setFormCalls.length).length, `${object}: verdicts a by-id ${verb} asked`).toBeGreaterThan(0);
        }
      });
    }

    it('why the skip moves no row: no floor in the vouched Layer 1, the replacement admits beside a policy, and sharing abstains', async () => {
      const plugin = securityPlugin as any;
      const rep = memberOf(ALICE, REP_SET.name);
      for (const verb of ['update', 'delete'] as const) {
        // No authored policy: the vouched Layer 1 is empty, so the relief,
        // which relieves a Layer 1, has none to start from.
        const bare = await plugin.computeLayeredRlsFilter([REP_SET, MEMBER_DEFAULT], LINE, verb, rep, { masterGateCoversThisWrite: true });
        expect(bare.layer1 ?? null, `${verb}: the vouched Layer 1 without a policy`).toBeNull();

        // An authored `using`: the vouched Layer 1 is that policy alone, and on
        // update replacing the floor alone (the relief's own test) keeps the
        // authored term, so the relief answers before any verdict is asked.
        const set = policySetFor(verb);
        const authored = memberOf(ALICE, set.name);
        const vouched = await plugin.computeLayeredRlsFilter([set, MEMBER_DEFAULT], LINE_STAGED, verb, authored, { masterGateCoversThisWrite: true });
        expect(vouched.layer1, `${verb}: the vouched Layer 1 beside a policy`).toEqual({ stage: 'open' });
        // A replacement for a caller without Modify All is an `allow` that
        // admits the row beside the policy (ruling of record 7288570890 (C) on
        // delete, ruling of record 7403226966 (B) on update), so that
        // composition is empty and the relief would go on to ask; it never
        // runs on a vouched write.
        const replaced = await plugin.computeLayeredRlsFilter([set, MEMBER_DEFAULT], LINE_STAGED, verb, authored, { dropPlatformOwnershipFloor: true });
        expect(replaced.layer1 ?? null, `${verb}: the record-access replacement beside a policy`).toBeNull();

        // And an asked verdict would replace no floor: record sharing abstains
        // on every row of a controlled_by_parent detail.
        for (const object of [LINE, LINE_STAGED] as const) {
          const { ids } = await seedLines(object, object === LINE_STAGED ? STAGED : {});
          const verdicts = verb === 'update'
            ? await sharing!.checkEditMany!(object, Object.values(ids), { ...rep } as never)
            : await sharing!.checkDeleteMany!(object, Object.values(ids), { ...rep } as never);
          expect(verdicts, `${verb} on ${object}: the sharing verdicts`).toEqual(['abstain', 'abstain', 'abstain', 'abstain']);
        }
      }
    });
  });

  it('all matched rows or none: a newly matched row a beforeDelete hook refuses refuses the whole delete', async () => {
    // Before the ruling ALICE's predicate delete matched r1 and r3 alone (the
    // floor) and answered success. r2, which CAROL created, is now matched as
    // its by-id delete is admitted, and the hook's refusal of it is the answer
    // for the whole write.
    const refuseDeleteOf = new Set<string>();
    engine.registerHook(
      'beforeDelete',
      async (ctx: any) => {
        if (refuseDeleteOf.has(String(ctx.input?.id))) {
          throw Object.assign(new Error('refused by the beforeDelete hook'), { status: 409 });
        }
      },
      { object: LINE },
    );
    const copy = await seedLines(LINE);
    refuseDeleteOf.add(copy.ids.r2);
    try {
      const refusal = await refusalOf(predicateWrite(LINE, 'delete', copy.batch, memberOf(ALICE, REP_SET.name)));
      expect(refusal, 'the predicate delete is refused').not.toBeNull();
      expect(refusal?.statusCode ?? refusal?.status).toBe(409);
      expect(await changedRows(LINE, copy.ids, 'delete')).toEqual([]);
    } finally {
      refuseDeleteOf.clear();
    }
  });

  it('a row that appears after the master gate judged the write is not written: the write is scoped to the rows the gate judged', async () => {
    // The gate reads the rows the predicate selects and judges their masters.
    // A row inserted after that read, under an order ALICE reads and may not
    // edit, matches her predicate and has had no master judged; with the floor
    // handed to the gate nothing else would refuse it. The write's scope is
    // the gate's own id list, so the row is not matched.
    const { batch, ids } = await seedLines(LINE);
    const late = `${batch}_late`;
    const realFind = engine.find.bind(engine);
    let armed = true;
    (engine as any).find = async (object: string, query: any, ...rest: unknown[]) => {
      const answer = await realFind(object, query, ...(rest as []));
      const callerRead = object === LINE && query?.context?.userId === ALICE && query?.context?.isSystem !== true;
      if (armed && callerRead) {
        armed = false;
        await engine.insert(LINE, {
          id: late, name: 'as seeded', batch, order: `${batch}_other_order`, organization_id: ORG, owner_id: BOB, created_by: ALICE,
        }, SYS);
      }
      return answer;
    };
    try {
      await predicateWrite(LINE, 'update', batch, memberOf(ALICE, REP_SET.name));
    } finally {
      (engine as any).find = realFind;
    }
    expect(armed, 'the row was inserted during the write').toBe(false);
    expect(await changedRows(LINE, ids, 'update')).toEqual(ALL);
    const lateRow = (await engine.findOne(LINE, { where: { id: late }, context: { isSystem: true } } as never)) as
      | Record<string, unknown>
      | null;
    expect(lateRow?.name, 'the unjudged row keeps its value').toBe('as seeded');
  });
});
