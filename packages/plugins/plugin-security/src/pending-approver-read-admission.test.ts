// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#39485 · ruling 7402324742, option A of analysis 7399361545] The pending
// approver's read admission beside the object grant.
//
// Three blocks:
//
//   1. the judgment itself (`pendingApproverReadAdmission`): every condition
//      that makes it admit nothing;
//   2. one admission answered the same way by every door that says what the
//      read door does — the engine middleware (find, findOne, count), the
//      object-read answer (`canReadObject`), the bypassing doors' row scope
//      (`getReadFilter`) and `security/explain` — on a real ObjectQL over a SQL
//      driver, on a `public_read` object and a `private` one. A `public_read`
//      object is where an admission that fell through to the object's ordinary
//      answer would hand out every row, so a row the approvals service does not
//      vouch for must stay refused through each door;
//   3. [#44501] the same read on a `controlled_by_parent` object, whose rows
//      are read through a master the approver cannot read: with a grant on the
//      object and without one, and every write answered as if the step did not
//      wait on them;
//   4. [#44501 · ruling 8067048813] the details directly under that record, for
//      an approver whose sets grant no read on the detail object: read only,
//      one level, for the step's life;
//   5. a step on a record whose own sharing model decides who reads it opens
//      no write of what hangs off it, and no share link, for an approver whose
//      sets do grant those writes; whoever reads the record by another right
//      keeps every one of them.
//
// The approvals service is a stand-in: it vouches for what the test says, as
// `ApprovalService.pendingApproverReadGrants` does from the slate (pinned in
// plugin-approvals and end to end in the dogfood pin
// `approval-pending-approver-no-object-read-39485`).

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveThrownHttpError } from '@objectstack/types';
import type { FilterCondition } from '@objectstack/spec/data';
import { ShareLinkService, SharingService, SysRecordShare, SysShareLink, buildSharingMiddleware } from '@objectstack/plugin-sharing';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/index.js';
import { pendingApproverReadAdmission } from './pending-approver-read-admission.js';
import { wireEngineSecuritySource } from './engine-security-source.testkit.js';
import { installDefaultOrganization, DEFAULT_ORGANIZATION_ID } from './default-organization.testkit.js';

const SYS = { isSystem: true } as const;
const OPEN = 'qa_open_order';
const CLOSED = 'qa_closed_order';
const ROWS = ['o1', 'o2', 'o3'];

/** No set names either order object. */
const NO_ORDER = { name: 'qa_no_order', label: 'No order grant', objects: { sys_user: { allowRead: true } } };
const PERMISSIONS = [...defaultPermissionSets, NO_ORDER];

const ctxOf = (userId: string, extra: Record<string, unknown> = {}) =>
  ({ userId, positions: [], permissions: [NO_ORDER.name], tenantId: DEFAULT_ORGANIZATION_ID, ...extra });
const APPROVER = ctxOf('u_approver');
const STRANGER = ctxOf('u_stranger');

const grantsOf = (entries: Array<[string, string[]]>) => new Map<string, readonly string[]>(entries);

describe('[#39485] pendingApproverReadAdmission — the one judgment', () => {
  const vouching = (grants = grantsOf([['o1', ['req_1']], ['o2', ['req_2', 'req_1']]])) => {
    const probe = { pendingApproverReadGrants: vi.fn(async () => grants) };
    return { probe, resolve: (name: string) => (name === 'approvals' ? probe : undefined) };
  };

  it('admits a read the approvals service vouches for: id IN the vouched ids, and the requests that vouch, each once', async () => {
    const { resolve, probe } = vouching();
    for (const op of ['find', 'findOne', 'count', 'aggregate']) {
      expect(await pendingApproverReadAdmission(resolve, OPEN, op, APPROVER, null)).toEqual({
        scope: { id: { $in: ['o1', 'o2'] } },
        requestIds: ['req_1', 'req_2'],
      });
    }
    expect(probe.pendingApproverReadGrants).toHaveBeenCalledWith(OPEN, APPROVER);
  });

  it('admits nothing for a write, an export or any other verb', async () => {
    const { resolve } = vouching();
    for (const op of ['insert', 'update', 'delete', 'export', 'transfer', 'purge', undefined]) {
      expect(await pendingApproverReadAdmission(resolve, OPEN, op, APPROVER, null), String(op)).toBeNull();
    }
  });

  it('admits nothing for an agent on behalf of a person, a context with no user, or a delegator leg', async () => {
    const { resolve, probe } = vouching();
    expect(await pendingApproverReadAdmission(resolve, OPEN, 'find', { ...APPROVER, onBehalfOf: { userId: 'u_approver' } }, null)).toBeNull();
    expect(await pendingApproverReadAdmission(resolve, OPEN, 'find', { positions: [], permissions: [] }, null)).toBeNull();
    expect(await pendingApproverReadAdmission(resolve, OPEN, 'find', APPROVER, [NO_ORDER as any])).toBeNull();
    expect(probe.pendingApproverReadGrants).not.toHaveBeenCalled();
  });

  it('admits nothing, failing closed, with no approvals service, no member, an empty answer or a read that throws', async () => {
    expect(await pendingApproverReadAdmission(null, OPEN, 'find', APPROVER, null)).toBeNull();
    expect(await pendingApproverReadAdmission(() => undefined, OPEN, 'find', APPROVER, null)).toBeNull();
    expect(await pendingApproverReadAdmission(() => ({}), OPEN, 'find', APPROVER, null)).toBeNull();
    expect(await pendingApproverReadAdmission(vouching(grantsOf([])).resolve, OPEN, 'find', APPROVER, null)).toBeNull();
    const throwing = { pendingApproverReadGrants: async () => { throw new Error('approver index unavailable'); } };
    expect(await pendingApproverReadAdmission(() => throwing, OPEN, 'find', APPROVER, null)).toBeNull();
    expect(await pendingApproverReadAdmission(() => { throw new Error('no such service'); }, OPEN, 'find', APPROVER, null)).toBeNull();
  });
});

const engines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

const textField = (name: string) => ({ name, type: 'text' });
const ORDERS: any[] = [
  { name: OPEN, label: 'Open order', sharingModel: 'public_read', fields: { name: textField('name') } },
  { name: CLOSED, label: 'Closed order', sharingModel: 'private', fields: { name: textField('name') } },
];
const seedOrders = async (engine: ObjectQL) => {
  for (const object of [OPEN, CLOSED]) {
    for (const id of ROWS) await engine.insert(object, { id, name: `${object} ${id}`, owner_id: 'u_submitter', organization_id: DEFAULT_ORGANIZATION_ID }, { context: SYS });
  }
};
interface Fixture { permissions: any[]; objects: any[]; seed: (engine: ObjectQL) => Promise<void>; posture: 'single' | 'isolated' }

/**
 * A real ObjectQL over SQLite with the real `SecurityPlugin`, and an
 * `approvals` stand-in vouching for `vouched` (object → record id → request
 * ids) for the approver alone, as the service does for a person on the slate.
 */
async function boot({ permissions = PERMISSIONS, objects = ORDERS, seed = seedOrders, posture = 'single' }: Partial<Fixture> = {}) {
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.pending-approver-read-admission',
    name: 'Pending approver read admission',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects,
  } as any);
  await engine.syncSchemas();
  await installDefaultOrganization(engine as any);
  engines.push(engine);

  const vouched: Record<string, Map<string, readonly string[]>> = {
    [OPEN]: grantsOf([['o1', ['req_open']]]),
    [CLOSED]: grantsOf([['o1', ['req_closed']]]),
  };
  const approvals = {
    pendingApproverReadGrants: vi.fn(async (object: string, context: any) =>
      String(context?.userId) === 'u_approver' ? (vouched[object] ?? new Map()) : new Map()),
  };
  let security: any;
  let sharing: SharingService | undefined;
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    approvals,
    ...(posture === 'isolated' ? { 'org-scoping': { name: 'com.objectstack.org-scoping' }, tenancy: { posture } } : {}),
    // The real sharing service, which ORs the same vouched ids into its read
    // filter (#26180): the composition a real stack runs.
    get sharing() { return sharing; },
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? permissions.find((p: any) => p.name === name)
          : type === 'position' || type === 'capability' ? undefined
          : engine.getSchema(name)) ?? null,
      list: async (type: string) => (type === 'permission' ? permissions : []),
    },
  };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    hook: vi.fn(),
    registerService: (name: string, impl: any) => { if (name === 'security') security = impl; },
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: NO_ORDER.name });
  await plugin.init(ctx);
  await plugin.start(ctx);
  wireEngineSecuritySource(engine, () => plugin);
  sharing = new SharingService({ engine: engine as any, securityService: () => security, approvals: () => approvals });
  engine.registerMiddleware(buildSharingMiddleware(sharing, ctx.logger) as any, { object: '*' } as any);
  vi.spyOn((engine as any).logger, 'warn').mockImplementation(() => undefined);
  await seed(engine);
  return { engine, plugin, security, approvals, vouched };
}

type Harness = Awaited<ReturnType<typeof boot>>;

async function outcome<T>(run: () => Promise<T>): Promise<{ status: number; code?: string; value?: T }> {
  try {
    return { status: 200, value: await run() };
  } catch (e) {
    const r = resolveThrownHttpError(e);
    return { status: r.status, code: r.code };
  }
}

/** Every door's answer for `context` on `object`. */
async function doors(h: Harness, object: string, context: any) {
  const ids = async (rows: unknown) => (Array.isArray(rows) ? rows : []).map((r: any) => String(r.id)).sort();
  const find = await outcome(async () => ids(await h.engine.find(object, { context })));
  const otherById = await outcome(async () => (await h.engine.findOne(object, { where: { id: 'o2' }, context }))?.id ?? null);
  const count = await outcome(async () => h.engine.count(object, { context }));
  const canRead = await h.plugin.canReadObject(object, context);
  const filter = await h.plugin.getReadFilter(object, context);
  // A bypassing door runs the filter it is handed: the rows under it, read as the system.
  const underFilter = await ids(await h.engine.find(object, { where: (filter ?? {}) as FilterCondition, context: SYS }));
  const explained: any = await h.plugin.explainAccessForCaller({ object, operation: 'read' }, context);
  const explainedRows = explained.allowed
    ? await ids(await h.engine.find(object, { where: (explained.readFilter ?? {}) as FilterCondition, context: SYS }))
    : [];
  return { find, otherById, count, canRead, underFilter, explained, explainedRows };
}

describe('[#39485] one admission, answered the same way by the read door, canReadObject, getReadFilter and explain', () => {
  for (const [object, request] of [[OPEN, 'req_open'], [CLOSED, 'req_closed']] as const) {
    describe(`${object === OPEN ? 'public_read' : 'private'} object`, () => {
      it('the pending approver with no grant on the object reads the vouched row through every door, and no other row', async () => {
        const h = await boot();
        const d = await doors(h, object, APPROVER);
        expect(d.find).toEqual({ status: 200, value: ['o1'] });
        expect(d.otherById, 'another row by id').toEqual({ status: 200, value: null });
        expect(d.count).toEqual({ status: 200, value: 1 });
        expect(d.canRead).toBe(true);
        expect(d.underFilter, 'getReadFilter confines a bypassing door to the vouched row').toEqual(['o1']);
        expect(d.explained.allowed).toBe(true);
        expect(d.explainedRows, "explain's readFilter is the door's").toEqual(['o1']);
        const crud = d.explained.layers.find((l: any) => l.layer === 'object_crud');
        expect(crud.verdict).toBe('grants');
        expect(crud.detail).toContain(`approval request ${request}`);
        // [#39709] A granting verdict's sentence opens with what grants the read,
        // never with the permission sets' denial.
        expect(crud.detail.startsWith(`read on '${object}' is granted via approval request ${request}:`), crud.detail).toBe(true);
      });

      it('explain of one record: the vouched row is visible, another row is not', async () => {
        const h = await boot();
        const visible: any = await h.plugin.explainAccessForCaller({ object, operation: 'read', recordId: 'o1' }, APPROVER);
        expect(visible.record).toMatchObject({ recordId: 'o1', visible: true });
        // Another row is answered as the door answers it: not returned to this asker.
        const other: any = await h.plugin.explainAccessForCaller({ object, operation: 'read', recordId: 'o2' }, APPROVER);
        expect(other.record).toMatchObject({ recordId: 'o2', visible: false });
      });

      it('reads only: the write is refused PERMISSION_DENIED, export is refused, and explain says so', async () => {
        const h = await boot();
        const write = await outcome(() => h.engine.update(object, { id: 'o1', name: 'edited' }, { where: { id: 'o1' }, context: APPROVER }));
        expect([write.status, write.code]).toEqual([403, 'PERMISSION_DENIED']);
        expect((await h.engine.findOne(object, { where: { id: 'o1' }, context: SYS }))?.name).toBe(`${object} o1`);
        expect(await h.plugin.canExport(object, APPROVER)).toBe(false);
        for (const operation of ['update', 'create', 'export']) {
          const d: any = await h.plugin.explainAccessForCaller({ object, operation }, APPROVER);
          expect(d.allowed, operation).toBe(false);
        }
      });

      it('a caller the service vouches nothing for — a stranger, an agent on the approver\'s behalf — is refused by every door', async () => {
        const h = await boot();
        for (const context of [STRANGER, { ...APPROVER, onBehalfOf: { userId: 'u_approver' } }]) {
          const d = await doors(h, object, context);
          expect([d.find.status, d.find.code]).toEqual([403, 'PERMISSION_DENIED']);
          expect([d.count.status, d.count.code]).toEqual([403, 'PERMISSION_DENIED']);
          expect(d.canRead).toBe(false);
          expect(d.explained.allowed).toBe(false);
        }
      });

      it('the step resolves (the service vouches nothing) and every door refuses again; a failing service refuses too', async () => {
        const h = await boot();
        expect(await h.plugin.canReadObject(object, APPROVER)).toBe(true);
        h.vouched[object] = new Map();
        // A fresh context per question: the service memoizes per context, the doors ask it each time.
        const resolved = await doors(h, object, { ...APPROVER });
        expect([resolved.find.status, resolved.find.code]).toEqual([403, 'PERMISSION_DENIED']);
        expect(resolved.canRead).toBe(false);
        expect(resolved.explained.allowed).toBe(false);
        h.approvals.pendingApproverReadGrants.mockImplementation(async () => { throw new Error('approver index unavailable'); });
        const failing = await doors(h, object, { ...APPROVER });
        expect([failing.find.status, failing.find.code]).toEqual([403, 'PERMISSION_DENIED']);
        expect(failing.canRead).toBe(false);
        expect(failing.explained.allowed).toBe(false);
      });
    });
  }
});

// ── [#44501] the record under review is a `controlled_by_parent` detail ─────
//
//   qa_pa_account   private                      a_hidden (someone else's), a_own (the approver's)
//   qa_pa_request   controlled_by_parent → account   r_review, r_sibling under a_hidden; r_own under a_own
//   qa_pa_line      controlled_by_parent → request   one line per request
//   qa_pa_memo      controlled_by_parent → request, `writeRequiresMasterRead`: a writer needs READ on the request
//   qa_pa_task      controlled_by_parent → request, `ownerMayEdit`: its owner edits it with READ on the request
//   qa_pa_note      controlled_by_parent → line, `writeRequiresMasterRead`: two levels under the request
//   qa_pa_tag       controlled_by_parent → line, an OPTIONAL master: g_loose stands under none, the approver owns it
//
// The step waits on the approver for r_review alone. Before this, the vouched
// ids reached an approver whose sets grant no read on the object, and were then
// ANDed with the parent-derived scope, so either approver read zero rows.
const ACCOUNT = 'qa_pa_account';
const REQUEST = 'qa_pa_request';
const LINE = 'qa_pa_line';
const MEMO = 'qa_pa_memo';
const TASK = 'qa_pa_task';
const NOTE = 'qa_pa_note';
const TAG = 'qa_pa_tag';
const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, allowTransfer: true };

/** Every right on the request and what hangs off it, and read and edit on accounts: what hides or locks a row is its master. */
const HOLDER = { name: 'qa_pa_holder', label: 'Holder', objects: { [ACCOUNT]: { allowRead: true, allowEdit: true }, [REQUEST]: CRUD, [LINE]: CRUD, [MEMO]: CRUD, [TASK]: CRUD, [NOTE]: CRUD, [TAG]: CRUD } };
/** Every right but READ on the request and what hangs off it. */
const { allowRead: _read, ...WRITES } = CRUD;
const WRITER = { name: 'qa_pa_writer', label: 'Writer', objects: { [ACCOUNT]: { allowRead: true, allowEdit: true }, [REQUEST]: WRITES, [LINE]: WRITES, [MEMO]: WRITES, [TASK]: WRITES, [NOTE]: WRITES } };
/** Every right two levels under the request, none on the level between. */
const NOTE_HOLDER = { name: 'qa_pa_note_holder', label: 'Note holder', objects: { [ACCOUNT]: { allowRead: true }, [REQUEST]: { allowRead: true }, [NOTE]: CRUD, [TAG]: CRUD } };
/** Every right on lines, none on the request they stand under. */
const LINE_HOLDER = { name: 'qa_pa_line_holder', label: 'Line holder', objects: { [LINE]: CRUD } };
/** Every right on the memos and tasks of a request, none on the request. */
const MEMO_HOLDER = { name: 'qa_pa_memo_holder', label: 'Memo holder', objects: { [MEMO]: CRUD, [TASK]: CRUD } };
/** View All on the request; accounts readable row by row only. */
const REQUEST_VIEW_ALL = { name: 'qa_pa_request_view_all', label: 'Request View All', objects: { [ACCOUNT]: { allowRead: true }, [REQUEST]: { ...CRUD, viewAllRecords: true } } };
/** View All on the request and on the account: every master is unrestricted. */
const ALL_VIEW_ALL = { name: 'qa_pa_all_view_all', label: 'All View All', objects: { [ACCOUNT]: { allowRead: true, viewAllRecords: true }, [REQUEST]: { ...CRUD, viewAllRecords: true } } };

const master = (name: string, reference: string) => ({ name, type: 'master_detail', required: true, reference });
const REVIEW_FIXTURE: Partial<Fixture> = {
  permissions: [...PERMISSIONS, HOLDER, WRITER, NOTE_HOLDER, LINE_HOLDER, MEMO_HOLDER, REQUEST_VIEW_ALL, ALL_VIEW_ALL],
  objects: [
    SysRecordShare,
    { name: ACCOUNT, label: 'Account', sharingModel: 'private', fields: { name: textField('name') } },
    { name: REQUEST, label: 'Request', sharingModel: 'controlled_by_parent', fields: { name: textField('name'), approver: textField('approver'), account: master('account', ACCOUNT) } },
    { name: LINE, label: 'Line', sharingModel: 'controlled_by_parent', fields: { name: textField('name'), request: master('request', REQUEST) } },
    { name: MEMO, label: 'Memo', sharingModel: 'controlled_by_parent', sharing: { controlledByParent: { writeRequiresMasterRead: true } }, fields: { name: textField('name'), request: master('request', REQUEST) } },
    { name: TASK, label: 'Task', sharingModel: 'controlled_by_parent', sharing: { controlledByParent: { ownerMayEdit: true } }, fields: { name: textField('name'), request: master('request', REQUEST) } },
    { name: NOTE, label: 'Note', sharingModel: 'controlled_by_parent', sharing: { controlledByParent: { writeRequiresMasterRead: true } }, fields: { name: textField('name'), line: master('line', LINE) } },
    { name: TAG, label: 'Tag', sharingModel: 'controlled_by_parent', fields: { name: textField('name'), line: { ...master('line', LINE), required: false } } },
  ],
  seed: async (engine) => {
    const put = (object: string, row: Record<string, unknown>) =>
      engine.insert(object, { owner_id: 'u_submitter', organization_id: DEFAULT_ORGANIZATION_ID, name: String(row.id), ...row }, { context: SYS });
    await put(ACCOUNT, { id: 'a_hidden' });
    await put(ACCOUNT, { id: 'a_own', owner_id: 'u_approver' });
    await put(REQUEST, { id: 'r_review', account: 'a_hidden', approver: 'u_approver' });
    await put(REQUEST, { id: 'r_sibling', account: 'a_hidden', approver: 'u_approver' });
    await put(REQUEST, { id: 'r_own', account: 'a_own', approver: 'u_approver' });
    for (const id of ['r_review', 'r_sibling', 'r_own']) {
      await put(LINE, { id: `l_${id}`, request: id });
      await put(MEMO, { id: `m_${id}`, request: id });
      await put(TASK, { id: `t_${id}`, request: id, owner_id: 'u_approver' });
      await put(NOTE, { id: `n_${id}`, line: `l_${id}` });
      await put(TAG, { id: `g_${id}`, line: `l_${id}` });
    }
    await put(TAG, { id: 'g_loose', owner_id: 'u_approver' });
  },
};
const bootReview = async (pending = true, over: Partial<Fixture> = {}) => {
  const h = await boot({ ...REVIEW_FIXTURE, ...over });
  if (pending) h.vouched[REQUEST] = grantsOf([['r_review', ['req_review']]]);
  return h;
};
const holding = (set: string, userId = 'u_approver') => ({ ...ctxOf(userId), permissions: [set] });
/** The ids each door answers for `context` on `object`. */
async function rowsByDoor(h: Harness, object: string, context: any) {
  const ids = (rows: any) => (Array.isArray(rows) ? rows : []).map((r: any) => String(r.id)).sort();
  const filter = await h.plugin.getReadFilter(object, context);
  // A bypassing door hands the scope to the engine with the caller's context: the scope alone decides here.
  return {
    find: await outcome(async () => ids(await h.engine.find(object, { context }))),
    count: await outcome(async () => h.engine.count(object, { context })),
    underFilter: await outcome(async () => ids(await h.engine.find(object, { where: (filter ?? {}) as FilterCondition, context }))),
  };
}
/** The two approvers every pin is asked of: one whose sets grant the object, and one whose sets do not name it. */
const APPROVER_SETS = [HOLDER.name, NO_ORDER.name] as const;
const reads = (...ids: string[]) => ({
  find: { status: 200, value: ids }, count: { status: 200, value: ids.length }, underFilter: { status: 200, value: ids },
});

describe('[#44501] the record under review is read through a master the approver cannot read', () => {
  it('an approver who holds the object grant reads it by id, in a list and in a list filtered on the approver field, and nothing else opens', async () => {
    const h = await bootReview();
    const ctx = holding(HOLDER.name);
    expect(await rowsByDoor(h, REQUEST, ctx)).toEqual(reads('r_own', 'r_review'));
    expect((await h.engine.findOne(REQUEST, { where: { id: 'r_review' }, context: ctx }))?.id).toBe('r_review');
    expect(await h.engine.findOne(REQUEST, { where: { id: 'r_sibling' }, context: ctx }), 'another request of the same hidden account').toBeNull();
    const mine = await h.engine.find(REQUEST, { where: { approver: 'u_approver' }, context: ctx });
    expect(mine.map((r: any) => r.id).sort()).toEqual(['r_own', 'r_review']);
    // The master stays hidden.
    expect(await rowsByDoor(h, ACCOUNT, ctx)).toEqual(reads('a_own'));
  });

  it('an approver with no grant on the object reads it, and that record alone', async () => {
    const h = await bootReview();
    expect(await rowsByDoor(h, REQUEST, holding(NO_ORDER.name))).toEqual(reads('r_review'));
    expect((await outcome(() => h.engine.find(ACCOUNT, { context: holding(NO_ORDER.name) }))).status).toBe(403);
  });

  it('its own details follow it by the parent rule, for an approver who already holds read on the detail object', async () => {
    const h = await bootReview();
    expect(await rowsByDoor(h, LINE, holding(HOLDER.name))).toEqual(reads('l_r_own', 'l_r_review'));
    h.vouched[REQUEST] = new Map();
    expect(await rowsByDoor(h, LINE, holding(HOLDER.name)), 'and close with the step').toEqual(reads('l_r_own'));
  });

  it('explain says what the read door says, and names the approval request', async () => {
    const h = await bootReview();
    for (const set of [HOLDER.name, NO_ORDER.name]) {
      const of = async (recordId: string) => (await h.plugin.explainAccessForCaller({ object: REQUEST, operation: 'read', recordId }, holding(set))) as any;
      const review = await of('r_review');
      expect(review.record, set).toMatchObject({ recordId: 'r_review', visible: true });
      expect(review.layers.find((l: any) => l.layer === 'sharing').record.detail, set).toContain('approval request req_review');
      expect((await of('r_sibling')).record, set).toMatchObject({ recordId: 'r_sibling', visible: false });
    }
  });

  it('a derivation refused whole stays refused, the vouched record too: a master cycle, and an object with no master', async () => {
    const [LEFT, RIGHT, LOOSE] = ['qa_pa_left', 'qa_pa_right', 'qa_pa_loose'];
    const names = [LEFT, RIGHT, LOOSE];
    const set = { name: 'qa_pa_broken', label: 'Broken', objects: Object.fromEntries(names.map((n) => [n, CRUD])) };
    const h = await boot({
      permissions: [...PERMISSIONS, set],
      objects: [
        { name: LEFT, label: 'Left', sharingModel: 'controlled_by_parent', fields: { name: textField('name'), up: master('up', RIGHT) } },
        { name: RIGHT, label: 'Right', sharingModel: 'controlled_by_parent', fields: { name: textField('name'), up: master('up', LEFT) } },
        { name: LOOSE, label: 'Loose', sharingModel: 'controlled_by_parent', fields: { name: textField('name') } },
      ],
      seed: async (engine) => {
        for (const n of names) await engine.getDriverForObject(n)!.create(n, { id: 'x1', name: 'x1', ...(n === LOOSE ? {} : { up: 'x1' }), organization_id: DEFAULT_ORGANIZATION_ID });
      },
    });
    for (const n of names) {
      h.vouched[n] = grantsOf([['x1', ['req_x']]]);
      expect((await h.engine.find(n, { context: SYS })).length, `${n} holds the row`).toBe(1);
      expect(await rowsByDoor(h, n, holding(set.name)), n).toEqual(reads());
    }
  });

  it('nobody else gains a row: a person no step waits on, an agent acting for the approver, and the approver acting for someone else', async () => {
    const h = await bootReview();
    const sees = async (context: any) => {
      const { find, underFilter } = await rowsByDoor(h, REQUEST, context);
      return { find: (find.value ?? []).includes('r_review'), underFilter: (underFilter.value ?? []).includes('r_review') };
    };
    for (const set of APPROVER_SETS) {
      expect(await sees(holding(set)), `${set}: the control`).toEqual({ find: true, underFilter: true });
      expect(await sees(holding(set, 'u_stranger')), set).toEqual({ find: false, underFilter: false });
      expect(await sees({ ...holding(set, 'u_agent'), onBehalfOf: { userId: 'u_approver' } }), `${set}: an agent for the approver`).toEqual({ find: false, underFilter: false });
      expect(await sees({ ...holding(set), onBehalfOf: { userId: 'u_stranger' } }), `${set}: the approver for someone else`).toEqual({ find: false, underFilter: false });
    }
  });

  it('the organization wall and the object\'s own row rules still bound the vouched record', async () => {
    const OTHER_ORG = 'org_other';
    const walled = await bootReview(true, {
      posture: 'isolated',
      seed: async (engine) => {
        for (const [id, organization_id] of [['r_review', DEFAULT_ORGANIZATION_ID], ['r_there', OTHER_ORG]]) {
          await engine.getDriverForObject(REQUEST)!.create(REQUEST, { id, name: id, account: 'a_gone', owner_id: 'u_submitter', organization_id });
        }
      },
    });
    // Were the approvals service to vouch across organizations (it does not), the wall would still refuse the row.
    walled.vouched[REQUEST] = grantsOf([['r_review', ['req_review']], ['r_there', ['req_there']]]);
    for (const set of APPROVER_SETS) {
      expect(await rowsByDoor(walled, REQUEST, holding(set)), set).toEqual(reads('r_review'));
      expect(await rowsByDoor(walled, REQUEST, { ...holding(set), tenantId: OTHER_ORG }), `${set}, in the other organization`).toEqual(reads('r_there'));
    }
    const ruled = { ...HOLDER, name: 'qa_pa_ruled', rowLevelSecurity: [{ name: 'own_rows', object: REQUEST, operation: 'select', using: "name == 'r_own'" }] };
    const h = await bootReview(true, { permissions: [...REVIEW_FIXTURE.permissions!, ruled] });
    expect(await rowsByDoor(h, REQUEST, holding(ruled.name)), 'a row rule that leaves the record out').toEqual(reads('r_own'));
  });

  it('the step ends, or the approvals service fails, and the read goes with it', async () => {
    const h = await bootReview();
    expect(await rowsByDoor(h, REQUEST, holding(HOLDER.name))).toEqual(reads('r_own', 'r_review'));
    expect(await rowsByDoor(h, REQUEST, holding(NO_ORDER.name))).toEqual(reads('r_review'));
    h.vouched[REQUEST] = new Map();
    expect(await rowsByDoor(h, REQUEST, holding(HOLDER.name))).toEqual(reads('r_own'));
    expect((await outcome(() => h.engine.find(REQUEST, { context: holding(NO_ORDER.name) }))).status).toBe(403);
    h.approvals.pendingApproverReadGrants.mockImplementation(async () => { throw new Error('approver index unavailable'); });
    expect(await rowsByDoor(h, REQUEST, holding(HOLDER.name))).toEqual(reads('r_own'));
    expect((await outcome(() => h.engine.find(REQUEST, { context: holding(NO_ORDER.name) }))).status).toBe(403);
  });

  for (const set of [...APPROVER_SETS, WRITER.name, NOTE_HOLDER.name]) {
    it(`reads only, for ${set}: every write that lands nothing with no step waiting lands nothing while one waits`, async () => {
      const ctx = holding(set);
      const writes: Record<string, (h: Harness) => Promise<unknown>> = {
        'edit the record': (h) => h.engine.update(REQUEST, { id: 'r_review', name: 'x' }, { context: ctx }),
        'transfer the record': (h) => h.engine.update(REQUEST, { id: 'r_review', owner_id: 'u_approver' }, { context: ctx }),
        'delete the record': (h) => h.engine.delete(REQUEST, { where: { id: 'r_review' }, context: ctx }),
        'edit a line of it': (h) => h.engine.update(LINE, { id: 'l_r_review', name: 'x' }, { context: ctx }),
        'edit a memo of it, which needs READ on the record': (h) => h.engine.update(MEMO, { id: 'm_r_review', name: 'x' }, { context: ctx }),
        'edit a task they own under it, which needs READ on the record': (h) => h.engine.update(TASK, { id: 't_r_review', name: 'x' }, { context: ctx }),
        'add a line to it': (h) => h.engine.insert(LINE, { id: 'l_new', name: 'x', request: 'r_review' }, { context: ctx }),
        'add a memo to it, which needs READ on the record': (h) => h.engine.insert(MEMO, { id: 'm_new', name: 'x', request: 'r_review' }, { context: ctx }),
        'edit by a condition that matches it': (h) => h.engine.update(REQUEST, { name: 'x' }, { where: { name: 'r_review' }, multi: true, context: ctx } as any),
        'delete by a condition that matches it': (h) => h.engine.delete(REQUEST, { where: { name: 'r_review' }, multi: true, context: ctx } as any),
        'edit its lines by condition': (h) => h.engine.update(LINE, { name: 'x' }, { where: { request: 'r_review' }, multi: true, context: ctx } as any),
        'edit its lines by a condition on the line itself': (h) => h.engine.update(LINE, { name: 'x' }, { where: { name: 'l_r_review' }, multi: true, context: ctx } as any),
        'transfer a line of it': (h) => h.engine.update(LINE, { id: 'l_r_review', owner_id: 'u_approver' }, { context: ctx }),
        'move a line of it elsewhere': (h) => h.engine.update(LINE, { id: 'l_r_review', request: 'r_own' }, { context: ctx }),
        'move a line of another request under it': (h) => h.engine.update(LINE, { id: 'l_r_sibling', request: 'r_review' }, { context: ctx }),
        'delete a line of it': (h) => h.engine.delete(LINE, { where: { id: 'l_r_review' }, context: ctx }),
        'delete its lines by condition': (h) => h.engine.delete(LINE, { where: { request: 'r_review' }, multi: true, context: ctx } as any),
        'add several lines to it': (h) => h.engine.insert(LINE, [{ id: 'l_a', name: 'x', request: 'r_review' }, { id: 'l_b', name: 'x', request: 'r_review' }] as any, { context: ctx }),
        'delete a memo of it': (h) => h.engine.delete(MEMO, { where: { id: 'm_r_review' }, context: ctx }),
        'edit its memos by condition': (h) => h.engine.update(MEMO, { name: 'x' }, { where: { request: 'r_review' }, multi: true, context: ctx } as any),
        'edit their tasks under it by condition': (h) => h.engine.update(TASK, { name: 'x' }, { where: { request: 'r_review' }, multi: true, context: ctx } as any),
        'edit a note under a line of it, which needs READ on the line': (h) => h.engine.update(NOTE, { id: 'n_r_review', name: 'x' }, { context: ctx }),
        'add a note under a line of it, which needs READ on the line': (h) => h.engine.insert(NOTE, { id: 'n_new', name: 'x', line: 'l_r_review' }, { context: ctx }),
        'delete the notes under a line of it': (h) => h.engine.delete(NOTE, { where: { line: 'l_r_review' }, multi: true, context: ctx } as any),
      };
      const stored = async (h: Harness) => Object.fromEntries(await Promise.all([REQUEST, LINE, MEMO, TASK, NOTE].map(async (object) =>
        [object, (await h.engine.find(object, { context: SYS })).map((r: any) => `${r.id}=${r.name}/${r.owner_id}/${r.request ?? r.line ?? ''}`).sort()])));
      const [pending, none] = [await bootReview(), await bootReview(false)];
      const before = await stored(pending);
      for (const [what, write] of Object.entries(writes)) {
        const [a, b] = [await outcome(() => write(pending)), await outcome(() => write(none))];
        // By id, a holder's refusal turns from "not found" into "refused": the row is one they now read.
        // A line of another request, and a note under a line they do not hold, stay rows they do not read.
        const nowRead = !what.includes('another request') && !(set === NOTE_HOLDER.name && what.includes('a note'));
        if (b.status === 404 && nowRead) expect([a.status, a.code], what).toEqual([403, 'PERMISSION_DENIED']);
        else expect(a, what).toEqual(b);
        expect(await stored(pending), what).toEqual(before);
      }
      for (const object of [REQUEST, LINE, NOTE]) {
        expect(await pending.plugin.canExport(object, ctx), object).toBe(await none.plugin.canExport(object, ctx));
      }
      // The control: a write that lands with no step waiting lands on the same rows while one waits.
      if (set === HOLDER.name) {
        const bulk = (h: Harness) => h.engine.update(REQUEST, { name: 'bulk' }, { where: { approver: 'u_approver' }, multi: true, context: ctx } as any);
        await Promise.all([bulk(pending), bulk(none)]);
        expect(await stored(pending)).toEqual(await stored(none));
        expect((await stored(pending))[REQUEST].map((r: string) => r.split('/')[0])).toEqual(['r_own=bulk', 'r_review=r_review', 'r_sibling=r_sibling']);
      }
    });
  }

  it('a View All reader on the slate loses no row to it: with a hidden master they gain the record, with every master open they still read a record whose master is gone', async () => {
    const h = await bootReview();
    expect(await rowsByDoor(h, REQUEST, holding(REQUEST_VIEW_ALL.name))).toEqual(reads('r_own', 'r_review'));
    // A request whose account is gone: View All reads it when no hop restricts them.
    await h.engine.getDriverForObject(REQUEST)!.create(REQUEST, { id: 'r_orphan', name: 'r_orphan', account: 'a_gone', owner_id: 'u_submitter', organization_id: DEFAULT_ORGANIZATION_ID });
    const all = reads('r_orphan', 'r_own', 'r_review', 'r_sibling');
    expect(await rowsByDoor(h, REQUEST, holding(ALL_VIEW_ALL.name))).toEqual(all);
    h.vouched[REQUEST] = new Map();
    expect(await rowsByDoor(h, REQUEST, holding(ALL_VIEW_ALL.name)), 'the control: the same reader with no step waiting').toEqual(all);
  });
});

// ── [#44501 · ruling 8067048813] the details directly under the record under
//    review, for an approver whose sets grant no read on the detail object ────
describe('[#44501] the details directly under the record under review, with no grant on the detail object', () => {
  const NONE = holding(NO_ORDER.name);
  const refusedByEveryDoor = async (h: Harness, object: string, context: any, why: string) => {
    for (const read of [
      () => h.engine.find(object, { context }),
      () => h.engine.findOne(object, { where: { name: 'any' }, context }),
      () => h.engine.count(object, { context }),
      () => h.engine.aggregate(object, { aggregations: [{ function: 'count', alias: 'n' }], context }),
    ]) {
      const got = await outcome<unknown>(read);
      expect([got.status, got.code], why).toEqual([403, 'PERMISSION_DENIED']);
    }
    expect(await h.plugin.canReadObject(object, context), why).toBe(false);
    expect(((await h.plugin.explainAccessForCaller({ object, operation: 'read' }, context)) as any).allowed, why).toBe(false);
  };

  it('reads them through every door, and no detail of another request', async () => {
    const h = await bootReview();
    for (const [object, row] of [[LINE, 'l_r_review'], [MEMO, 'm_r_review'], [TASK, 't_r_review']] as const) {
      expect(await rowsByDoor(h, object, NONE), object).toEqual(reads(row));
      expect((await h.engine.findOne(object, { where: { id: row }, context: NONE }))?.id).toBe(row);
      expect(await h.engine.findOne(object, { where: { id: row.replace('review', 'sibling') }, context: NONE }), 'a sibling request, by id').toBeNull();
      const sibling = await h.engine.find(object, { where: { request: 'r_sibling' }, context: NONE });
      expect(sibling, 'a sibling request, by its parent').toEqual([]);
      const counted: any = await h.engine.aggregate(object, { aggregations: [{ function: 'count', alias: 'n' }], context: NONE });
      expect(Number(counted[0].n), 'aggregate').toBe(1);
      expect(await h.plugin.canReadObject(object, NONE)).toBe(true);
    }
  });

  it('explain says what the read door says, and names the approval request', async () => {
    const h = await bootReview();
    const of = async (recordId: string) => (await h.plugin.explainAccessForCaller({ object: LINE, operation: 'read', recordId }, NONE)) as any;
    const review = await of('l_r_review');
    expect(review.allowed).toBe(true);
    expect(review.record).toMatchObject({ recordId: 'l_r_review', visible: true });
    const crud = review.layers.find((l: any) => l.layer === 'object_crud');
    expect(crud.verdict).toBe('grants');
    expect(crud.detail).toContain('approval request req_review');
    expect(crud.detail, 'and the record they stand under').toContain(`'${REQUEST}'`);
    expect((await of('l_r_sibling')).record).toMatchObject({ recordId: 'l_r_sibling', visible: false });
    for (const operation of ['create', 'update', 'delete', 'transfer', 'export']) {
      expect(((await h.plugin.explainAccessForCaller({ object: LINE, operation } as any, NONE)) as any).allowed, operation).toBe(false);
    }
  });

  it('one level: what hangs off a detail stays closed, to an approver with no grant and to one whose sets grant that level alone', async () => {
    const h = await bootReview();
    await refusedByEveryDoor(h, NOTE, NONE, 'no grant');
    // The level between is open to them, by the record under review alone.
    const ctx = holding(NOTE_HOLDER.name);
    expect(await rowsByDoor(h, LINE, ctx)).toEqual(reads('l_r_review'));
    // They read a second request, of their own account; a door that runs the scope as the system is still held to the one under review.
    const lines = await h.engine.find(LINE, { where: (await h.plugin.getReadFilter(LINE, ctx)) as FilterCondition, context: SYS });
    expect(lines.map((r: any) => r.id), 'getReadFilter carries the confinement itself').toEqual(['l_r_review']);
    expect(await rowsByDoor(h, NOTE, ctx)).toEqual(reads());
    expect(await rowsByDoor(h, TAG, ctx), 'their own tag that stands under no line').toEqual(reads('g_loose'));
    const none = await bootReview(false);
    expect(await rowsByDoor(none, NOTE, ctx), 'the control: as with no step waiting').toEqual(reads());
    expect(await rowsByDoor(none, TAG, ctx)).toEqual(reads('g_loose'));
    // A step that waits on them for the line itself opens what stands directly under that line.
    h.vouched[LINE] = grantsOf([['l_r_sibling', ['req_line']]]);
    expect(await rowsByDoor(h, NOTE, holding(NOTE_HOLDER.name))).toEqual(reads('n_r_sibling'));
    expect(await rowsByDoor(h, NOTE, { ...NONE })).toEqual(reads('n_r_sibling'));
    expect(await rowsByDoor(h, LINE, { ...NONE }), 'a line under review, and the lines of the request under review').toEqual(reads('l_r_review', 'l_r_sibling'));
  });

  it('an approver who holds read on both levels reads both, by the parent rule, as before', async () => {
    const h = await bootReview();
    expect(await rowsByDoor(h, NOTE, holding(HOLDER.name))).toEqual(reads('n_r_own', 'n_r_review'));
  });

  it('a caller that applies no row scope asks `byGrant`: no to the record under review and to its details, yes to whoever holds the grant', async () => {
    const h = await bootReview();
    for (const object of [REQUEST, LINE]) {
      expect(await h.plugin.canReadObject(object, NONE), `${object}: as a read`).toBe(true);
      expect(await h.plugin.canReadObject(object, NONE, { byGrant: true }), `${object}: by a grant`).toBe(false);
      expect(await h.security.canReadObject(object, NONE, { byGrant: true }), `${object}: the registered service`).toBe(false);
      expect(await h.plugin.canReadObject(object, NONE, { byGrant: false }), `${object}: the argument given, not asking`).toBe(true);
      for (const context of [holding(HOLDER.name), holding(HOLDER.name, 'u_stranger'), SYS]) {
        expect(await h.plugin.canReadObject(object, context, { byGrant: true }), `${object}: ${JSON.stringify(context)}`).toBe(true);
      }
    }
    h.vouched[ACCOUNT] = grantsOf([['a_hidden', ['req_account']]]);
    const fresh = { ...NONE };
    expect([await h.plugin.canReadObject(ACCOUNT, fresh), await h.plugin.canReadObject(ACCOUNT, fresh, { byGrant: true })], 'a private record').toEqual([true, false]);
  });

  it('the read holds nothing against other writers (`lockRows`), the record and its details alike', async () => {
    const h = await bootReview();
    const refused = { status: 403, code: 'PERMISSION_DENIED' };
    for (const set of [NO_ORDER.name, WRITER.name]) {
      for (const [object, id] of [[REQUEST, 'r_review'], [LINE, 'l_r_review']]) {
        expect(await h.engine.find(object, { where: { id }, context: holding(set) }), `${set}: reads ${id}`).toHaveLength(1);
        expect(await outcome(() => h.engine.transaction(async (context: any) =>
          h.engine.find(object, { where: { id } }, { context, lockRows: true }), holding(set) as any)), `${set}: ${id}`).toMatchObject(refused);
      }
    }
  });

  it('the same for a record under review that is `private`: its own details, one level, read only, for the life of the step', async () => {
    const h = await bootReview(false);
    h.vouched[ACCOUNT] = grantsOf([['a_hidden', ['req_account']]]);
    expect(await rowsByDoor(h, ACCOUNT, NONE), 'the account itself').toEqual(reads('a_hidden'));
    expect(await rowsByDoor(h, REQUEST, NONE), 'its requests, and none of another account').toEqual(reads('r_review', 'r_sibling'));
    expect(await h.engine.findOne(REQUEST, { where: { id: 'r_own' }, context: NONE })).toBeNull();
    expect(((await h.plugin.explainAccessForCaller({ object: REQUEST, operation: 'read', recordId: 'r_review' }, NONE)) as any).record).toMatchObject({ visible: true });
    await refusedByEveryDoor(h, LINE, NONE, 'the lines of its requests, two levels down');
    // A grant on the lines alone does not reach them through the requests.
    expect(await rowsByDoor(h, LINE, holding(LINE_HOLDER.name))).toEqual(reads());
    for (const context of [holding(NO_ORDER.name, 'u_stranger'), { ...NONE, onBehalfOf: { userId: 'u_stranger' } }, { ...holding(NO_ORDER.name, 'u_agent'), onBehalfOf: { userId: 'u_approver' } }]) {
      await refusedByEveryDoor(h, REQUEST, context, JSON.stringify(context));
    }
    for (const write of [
      () => h.engine.update(REQUEST, { id: 'r_review', name: 'x' }, { context: NONE }),
      () => h.engine.update(REQUEST, { id: 'r_review', owner_id: 'u_approver' }, { context: NONE }),
      () => h.engine.update(REQUEST, { name: 'x' }, { where: { account: 'a_hidden' }, multi: true, context: NONE } as any),
      () => h.engine.insert(REQUEST, { id: 'r_new', name: 'x', account: 'a_hidden' }, { context: NONE }),
      () => h.engine.delete(REQUEST, { where: { id: 'r_review' }, context: NONE }),
      () => h.engine.delete(REQUEST, { where: { account: 'a_hidden' }, multi: true, context: NONE } as any),
    ]) {
      const got = await outcome<unknown>(write);
      expect([got.status, got.code]).toEqual([403, 'PERMISSION_DENIED']);
    }
    expect((await h.engine.find(REQUEST, { context: SYS })).map((r: any) => `${r.id}=${r.name}/${r.owner_id}`).sort())
      .toEqual(['r_own=r_own/u_submitter', 'r_review=r_review/u_submitter', 'r_sibling=r_sibling/u_submitter']);
    expect(await h.plugin.canExport(REQUEST, NONE)).toBe(false);
    h.vouched[ACCOUNT] = new Map();
    await refusedByEveryDoor(h, REQUEST, { ...NONE }, 'the step ended');
  });

  it('a detail read this way is no master a write may stand on: what asks for READ on it answers as if no step waited', async () => {
    const [pending, none] = [await bootReview(false), await bootReview(false)];
    pending.vouched[ACCOUNT] = grantsOf([['a_hidden', ['req_account']]]);
    const ctx = holding(MEMO_HOLDER.name);
    expect(await rowsByDoor(pending, REQUEST, ctx), 'the scene: they read the request').toEqual(reads('r_review', 'r_sibling'));
    const writes: Record<string, (h: Harness) => Promise<unknown>> = {
      'add a memo': (h) => h.engine.insert(MEMO, { id: 'm_new', name: 'x', request: 'r_review' }, { context: ctx }),
      'edit a memo': (h) => h.engine.update(MEMO, { id: 'm_r_review', name: 'x' }, { context: ctx }),
      'edit the memos by condition': (h) => h.engine.update(MEMO, { name: 'x' }, { where: { request: 'r_review' }, multi: true, context: ctx } as any),
      'edit their own task': (h) => h.engine.update(TASK, { id: 't_r_review', name: 'x' }, { context: ctx }),
      'delete a memo': (h) => h.engine.delete(MEMO, { where: { id: 'm_r_review' }, context: ctx }),
    };
    for (const [what, write] of Object.entries(writes)) {
      expect(await outcome(() => write(pending)), what).toEqual(await outcome(() => write(none)));
    }
    const stored = async (object: string) => (await pending.engine.find(object, { context: SYS })).map((r: any) => `${r.id}=${r.name}`).sort();
    expect(await stored(MEMO)).toEqual(['m_r_own=m_r_own', 'm_r_review=m_r_review', 'm_r_sibling=m_r_sibling']);
    expect(await stored(TASK)).toEqual(['t_r_own=t_r_own', 't_r_review=t_r_review', 't_r_sibling=t_r_sibling']);
  });

  /** The review fixture with more objects, and more rows of them. */
  const bootWith = (objects: any[], rows: Array<[string, Record<string, unknown>]>, permissions: any[] = []) => bootReview(true, {
    permissions: [...REVIEW_FIXTURE.permissions!, ...permissions],
    objects: [...REVIEW_FIXTURE.objects!, ...objects],
    seed: async (engine) => {
      await REVIEW_FIXTURE.seed!(engine);
      for (const [object, row] of rows) {
        await engine.insert(object, { name: row.id, owner_id: 'u_submitter', organization_id: DEFAULT_ORGANIZATION_ID, ...row }, { context: SYS });
      }
    },
  });

  it('the master of the record under review, a detail with a sharing model of its own, and a detail of another master that only refers to it stay closed', async () => {
    const [LOG, MENTION] = ['qa_pa_log', 'qa_pa_mention'];
    const h = await bootWith([
      { name: LOG, label: 'Log', sharingModel: 'private', fields: { name: textField('name'), request: master('request', REQUEST) } },
      { name: MENTION, label: 'Mention', sharingModel: 'controlled_by_parent', fields: { name: textField('name'), account: master('account', ACCOUNT), request: { name: 'request', type: 'lookup', reference: REQUEST } } },
    ], [[LOG, { id: 'log1', request: 'r_review' }], [MENTION, { id: 'men1', account: 'a_hidden', request: 'r_review' }]]);
    await refusedByEveryDoor(h, ACCOUNT, NONE, 'the master');
    await refusedByEveryDoor(h, LOG, NONE, 'a detail that is not controlled by its parent');
    await refusedByEveryDoor(h, MENTION, NONE, 'a plain lookup to the record');
  });

  it('the detail object\'s other gates stay: a capability it requires, its own row rules, its field permissions, and an `internal` field', async () => {
    const [GATED, RULED, SECRET] = ['qa_pa_gated', 'qa_pa_ruled_line', 'qa_pa_secret'];
    const detail = (name: string, over: Record<string, unknown> = {}, fields: Record<string, unknown> = {}) =>
      ({ name, label: name, sharingModel: 'controlled_by_parent', ...over, fields: { name: textField('name'), request: master('request', REQUEST), ...fields } });
    const set = { ...NO_ORDER, name: 'qa_pa_gates', rowLevelSecurity: [{ name: 'some_rows', object: RULED, operation: 'select', using: "name == 'shown'" }] };
    const h = await bootWith([
      detail(GATED, { requiredPermissions: ['qa_pa_capability'] }),
      detail(RULED),
      detail(SECRET, {}, { cost: { ...textField('cost'), requiredPermissions: ['qa_pa_capability'] }, digest: { ...textField('digest'), internal: true } }),
    ], [
      [GATED, { id: 'gated1', request: 'r_review' }],
      [RULED, { id: 'shown', request: 'r_review' }], [RULED, { id: 'ruled_out', request: 'r_review' }],
      [SECRET, { id: 'secret1', request: 'r_review', cost: 'forty', digest: 'd1' }],
    ], [set]);
    const ctx = holding(set.name);
    await refusedByEveryDoor(h, GATED, ctx, 'a capability the object requires');
    expect(await rowsByDoor(h, RULED, ctx), 'its own row rule').toEqual(reads('shown'));
    const read = (fields?: string[]) => outcome(async () =>
      (await h.engine.find(SECRET, { ...(fields ? { fields } : {}), context: ctx })).map((row: any) => [row.id, 'cost' in row, 'digest' in row]));
    expect(await read(), 'a field that requires a capability, and an internal one').toEqual({ status: 200, value: [['secret1', false, false]] });
    expect(await read(['id', 'digest']), 'the internal one, asked for by name').toEqual({ status: 200, value: [['secret1', false, false]] });
    expect(await read(['id', 'cost']), 'the gated one, asked for by name').toEqual({ status: 200, value: [['secret1', false, false]] });
    const [stored]: any[] = await h.engine.getDriverForObject(SECRET)!.find(SECRET, { where: {} });
    expect([stored.cost, stored.digest], 'the control: both are stored').toEqual(['forty', 'd1']);
  });

  it('what reaches a detail through another object is held to the same rows: $expand, a condition through a reference, a computed field', async () => {
    const PIN = 'qa_pa_pin';
    const set = { ...NO_ORDER, name: 'qa_pa_pin_reader', objects: { [PIN]: { allowRead: true } } };
    const objects = [{
      name: PIN, label: 'Pin', sharingModel: 'public_read',
      fields: {
        name: textField('name'),
        line: { name: 'line', type: 'lookup', reference: LINE },
        line_name: { name: 'line_name', type: 'formula', returnType: 'text', expression: 'record.line.name' },
      },
    }];
    const h = await bootWith(objects, [[PIN, { id: 'p_review', line: 'l_r_review' }], [PIN, { id: 'p_sibling', line: 'l_r_sibling' }]], [set]);
    const answers = async () => {
      const ctx = holding(set.name);
      const rows: any[] = await h.engine.find(PIN, { expand: { line: { object: LINE } }, context: ctx });
      const through = async (name: string) => outcome(async () => (await h.engine.find(PIN, { where: { 'line.name': name } as any, context: ctx })).map((r: any) => r.id));
      return {
        expanded: Object.fromEntries(rows.map((r) => [r.id, r.line?.name ?? r.line])),
        computed: rows.some((r) => r.line_name != null),
        sibling: await through('l_r_sibling'),
      };
    };
    const system: any[] = await h.engine.find(PIN, { context: SYS });
    expect(system.map((r) => r.line_name).sort(), 'the control: the field computes').toEqual(['l_r_review', 'l_r_sibling']);
    const pending = await answers();
    expect(pending.expanded).toEqual({ p_review: 'l_r_review', p_sibling: 'l_r_sibling' });
    const sibling: any = (await h.engine.find(PIN, { where: { id: 'p_sibling' }, expand: { line: { object: LINE } }, context: holding(set.name) }))[0];
    expect(typeof sibling.line, 'the sibling\'s line stays the bare id').toBe('string');
    const review: any = (await h.engine.find(PIN, { where: { id: 'p_review' }, expand: { line: { object: LINE } }, context: holding(set.name) }))[0];
    expect(review.line, 'the line under review is expanded').toMatchObject({ id: 'l_r_review', name: 'l_r_review' });
    expect(pending.computed, 'a field computed from any line is not served').toBe(false);
    h.vouched[REQUEST] = new Map();
    const none = await answers();
    expect(none.computed).toBe(false);
    expect(pending.sibling, 'a condition on a line they do not read answers as with no step waiting').toEqual(none.sibling);
  });

  it('nobody else gains a row: a person no step waits on, an agent acting for the approver, and the approver acting for someone else', async () => {
    const h = await bootReview();
    expect(await h.plugin.canReadObject(LINE, NONE), 'the control').toBe(true);
    for (const context of [
      holding(NO_ORDER.name, 'u_stranger'),
      { ...holding(NO_ORDER.name, 'u_agent'), onBehalfOf: { userId: 'u_approver' } },
      { ...NONE, onBehalfOf: { userId: 'u_stranger' } },
      { ...NONE, onBehalfOf: { userId: 'u_approver' } },
    ]) await refusedByEveryDoor(h, LINE, context, JSON.stringify(context));
  });

  it('the organization wall and the row rules of the record under review still bound its details', async () => {
    const OTHER_ORG = 'org_other';
    const walled = await bootReview(true, {
      posture: 'isolated',
      seed: async (engine) => {
        for (const [id, organization_id] of [['r_review', DEFAULT_ORGANIZATION_ID], ['r_there', OTHER_ORG]]) {
          const row = { name: id, owner_id: 'u_submitter', organization_id };
          await engine.getDriverForObject(REQUEST)!.create(REQUEST, { ...row, id, account: 'a_gone' });
          await engine.getDriverForObject(LINE)!.create(LINE, { ...row, id: `l_${id}`, request: id });
        }
      },
    });
    walled.vouched[REQUEST] = grantsOf([['r_review', ['req_review']], ['r_there', ['req_there']]]);
    expect(await rowsByDoor(walled, LINE, NONE)).toEqual(reads('l_r_review'));
    expect(await rowsByDoor(walled, LINE, { ...NONE, tenantId: OTHER_ORG }), 'in the other organization').toEqual(reads('l_r_there'));
    const ruled = { ...NO_ORDER, name: 'qa_pa_ruled_none', rowLevelSecurity: [{ name: 'own_rows', object: REQUEST, operation: 'select', using: "name == 'r_own'" }] };
    const h = await bootReview(true, { permissions: [...REVIEW_FIXTURE.permissions!, ruled] });
    expect(await rowsByDoor(h, REQUEST, holding(ruled.name)), 'the record a row rule leaves out').toEqual(reads());
    expect(await rowsByDoor(h, LINE, holding(ruled.name)), 'and its lines').toEqual(reads());
  });

  it('the step ends, moves to someone else, or the approvals service fails, and the read goes with it', async () => {
    const h = await bootReview();
    expect(await rowsByDoor(h, LINE, { ...NONE })).toEqual(reads('l_r_review'));
    h.vouched[REQUEST] = new Map();
    await refusedByEveryDoor(h, LINE, { ...NONE }, 'ended');
    h.vouched[REQUEST] = grantsOf([['r_review', ['req_review']]]);
    expect(await rowsByDoor(h, LINE, { ...NONE })).toEqual(reads('l_r_review'));
    h.approvals.pendingApproverReadGrants.mockImplementation(async (object: string, context: any) =>
      String(context?.userId) === 'u_stranger' ? (h.vouched[object] ?? new Map()) : new Map());
    await refusedByEveryDoor(h, LINE, { ...NONE }, 'handed to someone else');
    expect(await rowsByDoor(h, LINE, holding(NO_ORDER.name, 'u_stranger')), 'who reads them now').toEqual(reads('l_r_review'));
    h.approvals.pendingApproverReadGrants.mockImplementation(async () => { throw new Error('approver index unavailable'); });
    await refusedByEveryDoor(h, LINE, { ...NONE }, 'the service fails');
  });
});

// ── a step on a record that is read by its own sharing model ────────────────
//
//   qa_pw_<model>         the record: private, public_read or public_read_write, open to share links
//   qa_pw_<model>_memo    controlled_by_parent → record, `writeRequiresMasterRead`
//   qa_pw_<model>_task    controlled_by_parent → record, `ownerMayEdit`; the approver owns t_review
//
// `d_review` is someone else's and the step waits on it; `d_own` is the
// approver's; `d_shared` and `d_ruled` reach them by a share and by a rule.
const MODELS = ['private', 'public_read', 'public_read_write'] as const;
const reviewed = (model: string) => `qa_pw_${model}`;
const memoOf = (record: string) => `${record}_memo`;
const taskOf = (record: string) => `${record}_task`;
const onDetails = (record: Record<string, boolean> | null, detail: Record<string, boolean>) =>
  Object.fromEntries(MODELS.map(reviewed).flatMap((r) => [...(record ? [[r, record]] : []), [memoOf(r), detail], [taskOf(r), detail]]));
const DETAIL_WRITER = { name: 'qa_pw_detail_writer', label: 'Every right on the details, none on the record', objects: onDetails(null, CRUD) };
const RECORD_READER = { name: 'qa_pw_record_reader', label: 'Every right on the details, read on the record', objects: onDetails({ allowRead: true }, CRUD) };
const DETAIL_CREATOR = { name: 'qa_pw_detail_creator', label: 'Create on the details alone', objects: onDetails(null, { allowCreate: true }) };
const RECORD_VIEW_ALL = { name: 'qa_pw_record_view_all', label: 'View All on the record', objects: onDetails({ allowRead: true, viewAllRecords: true }, CRUD) };

const bootReviewed = async (waitingOn: readonly string[]) => {
  const h = await boot({
    permissions: [...PERMISSIONS, DETAIL_WRITER, RECORD_READER, DETAIL_CREATOR, RECORD_VIEW_ALL],
    objects: [SysRecordShare, SysShareLink, ...MODELS.flatMap((model) => {
      const record = reviewed(model);
      const detail = (name: string, controlledByParent: Record<string, boolean>) =>
        ({ name, label: name, sharingModel: 'controlled_by_parent', sharing: { controlledByParent }, fields: { name: textField('name'), record: master('record', record) } });
      return [
        { name: record, label: record, sharingModel: model, publicSharing: { enabled: true }, fields: { name: textField('name') } },
        detail(memoOf(record), { writeRequiresMasterRead: true }),
        detail(taskOf(record), { ownerMayEdit: true }),
      ];
    })],
    seed: async (engine) => {
      const put = (object: string, row: Record<string, unknown>) =>
        engine.insert(object, { owner_id: 'u_submitter', organization_id: DEFAULT_ORGANIZATION_ID, name: String(row.id), ...row }, { context: SYS });
      for (const record of MODELS.map(reviewed)) {
        for (const id of ['review', 'own', 'shared', 'ruled']) {
          await put(record, { id: `d_${id}`, owner_id: id === 'own' ? 'u_approver' : 'u_submitter' });
          await put(memoOf(record), { id: `m_${id}`, record: `d_${id}` });
          await put(memoOf(record), { id: `m_${id}_2`, record: `d_${id}` });
          await put(taskOf(record), { id: `t_${id}`, record: `d_${id}`, owner_id: 'u_approver' });
        }
      }
      for (const source of ['manual', 'rule']) {
        await engine.insert('sys_record_share', {
          id: `s_${source}`, object_name: reviewed('private'), record_id: source === 'rule' ? 'd_ruled' : 'd_shared', recipient_type: 'user',
          recipient_id: 'u_approver', access_level: 'read', source, organization_id: DEFAULT_ORGANIZATION_ID,
        }, { context: SYS });
      }
    },
  });
  for (const record of MODELS.map(reviewed)) h.vouched[record] = grantsOf(waitingOn.map((id) => [id, [`req_${id}`]]));
  const links = new ShareLinkService({ engine: h.engine as any });
  const mint = (object: string, recordId: string, context: any) => links.createLink({ object, recordId }, context).then((link) => link.record_id);
  const stored = async (record: string) => Object.fromEntries(await Promise.all([record, memoOf(record), taskOf(record), 'sys_share_link'].map(async (object) =>
    [object, (await h.engine.find(object, { context: SYS })).map((r: any) => `${r.id && object !== 'sys_share_link' ? r.id : r.record_id}=${r.name ?? ''}/${r.record ?? ''}`).sort()])));
  return { ...h, mint, stored };
};
type Reviewed = Awaited<ReturnType<typeof bootReviewed>>;

/** Every write that asks whether the caller reads the record `id`; the last two leave nothing of `id` to write. */
const writesThatNeedTheRecord = (record: string, id: string, ctx: any): Record<string, (h: Reviewed) => Promise<unknown>> => {
  const [memo, task, key] = [memoOf(record), taskOf(record), id.slice(2)];
  return {
    'edit a memo': (h) => h.engine.update(memo, { id: `m_${key}`, name: 'x' }, { context: ctx }),
    'edit the memos by condition': (h) => h.engine.update(memo, { name: 'y' }, { where: { record: id }, multi: true, context: ctx } as any),
    'add a memo': (h) => h.engine.insert(memo, { id: 'm_new', name: 'x', record: id }, { context: ctx }),
    'add memos in one call': (h) => h.engine.insert(memo, [{ id: 'm_a', name: 'x', record: id }, { id: 'm_b', name: 'x', record: id }] as any, { context: ctx }),
    'edit a task they own': (h) => h.engine.update(task, { id: `t_${key}`, name: 'x' }, { context: ctx }),
    'mint a share link': (h) => h.mint(record, id, ctx),
    'move a memo away': (h) => h.engine.update(memo, { id: `m_${key}_2`, record: 'd_own' }, { context: ctx }),
    'move a memo under it': (h) => h.engine.update(memo, { id: 'm_own_2', record: id }, { context: ctx }),
    'delete a memo': (h) => h.engine.delete(memo, { where: { id: `m_${key}` }, context: ctx }),
    'delete the memos by condition': (h) => h.engine.delete(memo, { where: { record: id }, multi: true, context: ctx } as any),
  };
};

describe('a step on a record opens its read, and no write that needs READ on it', () => {
  for (const [model, sets] of [
    ['private', [DETAIL_WRITER, RECORD_READER, DETAIL_CREATOR]],
    ['public_read', [DETAIL_WRITER, DETAIL_CREATOR]],
    ['public_read_write', [DETAIL_WRITER, DETAIL_CREATOR]],
  ] as const) {
    for (const set of sets) {
      it(`${model} record, ${set.label.toLowerCase()}: each write answers as if no step waited, and nothing lands`, async () => {
        const [record, ctx] = [reviewed(model), holding(set.name)];
        const [waiting, none] = [await bootReviewed(['d_review']), await bootReviewed([])];
        expect(await waiting.engine.findOne(record, { where: { id: 'd_review' }, context: ctx }), 'the scene: the step opens the read').toMatchObject({ id: 'd_review' });
        const before = await waiting.stored(record);
        for (const [what, write] of Object.entries(writesThatNeedTheRecord(record, 'd_review', ctx))) {
          const [a, b] = [await outcome(() => write(waiting)), await outcome(() => write(none))];
          // By id, "not found" becomes "refused": the row is one they now read. The memo of their own record is not.
          if (b.status === 404 && what !== 'move a memo under it') expect.soft([a.status, a.code], what).toEqual([403, 'PERMISSION_DENIED']);
          else expect.soft(a, what).toEqual(b);
          expect.soft(await waiting.stored(record), `${what}: stored`).toEqual(before);
        }
        const explained = async (h: Reviewed) => {
          const answer = (await h.plugin.explainAccessForCaller({ object: memoOf(record), operation: 'update', recordId: 'm_review' }, ctx)) as any;
          return [answer.allowed, answer.record?.visible];
        };
        expect.soft(await explained(waiting), 'explain says what the write door says').toEqual(await explained(none));
      });
    }
  }

  for (const [right, model, id, set] of [
    ['they own it', 'private', 'd_own', RECORD_READER],
    ['it is shared with them', 'private', 'd_shared', RECORD_READER],
    ['a sharing rule opens it', 'private', 'd_ruled', RECORD_READER],
    ['they hold View All', 'private', 'd_review', RECORD_VIEW_ALL],
    ['its model opens it to whoever holds read', 'public_read', 'd_review', RECORD_READER],
    ['its model opens it to whoever holds read', 'public_read_write', 'd_review', RECORD_READER],
  ] as const) {
    it(`who reads the ${model} record by another right (${right}) keeps every write, a step waiting on them or not`, async () => {
      const [record, ctx] = [reviewed(model), holding(set.name)];
      const [waiting, none] = [await bootReviewed([id]), await bootReviewed([])];
      for (const [what, write] of Object.entries(writesThatNeedTheRecord(record, id, ctx))) {
        const [a, b] = [await outcome(() => write(waiting)), await outcome(() => write(none))];
        expect([a.status, a.code, b.status, b.code], what).toEqual([200, undefined, 200, undefined]);
        expect(await waiting.stored(record), `${what}: stored`).toEqual(await none.stored(record));
      }
      expect((await waiting.stored(record)).sys_share_link, 'the link was minted').toHaveLength(1);
    });
  }
});
