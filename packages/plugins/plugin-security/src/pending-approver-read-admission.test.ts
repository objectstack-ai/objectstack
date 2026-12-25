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
//      wait on them.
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
import { SharingService, SysRecordShare, buildSharingMiddleware } from '@objectstack/plugin-sharing';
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
  return { engine, plugin, approvals, vouched };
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
//
// The step waits on the approver for r_review alone. Before this, the vouched
// ids reached an approver whose sets grant no read on the object, and were then
// ANDed with the parent-derived scope, so either approver read zero rows.
const ACCOUNT = 'qa_pa_account';
const REQUEST = 'qa_pa_request';
const LINE = 'qa_pa_line';
const MEMO = 'qa_pa_memo';
const TASK = 'qa_pa_task';
const CRUD = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, allowTransfer: true };

/** Every right on the request and what hangs off it, and read and edit on accounts: what hides or locks a row is its master. */
const HOLDER = { name: 'qa_pa_holder', label: 'Holder', objects: { [ACCOUNT]: { allowRead: true, allowEdit: true }, [REQUEST]: CRUD, [LINE]: CRUD, [MEMO]: CRUD, [TASK]: CRUD } };
/** View All on the request; accounts readable row by row only. */
const REQUEST_VIEW_ALL = { name: 'qa_pa_request_view_all', label: 'Request View All', objects: { [ACCOUNT]: { allowRead: true }, [REQUEST]: { ...CRUD, viewAllRecords: true } } };
/** View All on the request and on the account: every master is unrestricted. */
const ALL_VIEW_ALL = { name: 'qa_pa_all_view_all', label: 'All View All', objects: { [ACCOUNT]: { allowRead: true, viewAllRecords: true }, [REQUEST]: { ...CRUD, viewAllRecords: true } } };

const master = (name: string, reference: string) => ({ name, type: 'master_detail', required: true, reference });
const REVIEW_FIXTURE: Partial<Fixture> = {
  permissions: [...PERMISSIONS, HOLDER, REQUEST_VIEW_ALL, ALL_VIEW_ALL],
  objects: [
    SysRecordShare,
    { name: ACCOUNT, label: 'Account', sharingModel: 'private', fields: { name: textField('name') } },
    { name: REQUEST, label: 'Request', sharingModel: 'controlled_by_parent', fields: { name: textField('name'), approver: textField('approver'), account: master('account', ACCOUNT) } },
    { name: LINE, label: 'Line', sharingModel: 'controlled_by_parent', fields: { name: textField('name'), request: master('request', REQUEST) } },
    { name: MEMO, label: 'Memo', sharingModel: 'controlled_by_parent', sharing: { controlledByParent: { writeRequiresMasterRead: true } }, fields: { name: textField('name'), request: master('request', REQUEST) } },
    { name: TASK, label: 'Task', sharingModel: 'controlled_by_parent', sharing: { controlledByParent: { ownerMayEdit: true } }, fields: { name: textField('name'), request: master('request', REQUEST) } },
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
    }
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

  it('its own details follow it by the parent rule, for an approver who already holds read on the detail object, and for nobody else', async () => {
    const h = await bootReview();
    expect(await rowsByDoor(h, LINE, holding(HOLDER.name))).toEqual(reads('l_r_own', 'l_r_review'));
    expect((await outcome(() => h.engine.find(LINE, { context: holding(NO_ORDER.name) }))).status, 'no grant on the detail object').toBe(403);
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

  for (const set of APPROVER_SETS) {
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
      };
      const stored = async (h: Harness) => Object.fromEntries(await Promise.all([REQUEST, LINE, MEMO, TASK].map(async (object) =>
        [object, (await h.engine.find(object, { context: SYS })).map((r: any) => `${r.id}=${r.name}/${r.owner_id}`).sort()])));
      const [pending, none] = [await bootReview(), await bootReview(false)];
      const before = await stored(pending);
      for (const [what, write] of Object.entries(writes)) {
        const [a, b] = [await outcome(() => write(pending)), await outcome(() => write(none))];
        // By id, a holder's refusal turns from "not found" into "refused": the row is one they now read.
        if (b.status === 404) expect([a.status, a.code], what).toEqual([403, 'PERMISSION_DENIED']);
        else expect(a, what).toEqual(b);
        expect(await stored(pending), what).toEqual(before);
      }
      expect(await pending.plugin.canExport(REQUEST, ctx)).toBe(await none.plugin.canExport(REQUEST, ctx));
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
