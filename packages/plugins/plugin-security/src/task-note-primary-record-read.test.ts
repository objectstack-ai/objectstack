// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0139 D7] A task or a note is read by whoever may read its primary
 * record — on a real runtime, with its own composition: the kernel of
 * `task-note-objects-36942.test.ts` plus an application that declares the
 * parents the arm is judged against (a private object, an org-readable one,
 * `controlled_by_parent` details over both work objects and over ordinary
 * masters, an object an object-scoped read middleware narrows). That file's
 * kernel declares no application object, so these pins cannot live in it.
 *
 * Pinned FIRST, before anything the arm grants: no read is refused for a
 * cycle, a depth or a parent class of ADR-0139 D5 that the arm introduced
 * (D7.2, D7.3). The parents are data — one member's pointer chooses them for
 * every reader — so each of those pointers is written here and every read of
 * tasks and notes, by every member, must still answer.
 *
 * Real stack: `ObjectKernel`, `ObjectQLPlugin` over in-memory better-sqlite3,
 * `PlatformObjectsPlugin`, `SecurityPlugin` and `SharingServicePlugin`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  ObjectKernel,
  PRIMARY_RECORD_READ_MAX_CHAIN_DEPTH,
  judgePrimaryRecordParents,
  type Plugin,
  type PluginContext,
} from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { ReadableIds } from '@objectstack/spec/data';
import { CBP_MAX_CHAIN_DEPTH, SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

const ORG = 'org_prr';
/** Another organization: its records are behind the tenant wall for every member of ORG. */
const CREATOR = 'usr_prr_creator';
const READER = 'usr_prr_reader';
const STRANGER = 'usr_prr_stranger';
const PEOPLE = [CREATOR, READER, STRANGER];

const SYSTEM = { isSystem: true, tenantId: ORG } as const;
const MEMBER_POSITIONS = ['user', 'org_member', 'everyone'];
const as = (userId: string) => ({ userId, tenantId: ORG, positions: MEMBER_POSITIONS, permissions: [], org_user_ids: PEOPLE });

/** `private`: read by its owner and by a record share. */
const ACCOUNT = 'qa_prr_account';
/** `public_read`: every member reads every row. */
const PROJECT = 'qa_prr_project';
/** `controlled_by_parent`, mastered by `sys_task`: legal metadata, never a parent of the arm. */
const TASK_ITEM = 'qa_prr_task_item';
/** `controlled_by_parent`, mastered by TASK_ITEM: two scopes can enclose a task's. */
const TASK_SUBITEM = 'qa_prr_task_subitem';
/** Narrowed by an object-scoped read middleware registered after boot (D5.2). */
const GATED = 'qa_prr_gated';
/** `controlled_by_parent` over GATED: its chain reaches a D5.2 object. */
const GATED_DETAIL = 'qa_prr_gated_detail';
/**
 * A `controlled_by_parent` chain over ACCOUNT: `CHAIN[i]` has `i + 1` masters
 * below it. Named so the DEEPEST sorts first, and all of them before ACCOUNT:
 * the arms are written in name order and the engine reuses a scope it has
 * already answered on the read, so a chain met after its masters costs no
 * depth. Met first, it costs all of it, which is the case the bound is for.
 */
const CHAIN = Array.from({ length: 6 }, (_, i) => `qa_prr_a_chain_${6 - i}`);

/** The legacy `namespace__name` form: its table is `legacy`, not its name. */
const LEGACY = 'qa_prr__legacy';
/** An object no permission set opens: a member has no object-level read of it. */
const CLOSED = 'qa_prr_closed';

const text = (name: string) => ({ name, type: 'text' });
const detailOf = (name: string, master: string) => ({
  name,
  label: name,
  sharingModel: 'controlled_by_parent',
  fields: { name: text('name'), master: { name: 'master', type: 'master_detail', reference: master, required: true } },
});
const APP_OBJECTS = [
  { name: ACCOUNT, label: 'Account', sharingModel: 'private', fields: { name: text('name') } },
  { name: PROJECT, label: 'Project', sharingModel: 'public_read', fields: { name: text('name') } },
  detailOf(TASK_ITEM, 'sys_task'),
  detailOf(TASK_SUBITEM, TASK_ITEM),
  { name: GATED, label: 'Gated', sharingModel: 'public_read', fields: { name: text('name') } },
  detailOf(GATED_DETAIL, GATED),
  { name: LEGACY, label: 'Legacy', sharingModel: 'public_read', fields: { name: text('name') } },
  { name: CLOSED, label: 'Closed', sharingModel: 'public_read', fields: { name: text('name') } },
  ...CHAIN.map((name, i) => detailOf(name, i === 0 ? ACCOUNT : CHAIN[i - 1]!)),
];

/** The member baseline, opened for the application's objects too. */
const permissionSets = defaultPermissionSets.map((set) =>
  set.name !== 'member_default'
    ? set
    : {
        ...set,
        objects: {
          ...set.objects,
          ...Object.fromEntries(APP_OBJECTS.filter((o) => o.name !== CLOSED).map((o) => [o.name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true }])),
        },
      },
);

function sqliteDriverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

function appPlugin(): Plugin {
  return {
    name: 'test.prr-app',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.prr-app',
        namespace: 'qa_prr',
        version: '1.0.0',
        type: 'plugin',
        name: 'Primary record read',
        objects: [SysUser, SysMember, SysOrganization, ...APP_OBJECTS],
      });
    },
  };
}

async function boot(): Promise<ObjectKernel> {
  const kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  await kernel.use(sqliteDriverPlugin());
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(appPlugin());
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new SecurityPlugin({ defaultPermissionSets: permissionSets as never, fallbackPermissionSet: 'member_default' }));
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.bootstrap();
  return kernel;
}

const shutdown = async (kernel: ObjectKernel | undefined) => {
  if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
};

type Outcome = { kind: 'landed' } | { kind: 'refused'; code?: string; status?: number };
const outcomeOf = (p: Promise<unknown>): Promise<Outcome> =>
  p.then(
    () => ({ kind: 'landed' as const }),
    (e: { code?: unknown; status?: unknown; statusCode?: unknown } | null) => {
      const status = e?.statusCode ?? e?.status;
      return { kind: 'refused' as const, code: e?.code == null ? undefined : String(e.code), status: status == null ? undefined : Number(status) };
    },
  );

let kernel: ObjectKernel | undefined;
let ql: ObjectQL;

const sys = (object: string, row: Record<string, unknown>) => ql.insert(object, row, { context: SYSTEM } as never);
const listedAs = async (userId: string, object: string, extra: Record<string, unknown> = {}) =>
  ((await ql.find(object, { ...extra, context: as(userId) } as never)) as Array<{ id: string }>).map((row) => row.id).sort();
const stored = async (object: string, id: string) =>
  ((await ql.find(object, { where: { id }, context: SYSTEM } as never)) as Array<Record<string, unknown>>)[0] ?? null;
/** A task or note owned by CREATOR, pointed at any record: written as the system, so the pointer is whatever the test says. */
const point = (object: 'sys_task' | 'sys_note', id: string, objectName: string | null, recordId: string | null) =>
  sys(object, {
    id,
    ...(object === 'sys_task' ? { title: id } : { body: id }),
    owner_id: CREATOR,
    created_by: CREATOR,
    organization_id: ORG,
    ...(objectName === null ? {} : { object_name: objectName, record_id: recordId }),
  });

beforeAll(async () => {
  kernel = await boot();
  ql = kernel.getService<ObjectQL>('objectql');
  await sys('sys_organization', { id: ORG, name: 'Acme', slug: 'acme' });
  for (const userId of PEOPLE) {
    await sys('sys_user', { id: userId, name: userId, email: `${userId}@acme.test`, email_verified: true });
    await sys('sys_member', { user_id: userId, organization_id: ORG, role: 'member' });
  }
  // The parents. Every one is readable by READER unless the test says otherwise.
  await sys(ACCOUNT, { id: 'acc_reader', name: 'Readable', owner_id: READER, organization_id: ORG });
  await sys(ACCOUNT, { id: 'acc_other', name: 'Unreadable', owner_id: CREATOR, organization_id: ORG });
  await sys(PROJECT, { id: 'prj_1', name: 'Apollo', owner_id: CREATOR, organization_id: ORG });
  await sys(GATED, { id: 'gat_1', name: 'Gated', owner_id: CREATOR, organization_id: ORG });
  await sys(GATED_DETAIL, { id: 'gdt_1', name: 'Gated detail', master: 'gat_1', organization_id: ORG });
  let master = 'acc_reader';
  for (const [i, name] of CHAIN.entries()) {
    await sys(name, { id: `chn_${i + 1}`, name, master, organization_id: ORG });
    master = `chn_${i + 1}`;
  }
}, 120_000);

afterAll(async () => {
  await shutdown(kernel);
}, 30_000);

describe('ADR-0139 D7.2, D7.3: no read of tasks or notes is refused for a cycle, a depth or a D5 class the arm introduced', () => {
  beforeAll(async () => {
    // A task on a note and a note on a task: the two-hop cycle.
    await point('sys_note', 'n_cycle_target', null, null);
    await point('sys_task', 't_on_note', 'sys_note', 'n_cycle_target');
    await point('sys_note', 'n_on_task', 'sys_task', 't_on_note');
    await point('sys_task', 't_on_task', 'sys_task', 't_on_note');
    // A detail mastered by `sys_task`, and a task pointed at it: its scope leads back to tasks.
    await sys(TASK_ITEM, { id: 'itm_1', name: 'item', master: 't_on_note', organization_id: ORG });
    await sys(TASK_SUBITEM, { id: 'sub_1', name: 'subitem', master: 'itm_1', organization_id: ORG });
    await point('sys_task', 't_on_item', TASK_ITEM, 'itm_1');
    await point('sys_note', 'n_on_subitem', TASK_SUBITEM, 'sub_1');
    // A chain past the depth bound once joined to the two scopes that can enclose a task's.
    // TASK_SUBITEM -> TASK_ITEM -> sys_task: two. The task's own scope: three.
    // CHAIN[3] and its four masters: eight scopes, the bound. CHAIN[4]: nine.
    await point('sys_task', 't_on_deep', CHAIN[4]!, 'chn_5');
    await point('sys_task', 't_on_bound', CHAIN[3]!, 'chn_4');
    // An object the registry does not hold, and a name that is no machine name.
    await point('sys_task', 't_on_ghost', 'qa_prr_no_such_object', 'x');
    await point('sys_task', 't_on_junk', 'Not A Name', 'x');
    // D5.2: an object-scoped read middleware, registered after boot, and a detail over it.
    ql.registerMiddleware(async (_op: unknown, next: () => Promise<void>) => { await next(); }, { object: GATED });
    await point('sys_task', 't_on_gated', GATED, 'gat_1');
    await point('sys_task', 't_on_gated_detail', GATED_DETAIL, 'gdt_1');
    // An object stored under another name than its own: a leaf over it names a table that does not exist.
    await sys(LEGACY, { id: 'leg_1', name: 'Legacy', organization_id: ORG });
    await point('sys_task', 't_on_legacy', LEGACY, 'leg_1');
  }, 60_000);

  it('the judgement\'s depth bound is the derivation\'s; the engine\'s own is measured by the reads below', () => {
    // The engine's `READABLE_IDS_MAX_CHAIN_DEPTH` is not exported. It is held
    // here by behaviour: the chain one past the bound is withheld, the chain
    // at the bound composes under the deepest enclosing read, and a bound set
    // one too high fails that read (the ablation in the PR).
    expect(PRIMARY_RECORD_READ_MAX_CHAIN_DEPTH).toBe(CBP_MAX_CHAIN_DEPTH);
  });

  it('the judgement withholds each of those parents by name, and writes an arm for the chain at the bound', () => {
    const names = ['sys_note', 'sys_task', TASK_ITEM, TASK_SUBITEM, CHAIN[5]!, CHAIN[4]!, CHAIN[3]!, 'qa_prr_no_such_object', 'Not A Name', GATED, GATED_DETAIL, LEGACY, ACCOUNT, PROJECT];
    const judged = judgePrimaryRecordParents(ql as never, 'sys_task', names);
    expect(judged?.parents).toEqual([CHAIN[3]!, ACCOUNT, PROJECT]);
    expect(Object.fromEntries((judged?.withheld ?? []).map((r) => [r.object, r.why]))).toEqual({
      sys_note: 'work-object',
      sys_task: 'work-object',
      [TASK_ITEM]: 'reaches-work-object',
      [TASK_SUBITEM]: 'reaches-work-object',
      [CHAIN[5]!]: 'chain-depth',
      [CHAIN[4]!]: 'chain-depth',
      qa_prr_no_such_object: 'not-registered',
      'Not A Name': 'not-registered',
      [GATED]: 'object-middleware',
      [GATED_DETAIL]: 'object-middleware',
      [LEGACY]: 'storage-name',
    });
  });

  it.each(PEOPLE)('%s lists, counts and aggregates tasks and notes, and reads each pointed row by id, without a refusal', async (userId) => {
    for (const object of ['sys_task', 'sys_note'] as const) {
      expect(await outcomeOf(ql.find(object, { context: as(userId) } as never))).toEqual({ kind: 'landed' });
      expect(await outcomeOf(ql.count(object, { context: as(userId) } as never))).toEqual({ kind: 'landed' });
      expect(await outcomeOf(ql.aggregate(object, { groupBy: ['object_name'], aggregations: [{ function: 'count', field: 'id', alias: 'n' }] } as never, { context: as(userId) } as never))).toEqual({ kind: 'landed' });
    }
    for (const id of ['t_on_note', 't_on_task', 't_on_item', 't_on_deep', 't_on_bound', 't_on_ghost', 't_on_junk', 't_on_gated', 't_on_gated_detail', 't_on_legacy']) {
      expect(await outcomeOf(ql.findOne('sys_task', { where: { id }, context: as(userId) } as never)), id).toEqual({ kind: 'landed' });
    }
  });

  it.each(PEOPLE)('%s reads the details mastered by a task, and a gate-shaped read through the deepest of them, without a refusal', async (userId) => {
    expect(await outcomeOf(ql.find(TASK_ITEM, { context: as(userId) } as never))).toEqual({ kind: 'landed' });
    expect(await outcomeOf(ql.find(TASK_SUBITEM, { context: as(userId) } as never))).toEqual({ kind: 'landed' });
    // What a gate consumer emits (a comment on a subitem): the leaf over the
    // deepest detail in the read's own `where`, so the task's scope is
    // composed under two enclosing scopes and the chain at the bound fills it.
    expect(await outcomeOf(
      ql.find(PROJECT, { where: { name: { $in: ReadableIds.of(TASK_SUBITEM) } }, context: as(userId) } as never),
    )).toEqual({ kind: 'landed' });
  });

  it('a row on a withheld parent derives nothing: it is read by its creator and by nobody else', async () => {
    const withheld = ['t_on_note', 't_on_task', 't_on_item', 't_on_deep', 't_on_ghost', 't_on_junk', 't_on_gated', 't_on_gated_detail', 't_on_legacy'];
    const readerSees = await listedAs(READER, 'sys_task');
    const creatorSees = await listedAs(CREATOR, 'sys_task');
    for (const id of withheld) {
      expect(readerSees, id).not.toContain(id);
      expect(creatorSees, id).toContain(id);
    }
    expect(await listedAs(READER, 'sys_note')).not.toContain('n_on_task');
    expect(await listedAs(READER, 'sys_note')).not.toContain('n_on_subitem');
  });

  it('the chain at the bound derives: a reader of the account at its top reads the task on its fourth detail', async () => {
    expect(await listedAs(READER, 'sys_task')).toContain('t_on_bound');
    expect(await listedAs(STRANGER, 'sys_task')).not.toContain('t_on_bound');
  });
});

describe('ADR-0139 D7: a reader of the primary record reads the task or note, and nothing more', () => {
  beforeAll(async () => {
    await point('sys_task', 't_acc_readable', ACCOUNT, 'acc_reader');
    await point('sys_task', 't_acc_unreadable', ACCOUNT, 'acc_other');
    await point('sys_task', 't_acc_absent', ACCOUNT, 'acc_never_existed');
    await point('sys_task', 't_project', PROJECT, 'prj_1');
    await point('sys_task', 't_plain', null, null);
    await point('sys_note', 'n_acc_readable', ACCOUNT, 'acc_reader');
    await point('sys_note', 'n_plain', null, null);
  }, 60_000);

  it('a task and a note on a record the reader may read are read by id and by list; the same rows stay private to a member who cannot read the record', async () => {
    expect(await listedAs(READER, 'sys_task')).toEqual(expect.arrayContaining(['t_acc_readable', 't_project']));
    expect(await listedAs(READER, 'sys_note')).toContain('n_acc_readable');
    expect(await ql.findOne('sys_task', { where: { id: 't_acc_readable' }, context: as(READER) } as never)).toMatchObject({ id: 't_acc_readable' });
    // STRANGER reads the org-readable project and not READER's private account.
    const strangerSees = await listedAs(STRANGER, 'sys_task');
    expect(strangerSees).toContain('t_project');
    expect(strangerSees).not.toContain('t_acc_readable');
    expect(await listedAs(STRANGER, 'sys_note')).not.toContain('n_acc_readable');
  });

  it('a row on an unreadable or absent record, and a row with no record, stay private', async () => {
    const readerSees = await listedAs(READER, 'sys_task');
    expect(readerSees).not.toContain('t_acc_unreadable');
    expect(readerSees).not.toContain('t_acc_absent');
    expect(readerSees).not.toContain('t_plain');
    expect(await listedAs(READER, 'sys_note')).not.toContain('n_plain');
  });

  it('count and a grouped count equal the rows served', async () => {
    const rows = await listedAs(READER, 'sys_task');
    expect(await ql.count('sys_task', { context: as(READER) } as never)).toBe(rows.length);
    const groups = (await ql.aggregate('sys_task', { groupBy: ['object_name'], aggregations: [{ function: 'count', field: 'id', alias: 'n' }] } as never, { context: as(READER) } as never)) as Array<{ n: number }>;
    expect(groups.reduce((sum, g) => sum + Number(g.n), 0)).toBe(rows.length);
  });

  it('a derived reader cannot edit or delete the row, and cannot change or clear its pointer', async () => {
    // The envelope, not only the fact of a refusal: a write that failed for another reason is not this pin.
    const REFUSED = { kind: 'refused', code: 'PERMISSION_DENIED', status: 403 };
    const before = await stored('sys_task', 't_acc_readable');
    for (const patch of [{ title: 'renamed' }, { object_name: PROJECT, record_id: 'prj_1' }, { object_name: null, record_id: null }, { record_id: 'acc_other' }]) {
      const outcome = await outcomeOf(ql.update('sys_task', patch, { where: { id: 't_acc_readable' }, context: as(READER) } as never));
      expect(outcome, JSON.stringify(patch)).toEqual(REFUSED);
    }
    expect(await outcomeOf(ql.delete('sys_task', { where: { id: 't_acc_readable' }, context: as(READER) } as never))).toEqual(REFUSED);
    expect(await stored('sys_task', 't_acc_readable')).toEqual(before);
  });

  it('a record that is deleted takes the derived read with it', async () => {
    await sys(PROJECT, { id: 'prj_gone', name: 'Gone', owner_id: CREATOR, organization_id: ORG });
    await point('sys_task', 't_project_gone', PROJECT, 'prj_gone');
    expect(await listedAs(STRANGER, 'sys_task')).toContain('t_project_gone');
    await ql.delete(PROJECT, { where: { id: 'prj_gone' }, context: SYSTEM } as never);
    expect(await listedAs(STRANGER, 'sys_task')).not.toContain('t_project_gone');
    expect(await listedAs(CREATOR, 'sys_task')).toContain('t_project_gone');
  });

  it('security/explain gives each row the verdict the read gives it, and publishes no leaf', async () => {
    const security = kernel!.getService<{ explain: (input: unknown, context: unknown) => Promise<any> }>('security');
    const cases: Array<[string, string, string]> = [
      [READER, 'sys_task', 't_acc_readable'], [STRANGER, 'sys_task', 't_acc_readable'],
      [READER, 'sys_task', 't_acc_unreadable'], [READER, 'sys_task', 't_acc_absent'], [READER, 'sys_task', 't_plain'],
      [STRANGER, 'sys_task', 't_project'], [READER, 'sys_note', 'n_acc_readable'], [STRANGER, 'sys_note', 'n_acc_readable'],
      [CREATOR, 'sys_task', 't_acc_unreadable'],
    ];
    for (const [who, object, id] of cases) {
      const read = (await ql.findOne(object, { where: { id }, context: as(who) } as never)) != null;
      const decision = await security.explain({ object, operation: 'read', recordId: id }, as(who));
      expect(decision?.record?.visible, `${who} ${object} ${id}`).toBe(read);
      const published = JSON.stringify(decision);
      // The arm that admits the row names the record; an arm that holds nothing is left out.
      if (who !== CREATOR) expect(published.includes(`"record_id":{"$in":["`), `${who} ${id}`).toBe(read);
      expect(published).not.toContain('"$in":{');
    }
    expect((await security.explain({ object: 'sys_task', operation: 'read', recordId: 't_acc_readable' }, as(READER))).record.visible).toBe(true);
    expect((await security.explain({ object: 'sys_task', operation: 'update', recordId: 't_acc_readable' }, as(READER))).record.visible).toBe(false);
  });

  it('a creator with no read of the pointed-at object still reads the row, and security/explain says so', async () => {
    // The read composes the arm to the empty set for this principal (ADR-0139
    // D2 step 1) and serves the row by its creator disjunct. Explain must not
    // read the refused parent read as a fault of the row's own read.
    await sys(CLOSED, { id: 'cls_1', name: 'Closed', owner_id: STRANGER, organization_id: ORG });
    await point('sys_task', 't_closed', CLOSED, 'cls_1');
    await point('sys_note', 'n_closed', CLOSED, 'cls_1');
    await expect(ql.find(CLOSED, { context: as(CREATOR) } as never)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    const security = kernel!.getService<{ explain: (input: unknown, context: unknown) => Promise<any> }>('security');
    for (const [object, id] of [['sys_task', 't_closed'], ['sys_note', 'n_closed']] as const) {
      expect(await ql.findOne(object, { where: { id }, context: as(CREATOR) } as never), id).toMatchObject({ id });
      const mine = await security.explain({ object, operation: 'read', recordId: id }, as(CREATOR));
      expect(mine?.record?.visible, id).toBe(true);
      expect(JSON.stringify(mine)).not.toContain('DEPENDENCY_FAULT');
      expect(await ql.findOne(object, { where: { id }, context: as(READER) } as never), id).toBeNull();
      expect((await security.explain({ object, operation: 'read', recordId: id }, as(READER)))?.record?.visible, id).toBe(false);
    }
  });

  it('an external principal derives nothing', async () => {
    const external = { ...as(STRANGER), audience: 'external', posture: 'EXTERNAL' };
    const seen = ((await ql.find('sys_task', { context: external } as never)) as Array<{ id: string }>).map((r) => r.id);
    expect(seen).not.toContain('t_project');
  });
});
