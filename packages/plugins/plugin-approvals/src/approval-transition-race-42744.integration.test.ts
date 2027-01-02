// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42744] When two calls meet on one approval request, one takes effect and
 * the other gets 409 `INVALID_STATE`.
 *
 * ## The composition
 *
 * The real kernel, engine, automation service and approval node, over a file
 * SQLite. The order is fixed, not timed: a gate on the engine the approval
 * service writes through holds the FIRST write one call makes, after that call
 * has read the request and judged its caller. The other call then runs to its
 * end, and the held one is let go.
 *
 * ## The pins
 *
 *  1. every pair of doors on a pending request, and recall with resubmit on a
 *     returned one: the request, the run, the record's status field, the flow's
 *     branch, the timeline and the approver index all tell the first call's
 *     outcome, and the held call is refused with 409;
 *  2. a co-sign step, where a vote moves the slate and leaves the request
 *     pending: the held call is judged again on the row as it reads now. Both
 *     votes count, whichever is recorded last;
 *  3. an action that cannot be recorded takes the move back, and where the move
 *     cannot be taken back either, that is told at `error`;
 *  4. a request acts only on a run that waits on it: 409 before anything is
 *     written, and a recall still releases the record;
 *  5. the system's own doors, a deleted record's cancel and the SLA hand-off:
 *     a vote that lands first does not stop them, an outcome that does, does;
 *  6. [#43193] two co-signers whose calls both read the approver index before
 *     either clears it: both get their answer and the run goes on exactly once,
 *     through `decide` and through approval links; an index rebuild that meets
 *     a row another call has taken out finishes;
 *  7. [#43127] a hand-over that lists its approvers late leaves the index as a
 *     hand-over in between made it; the dead-run sweep and the engine's own close
 *     do not count a request another call moved first; and a request another
 *     call moved and that is then deleted answers `REQUEST_NOT_FOUND`;
 *  8. [#43129] two calls of the submitter on a returned request: one takes
 *     effect and the other gets 409, also where it arrives after a resubmit took
 *     the request and before the next round opens. A resubmit that did not go on
 *     leaves the request open to both again, at once where it failed, after ten
 *     minutes where its process ended.
 *
 * ## The dialect axis
 *
 * Pins 1 to 5 and 7 run on SQLite. Pins 6 and 8 also run on PostgreSQL where
 * `OS_TEST_POSTGRES_URL` is set, in a schema of its own, and is a named skip
 * otherwise. CI sets it.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { ApprovalService } from './approval-service.js';
import { underResubmitMark } from './approval-service/resubmit-mark.js';
import { registerApprovalNode } from './approval-node.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { SysApprovalToken } from './sys-approval-token.object.js';

const ORG = 'org_default';
const SYS = { isSystem: true } as const;
const as = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;
const text = (name: string) => ({ name, type: 'text' as const });

const NOT_TENANTED = { enabled: false };
const DIRECTORY = [
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_user', label: 'User', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, email: text('email') } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_member', label: 'Member', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), organization_id: text('organization_id'), role: text('role') } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: text('name'), slug: text('slug') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_position', label: 'User Position', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), position: text('position'), organization_id: text('organization_id') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_permission_set', label: 'User Permission Set', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), permission_set: text('permission_set'), organization_id: text('organization_id') } } },
] as const;

const MEMO = {
  name: 'crm_memo', label: 'Memo',
  fields: {
    name: text('name'), stage: text('stage'),
    approval_status: {
      name: 'approval_status', type: 'select' as const, defaultValue: 'draft',
      options: ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'].map((value) => ({ label: value, value })),
    },
  },
};

type Behavior = 'first_response' | 'unanimous';
const flowOf = (behavior: Behavior, slate: readonly string[]) => `sign_off_${behavior}_${slate.length}`;
const edge = (source: string, target: string, label?: string, type?: string) =>
  ({ id: `${source}_${target}`, source, target, ...(label ? { label } : {}), ...(type ? { type } : {}) });
const signOff = (behavior: Behavior, slate: readonly string[] = ['ann', 'ben']) => ({
  name: flowOf(behavior, slate), label: 'Sign-off', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    {
      id: 'step', type: 'approval', label: 'Step',
      config: {
        approvers: slate.map((value) => ({ type: 'user', value })),
        behavior, approvalStatusField: 'approval_status', maxRevisions: 3,
      },
    },
    { id: 'yes', type: 'mark', label: 'Yes' },
    { id: 'no', type: 'mark', label: 'No' },
    { id: 'revise', type: 'approval_revise', label: 'Revise' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    edge('start', 'step'), edge('step', 'yes', 'approve'), edge('step', 'no', 'reject'),
    edge('step', 'revise', 'revise'), edge('revise', 'step', 'resubmit', 'back'),
    edge('yes', 'end'), edge('no', 'end'),
  ],
});

/** `data` is what the write carries: a delete's is its `where`. */
type Write = { op: 'insert' | 'update' | 'delete'; object: string; data: any };

/**
 * The engine as the approval service reaches it, with one write held or
 * refused on demand. Everything else, the flow's own engine included, is the
 * real one.
 */
function gatedEngine(ql: ObjectQL) {
  const APPROVAL_ROWS = ['sys_approval_request', 'sys_approval_action'];
  let held: { matches: (w: Write) => boolean; reached: () => void; open: Promise<void> } | undefined;
  let refusals: Array<(w: Write) => Promise<boolean> | boolean> = [];
  let meetings: Array<{ matches: (w: Write) => boolean; before?: () => Promise<void>; after?: () => Promise<void> }> = [];
  const before = async (w: Write) => {
    if (held?.matches(w)) {
      const h = held;
      held = undefined;
      h.reached();
      await h.open;
    }
    for (const refusal of refusals) if (await refusal(w)) throw new Error(`the store refused ${w.op} ${w.object}`);
  };
  const engine: any = new Proxy(ql as any, {
    get(target, key) {
      const member = target[key];
      if (typeof member !== 'function') return member;
      if (key === 'delete') {
        return async (object: string, options: any) => {
          await before({ op: key, object, data: options?.where });
          return await member.call(target, object, options);
        };
      }
      if (key !== 'insert' && key !== 'update') return member.bind(target);
      return async (object: string, data: any, options: any) => {
        const write: Write = { op: key, object, data };
        await before(write);
        const met = meetings.filter((m) => m.matches(write));
        for (const m of met) await m.before?.();
        const written = await member.call(target, object, data, options);
        for (const m of met) await m.after?.();
        return written;
      };
    },
  });
  return {
    engine,
    /** Hold the next matching write; by default the first approval row written. */
    hold(matches: (w: Write) => boolean = (w) => APPROVAL_ROWS.includes(w.object)) {
      let reached!: () => void;
      let release!: () => void;
      const at = new Promise<void>((r) => { reached = r; });
      held = { matches, reached, open: new Promise<void>((r) => { release = r; }) };
      return { at, release };
    },
    /** Two matching writes go on only once both are there: at their start, or once they have landed. */
    together(where: 'before' | 'after', matches: (w: Write) => boolean) {
      let count = 0;
      let both!: () => void;
      const arrived = new Promise<void>((r) => { both = r; });
      meetings.push({ matches, [where]: () => { if (++count === 2) both(); return arrived; } });
    },
    refuse(...matches: Array<(w: Write) => Promise<boolean> | boolean>) { refusals = matches; },
    reset() { held = undefined; refusals = []; meetings = []; },
  };
}

let dir: string;
let kernel: ObjectKernel;
let ql: ObjectQL;
let automation: AutomationEngine;
let svc: ApprovalService;
let gate: ReturnType<typeof gatedEngine>;
const errors: Array<{ message: string; meta: any }> = [];
let records = 0;

type DriverConfig = ConstructorParameters<typeof SqlDriver>[0];
const SQLITE = (): DriverConfig => ({
  client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true,
});

/** The whole composition over one database: every fixture above is this boot's. */
async function boot(config: DriverConfig) {
  kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AutomationServicePlugin());
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');
  automation = kernel.getService<AutomationEngine>('automation');
  const driver = new SqlDriver(config);
  await driver.connect();
  ql.registerDriver(driver, true);
  for (const def of [MEMO, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
    ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
  }
  for (const { def, owner } of DIRECTORY) ql.registry.registerObject(def as any, owner);
  await ql.syncSchemas();
  await ql.insert('sys_organization', { id: ORG, name: 'Default', slug: 'default' }, { context: SYS });
  for (const id of ['owner', 'ann', 'ben', 'cat']) {
    await ql.insert('sys_user', { id, email: `${id}@example.test` }, { context: SYS });
    await ql.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: ORG, role: 'member' }, { context: SYS });
  }

  gate = gatedEngine(ql);
  const logger: any = {
    debug() {}, info() {}, warn() {},
    error(message: string, _error?: Error, meta?: any) { errors.push({ message, meta }); },
  };
  svc = new ApprovalService({ engine: gate.engine, logger });
  svc.attachMessaging({ emit: async () => {} } as any);
  svc.attachAutomation(automation as any);
  registerApprovalNode(automation as any, svc, logger);
  (automation as any).registerNodeExecutor({
    type: 'mark', descriptor: { type: 'mark', supportsPause: false },
    async execute(node: any, _variables: any, ctx: any) {
      const [memo] = await ql.find(ctx.object, { where: { id: ctx.record.id }, context: SYS }) as any[];
      await ql.update(ctx.object, { id: ctx.record.id, stage: `${memo?.stage ?? ''}>${node.id}` }, { context: SYS });
      return { success: true };
    },
  });
  for (const flow of [signOff('first_response'), signOff('unanimous'), signOff('unanimous', ['ann', 'ben', 'cat'])]) {
    automation.registerFlow(flow.name, flow as any);
  }
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'approval-transition-'));
  await boot(SQLITE());
}, 60_000);

afterAll(async () => {
  await kernel?.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  gate.reset();
  errors.length = 0;
});

/** A record whose sign-off waits on `slate`. */
async function opened(behavior: Behavior, slate: readonly string[] = ['ann', 'ben']): Promise<{ memo: string; request: string; run: string }> {
  const memo = `memo_${++records}`;
  await ql.insert('crm_memo', { id: memo, name: memo, organization_id: ORG }, { context: { ...SYS, tenantId: ORG } as any });
  const [record] = await ql.find('crm_memo', { where: { id: memo }, context: SYS }) as any[];
  await automation.execute(flowOf(behavior, slate), { object: 'crm_memo', record, userId: 'owner' } as any);
  const [request] = await ql.find('sys_approval_request', { where: { record_id: memo }, context: SYS }) as any[];
  return { memo, request: request.id, run: request.flow_run_id };
}

const DOORS = {
  'ann approves': (id: string) => svc.decide(id, { decision: 'approve', actorId: 'ann' }, as('ann')),
  'ben approves': (id: string) => svc.decide(id, { decision: 'approve', actorId: 'ben' }, as('ben')),
  'ben rejects': (id: string) => svc.decide(id, { decision: 'reject', actorId: 'ben', comment: 'no' }, as('ben')),
  'ben sends back': (id: string) => svc.sendBack(id, { actorId: 'ben', comment: 'fix' }, as('ben')),
  'the submitter recalls': (id: string) => svc.recall(id, { actorId: 'owner' }, as('owner')),
  'the submitter resubmits': (id: string) => svc.resubmit(id, { actorId: 'owner' }, as('owner')),
  'ben hands over to cat': (id: string) => svc.reassign(id, { actorId: 'ben', to: 'cat' }, as('ben')),
} satisfies Record<string, (id: string) => Promise<unknown>>;
type Door = keyof typeof DOORS;

type Answer = { ok: true; value: any } | { ok: false; message: string };
const answered = (call: Promise<unknown>): Promise<Answer> => call.then(
  (value) => ({ ok: true as const, value }),
  (err: any) => ({ ok: false as const, message: String(err?.message ?? err) }),
);

/** `held` stops at its first write, `first` runs to its end, `held` goes on. */
async function meet(held: () => Promise<unknown>, first: () => Promise<unknown>, at?: (w: Write) => boolean) {
  const stop = gate.hold(at);
  const heldAnswer = answered(held());
  await Promise.race([stop.at, heldAnswer]);
  const firstAnswer = await answered(first());
  stop.release();
  return { first: firstAnswer, held: await heldAnswer };
}

/** Everything the two calls left behind, one line per surface. */
async function told({ memo, request, run }: { memo: string; request: string; run: string }) {
  const [row] = await ql.find('sys_approval_request', { where: { id: request }, context: SYS }) as any[];
  const [record] = await ql.find('crm_memo', { where: { id: memo }, context: SYS }) as any[];
  const actions = await ql.find('sys_approval_action', { where: { request_id: request }, context: SYS }) as any[];
  const index = await ql.find('sys_approval_approver', { where: { request_id: request }, context: SYS }) as any[];
  return {
    request: row.status,
    slate: row.pending_approvers ?? null,
    run: (await automation.getRun(run))?.status,
    field: record.approval_status,
    branch: record.stage ?? null,
    timeline: actions.map((a) => String(a.action)).filter((a) => a !== 'submit').sort(),
    index: index.map((i) => String(i.approver)).sort(),
  };
}

const OUTCOMES = {
  approved: { request: 'approved', slate: null, run: 'completed', field: 'approved', branch: '>yes', timeline: ['approve'], index: [] },
  rejected: { request: 'rejected', slate: null, run: 'completed', field: 'rejected', branch: '>no', timeline: ['reject'], index: [] },
  recalled: { request: 'recalled', slate: null, run: 'completed', field: 'recalled', branch: '>no', timeline: ['recall'], index: [] },
  returned: { request: 'returned', slate: null, run: 'paused', field: 'returned', branch: null, timeline: ['revise'], index: [] },
} as const;

describe('[#42744] two calls on a pending request: one takes effect, the other gets 409', () => {
  const PAIRS: ReadonlyArray<[first: Door, held: Door, outcome: keyof typeof OUTCOMES]> = [
    ['ann approves', 'ben approves', 'approved'],
    ['ann approves', 'ben rejects', 'approved'],
    ['ann approves', 'ben sends back', 'approved'],
    ['ann approves', 'the submitter recalls', 'approved'],
    ['ann approves', 'ben hands over to cat', 'approved'],
    ['ben rejects', 'ann approves', 'rejected'],
    ['ben rejects', 'the submitter recalls', 'rejected'],
    ['the submitter recalls', 'ann approves', 'recalled'],
    ['the submitter recalls', 'ben rejects', 'recalled'],
    ['the submitter recalls', 'ben sends back', 'recalled'],
    ['the submitter recalls', 'ben hands over to cat', 'recalled'],
    ['ben sends back', 'ann approves', 'returned'],
    ['ben sends back', 'the submitter recalls', 'returned'],
  ];
  for (const [first, held, outcome] of PAIRS) {
    it(`${first}, then ${held}`, async () => {
      const at = await opened('first_response');
      const answers = await meet(() => DOORS[held](at.request), () => DOORS[first](at.request));
      expect(answers.first).toMatchObject({ ok: true });
      expect(answers.held).toEqual({ ok: false, message: expect.stringMatching(/^INVALID_STATE: /) });
      expect(await told(at)).toEqual(OUTCOMES[outcome]);
      expect(errors).toEqual([]);
    });
  }
});

describe('[#42744] recall and resubmit on a returned request', () => {
  it('the resubmit first: the recall gets 409 and round 2 stands', async () => {
    const at = await opened('first_response');
    await DOORS['ben sends back'](at.request);
    const answers = await meet(
      () => DOORS['the submitter recalls'](at.request), () => DOORS['the submitter resubmits'](at.request),
    );
    expect(answers.first).toMatchObject({ ok: true });
    expect(answers.held).toEqual({ ok: false, message: expect.stringMatching(/^INVALID_STATE: /) });
    expect(await told(at)).toMatchObject({ request: 'returned', run: 'paused', field: 'pending', timeline: ['resubmit', 'revise'] });
    const rounds = await ql.find('sys_approval_request', { where: { record_id: at.memo }, context: SYS }) as any[];
    expect(rounds.map((r) => r.status).sort()).toEqual(['pending', 'returned']);
  });

  it('the recall first: the resubmit gets 409 and no round opens', async () => {
    const at = await opened('first_response');
    await DOORS['ben sends back'](at.request);
    const answers = await meet(
      () => DOORS['the submitter resubmits'](at.request), () => DOORS['the submitter recalls'](at.request),
    );
    expect(answers.first).toMatchObject({ ok: true });
    expect(answers.held).toEqual({ ok: false, message: expect.stringMatching(/^INVALID_STATE: /) });
    expect(await told(at)).toMatchObject({ request: 'recalled', run: 'cancelled', field: 'recalled', timeline: ['recall', 'revise'] });
    const rounds = await ql.find('sys_approval_request', { where: { record_id: at.memo }, context: SYS }) as any[];
    expect(rounds).toHaveLength(1);
  });
});

describe('[#42744] a co-sign step: a vote moves the slate and the request stays pending', () => {
  it('two votes that meet both count, and the step is approved', async () => {
    const at = await opened('unanimous');
    const answers = await meet(() => DOORS['ben approves'](at.request), () => DOORS['ann approves'](at.request));
    expect(answers).toMatchObject({ first: { ok: true }, held: { ok: true } });
    expect(await told(at)).toEqual({ ...OUTCOMES.approved, timeline: ['approve', 'approve'] });
  });

  it('a vote whose action row lands last completes the tally', async () => {
    const at = await opened('unanimous');
    const answers = await meet(
      () => DOORS['ann approves'](at.request), () => DOORS['ben approves'](at.request),
      (w) => w.op === 'insert' && w.object === 'sys_approval_action',
    );
    expect(answers.first).toMatchObject({ ok: true, value: { finalized: false } });
    expect(answers.held).toMatchObject({ ok: true, value: { finalized: true } });
    expect(await told(at)).toEqual({ ...OUTCOMES.approved, timeline: ['approve', 'approve'] });
  });

  it('two last votes recorded together complete the step exactly once', async () => {
    const at = await opened('unanimous');
    const vote = (w: Write) => w.op === 'insert' && w.object === 'sys_approval_action';
    // Both votes move the slate before either is recorded, both are recorded
    // before either call reads the tally, and so both go to write the outcome.
    gate.together('before', vote);
    gate.together('after', vote);
    gate.together('before', (w) => w.op === 'update' && w.object === 'sys_approval_request' && w.data.status === 'approved');
    const answers = await Promise.all([
      answered(DOORS['ann approves'](at.request)), answered(DOORS['ben approves'](at.request)),
    ]);
    expect(answers).toMatchObject([{ ok: true }, { ok: true }]);
    expect(answers.map((a) => a.ok && a.value.finalized).sort()).toEqual([false, true]);
    // The flow's mark appends, so one `>yes` says the branch ran once.
    expect(await told(at)).toEqual({ ...OUTCOMES.approved, timeline: ['approve', 'approve'] });
    expect(errors).toEqual([]);
  });

  it('a vote held at its slate write does not put a slate back on a request that is approved', async () => {
    const at = await opened('unanimous');
    const answers = await meet(
      () => DOORS['ann approves'](at.request), () => DOORS['ben approves'](at.request),
      (w) => w.op === 'update' && w.object === 'sys_approval_request',
    );
    expect(answers).toMatchObject({ first: { ok: true }, held: { ok: true } });
    expect(await told(at)).toEqual({ ...OUTCOMES.approved, timeline: ['approve', 'approve'] });
  });

  for (const [first, held, outcome] of [
    ['ben rejects', 'ann approves', 'rejected'], ['the submitter recalls', 'ann approves', 'recalled'],
  ] as const) {
    it(`${first}, then ${held}: 409, and the vote is not recorded`, async () => {
      const at = await opened('unanimous');
      const answers = await meet(() => DOORS[held](at.request), () => DOORS[first](at.request));
      expect(answers.first).toMatchObject({ ok: true });
      expect(answers.held).toEqual({ ok: false, message: expect.stringMatching(/^INVALID_STATE: /) });
      expect(await told(at)).toEqual(OUTCOMES[outcome]);
    });
  }

  for (const [held, outcome, timeline] of [
    ['ben rejects', 'rejected', ['approve', 'reject']], ['the submitter recalls', 'recalled', ['approve', 'recall']],
  ] as const) {
    it(`a vote, then ${held}: judged again on the moved slate, and it takes effect`, async () => {
      const at = await opened('unanimous');
      const answers = await meet(() => DOORS[held](at.request), () => DOORS['ann approves'](at.request));
      expect(answers).toMatchObject({ first: { ok: true }, held: { ok: true } });
      expect(await told(at)).toEqual({ ...OUTCOMES[outcome], timeline });
    });
  }

  it('a vote, then a hand-over: the vote stays off the slate and the new approver is on it', async () => {
    const at = await opened('unanimous');
    const answers = await meet(() => DOORS['ben hands over to cat'](at.request), () => DOORS['ann approves'](at.request));
    expect(answers).toMatchObject({ first: { ok: true }, held: { ok: true } });
    expect(await told(at)).toMatchObject({ request: 'pending', slate: 'cat', index: ['cat'], timeline: ['approve', 'reassign'] });
  });

  it('a slate that keeps moving refuses the call with 409, nothing written', async () => {
    const at = await opened('unanimous');
    let moves = 0;
    // Every claim ben makes meets one more move of the slate.
    gate.refuse(async (w) => {
      if (w.op === 'update' && w.object === 'sys_approval_request') {
        moves += 1;
        await ql.update('sys_approval_request', { id: at.request, pending_approvers: `ann,ben,x${moves}` }, { context: SYS });
      }
      return false;
    });
    expect(await answered(DOORS['ben approves'](at.request)))
      .toEqual({ ok: false, message: expect.stringMatching(/^INVALID_STATE: another action/) });
    expect(moves).toBe(5);
    expect(await told(at)).toMatchObject({ request: 'pending', timeline: [], run: 'paused' });
  });
});

describe('[#42744] an action that cannot be recorded', () => {
  const actionRow = (w: Write) => w.op === 'insert' && w.object === 'sys_approval_action';

  for (const door of ['ann approves', 'the submitter recalls', 'ben sends back', 'ben hands over to cat'] as const) {
    it(`${door}: the request reads as it did, and the same call then succeeds`, async () => {
      const at = await opened('first_response');
      const stored = async () => (await ql.find('sys_approval_request', { where: { id: at.request }, context: SYS }))[0];
      const before = { told: await told(at), row: await stored() };
      gate.refuse(actionRow);
      expect(await answered(DOORS[door](at.request))).toEqual({ ok: false, message: 'the store refused insert sys_approval_action' });
      // Every column, the stamp of its last change included.
      expect({ told: await told(at), row: await stored() }).toEqual(before);
      expect(errors).toEqual([]);
      gate.reset();
      expect(await answered(DOORS[door](at.request))).toMatchObject({ ok: true });
    });
  }

  for (const [why, refuseUndo] of [
    ['the write back fails', (_at: string) => (w: Write) => w.op === 'update' && w.object === 'sys_approval_request' && w.data.status === 'pending'],
    ['the request moved again', (at: string) => async (w: Write) => {
      if (w.op === 'update' && w.object === 'sys_approval_request' && w.data.status === 'pending') {
        await ql.update('sys_approval_request', { id: at, status: 'recalled' }, { context: SYS });
      }
      return false;
    }],
  ] as const) {
    it(`and cannot be taken back because ${why}: told at error with who, what and where`, async () => {
      const at = await opened('first_response');
      gate.refuse(actionRow, refuseUndo(at.request));
      expect(await answered(DOORS['ann approves'](at.request))).toEqual({ ok: false, message: 'the store refused insert sys_approval_action' });
      expect(errors).toEqual([{
        message: expect.stringContaining(`request ${at.request} was moved by 'approve' but the action was not recorded`),
        meta: expect.objectContaining({ request: at.request, action: 'approve', actor: 'ann', from: 'pending', to: 'approved' }),
      }]);
    });
  }
});

describe('[#42744] a request acts only on a run that waits on it', () => {
  /** `call`, with a run that does not wait on the request from the `after`-th time it is asked. */
  async function notWaitedOn<T>(after: number, call: () => Promise<T>): Promise<T> {
    const real = automation.suspensionOf.bind(automation);
    let asked = 0;
    (automation as any).suspensionOf = async (run: string) => {
      const pause: any = await real(run);
      return ++asked > after && pause ? { ...pause, correlation: 'areq_other' } : pause;
    };
    try { return await call(); } finally { delete (automation as any).suspensionOf; }
  }

  for (const door of ['ann approves', 'ben rejects', 'ben sends back'] as const) {
    it(`${door}: 409, nothing recorded, the run stays where it is`, async () => {
      const at = await opened('first_response');
      const before = await told(at);
      expect(await notWaitedOn(0, () => answered(DOORS[door](at.request))))
        .toEqual({ ok: false, message: expect.stringMatching(/^INVALID_STATE: .*does not wait on this request.*Nothing was recorded/) });
      expect(await told(at)).toEqual(before);
    });
  }

  it('the submitter resubmits: 409, nothing recorded', async () => {
    const at = await opened('first_response');
    await DOORS['ben sends back'](at.request);
    const before = await told(at);
    expect(await notWaitedOn(0, () => answered(DOORS['the submitter resubmits'](at.request))))
      .toEqual({ ok: false, message: expect.stringMatching(/^INVALID_STATE: /) });
    expect(await told(at)).toEqual(before);
  });

  it('the submitter recalls: the record is released, the run is left alone, and both are told', async () => {
    const at = await opened('first_response');
    const answer = await notWaitedOn(0, () => answered(DOORS['the submitter recalls'](at.request)));
    expect(answer).toMatchObject({ ok: true, value: { resumed: false, resumeError: expect.stringContaining('does not wait on this request') } });
    expect(await told(at)).toMatchObject({ request: 'recalled', field: 'recalled', run: 'paused', branch: null });
    expect(errors.map((e) => e.meta)).toContainEqual(expect.objectContaining({ request: at.request, run: at.run, waitsOn: 'areq_other' }));
  });

  it('seen only once the decision is recorded: the caller gets RESUME_FAILED, and it is told at error', async () => {
    const at = await opened('first_response');
    // Asked once before the door writes, and again before the resume.
    const answer = await notWaitedOn(1, () => answered(DOORS['ann approves'](at.request)));
    expect(answer).toEqual({ ok: false, message: expect.stringMatching(/^RESUME_FAILED: .*does not wait on this request/) });
    expect(await told(at)).toMatchObject({ request: 'approved', run: 'paused', branch: null, timeline: ['approve'] });
    expect(errors.map((e) => e.meta)).toContainEqual(expect.objectContaining({ request: at.request, run: at.run, waitsOn: 'areq_other' }));
  });
});

describe('[#42744] the system’s own doors', () => {
  const cancel = (memo: string) => svc.cancelForDeletedRecord('crm_memo', memo);
  const handOff = async (request: string) => {
    const [row] = await ql.find('sys_approval_request', { where: { id: request }, context: SYS }) as any[];
    await (svc as any).escalateRequest(row, { action: 'reassign', escalateTo: 'cat' });
  };

  it('a vote, then the cancel of a deleted record: the request is cancelled all the same', async () => {
    const at = await opened('unanimous');
    const answers = await meet(() => cancel(at.memo), () => DOORS['ann approves'](at.request));
    expect(answers.held).toMatchObject({ ok: true, value: { cancelled: [at.request] } });
    expect(await told(at)).toMatchObject({ request: 'cancelled', timeline: ['approve', 'cancel'], index: [], run: 'cancelled' });
  });

  it('an approval, then the cancel of a deleted record: the approval stands', async () => {
    const at = await opened('first_response');
    const answers = await meet(() => cancel(at.memo), () => DOORS['ann approves'](at.request));
    expect(answers.held).toMatchObject({ ok: true, value: { cancelled: [], cancelledRuns: [] } });
    expect(await told(at)).toEqual(OUTCOMES.approved);
  });

  const slateWrite = (w: Write) => w.op === 'update' && w.object === 'sys_approval_request';
  it('a vote, then the SLA hand-off: the slate is handed off all the same', async () => {
    const at = await opened('unanimous');
    await meet(() => handOff(at.request), () => DOORS['ann approves'](at.request), slateWrite);
    expect(await told(at)).toMatchObject({ request: 'pending', slate: 'cat', index: ['cat'] });
  });

  it('an approval, then the SLA hand-off: the approval stands', async () => {
    const at = await opened('first_response');
    await meet(() => handOff(at.request), () => DOORS['ann approves'](at.request), slateWrite);
    expect(await told(at)).toEqual({ ...OUTCOMES.approved, timeline: ['approve', 'escalate'] });
  });
});

describe('[#43127] what a call that lost the race leaves and answers', () => {
  for (const [where, stops] of [
    ['before it takes the replaced approver out', (w: Write) => w.op === 'delete' && w.object === 'sys_approval_approver'],
    ['before it lists the new approver', (w: Write) => w.op === 'insert' && w.object === 'sys_approval_approver'],
  ] as const) {
    it(`a hand-over held ${where}, while another one moves the slate: the index lists each approver the request waits on, once`, async () => {
      const at = await opened('first_response');
      const answers = await meet(
        () => DOORS['ben hands over to cat'](at.request),
        () => svc.reassign(at.request, { actorId: 'ann', to: 'ben' }, as('ann')),
        stops,
      );
      expect(answers).toMatchObject({ first: { ok: true }, held: { ok: true } });
      expect(await told(at)).toMatchObject({
        request: 'pending', slate: 'ben,cat', index: ['ben', 'cat'], timeline: ['reassign', 'reassign'],
      });
    });
  }

  const claims = (w: Write) => w.op === 'update' && w.object === 'sys_approval_request';
  /** `call`, reading every run as failed. */
  async function whereRunsFailed<T>(call: () => Promise<T>): Promise<T> {
    (automation as any).getRun = async () => ({ status: 'failed' });
    try { return await call(); } finally { delete (automation as any).getRun; }
  }
  /** The request and the rows that name it, gone. */
  const removed = async (id: string) => {
    for (const object of ['sys_approval_action', 'sys_approval_approver']) {
      await ql.delete(object, { where: { request_id: id }, multi: true, context: SYS });
    }
    await ql.delete('sys_approval_request', { where: { id }, context: SYS });
  };

  for (const waits of ['pending', 'returned'] as const) {
    /** A request in that state, the only open one. */
    const open = async () => {
      const at = await opened('first_response');
      if (waits === 'returned') await DOORS['ben sends back'](at.request);
      const others = await ql.find('sys_approval_request', { where: { status: { $in: ['pending', 'returned'] } }, context: SYS }) as any[];
      for (const { id } of others) if (id !== at.request) await removed(id);
      return at;
    };
    /** Another call ends the request while the close is held. */
    const recalled = (id: string) => () => ql.update('sys_approval_request', { id, status: 'recalled' }, { context: SYS });

    it(`the dead-run sweep counts no ${waits} request another call ended first`, async () => {
      const at = await open();
      const lost = await whereRunsFailed(() => meet(() => svc.releaseDeadRunRequests(), recalled(at.request), claims));
      expect(lost.held).toMatchObject({ ok: true, value: { released: 0 } });
      expect((await told(at)).request).toBe('recalled');

      await open();
      expect(await whereRunsFailed(() => svc.releaseDeadRunRequests()), 'CONTROL: one it closes is counted').toMatchObject({ released: 1 });
    });

    it(`the engine's close of a ${waits} request another call ended first is not answered as closed now`, async () => {
      const close = (at: { request: string; run: string }) => () => (waits === 'pending'
        ? svc.closeForEndedRun({ requestId: at.request, runId: at.run, runStatus: 'failed' })
        : svc.closeReturnedForEndedRun({ runId: at.run, runStatus: 'failed' }));
      const at = await open();
      const lost = await meet(close(at), recalled(at.request), claims);
      expect(lost.held).toEqual({ ok: true, value: 'moved' });
      expect((await told(at)).request).toBe('recalled');
      expect(await close(await open())(), 'CONTROL').toBe('closed-now');
    });
  }

  for (const door of [
    'ann approves', 'ben rejects', 'ben sends back', 'the submitter recalls', 'ben hands over to cat', 'the submitter resubmits',
  ] as const) {
    it(`${door}, a request another call moved and that is gone when it is read again: REQUEST_NOT_FOUND, as a later call gets`, async () => {
      const at = await opened('first_response');
      if (door === 'the submitter resubmits') await DOORS['ben sends back'](at.request);
      const find = ql.find.bind(ql);
      const answers = await meet(() => DOORS[door](at.request), async () => {
        await ql.update('sys_approval_request', { id: at.request, status: 'recalled' }, { context: SYS });
        // The next read of the request finds it deleted.
        (ql as any).find = async (object: string, options: any) => {
          if (object === 'sys_approval_request' && options?.where?.id === at.request) {
            delete (ql as any).find;
            await removed(at.request);
          }
          return await find(object, options);
        };
      }, claims).finally(() => { delete (ql as any).find; });
      expect(answers.held).toEqual({ ok: false, message: `REQUEST_NOT_FOUND: ${at.request}` });
      expect(await answered(DOORS[door](at.request))).toMatchObject({ ok: false, message: expect.stringMatching(/^REQUEST_NOT_FOUND/) });
    });
  }

  it('a resubmit whose run does not wait on the request: the refusal names the submitter\'s recall, a decision\'s the administrator\'s', async () => {
    const at = await opened('first_response');
    const elsewhere = async (call: () => Promise<Answer>) => {
      const real = automation.suspensionOf.bind(automation);
      (automation as any).suspensionOf = async (run: string) => ({ ...(await real(run)), correlation: 'areq_other' });
      try { return await call(); } finally { delete (automation as any).suspensionOf; }
    };
    expect(await elsewhere(() => answered(DOORS['ann approves'](at.request))))
      .toMatchObject({ ok: false, message: expect.stringMatching(/An administrator can recall the request to release the record\.$/) });
    await DOORS['ben sends back'](at.request);
    expect(await elsewhere(() => answered(DOORS['the submitter resubmits'](at.request))))
      .toMatchObject({ ok: false, message: expect.stringMatching(/Only its submitter can recall the request\.$/) });
    expect(await answered(DOORS['the submitter recalls'](at.request)), 'the way out it names is open').toMatchObject({ ok: true });
  });
});

const PG_SCHEMA = `cosign_43193_${process.pid}_${Date.now().toString(36)}`;
const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const CELLS: Array<{ dialect: string; config?: DriverConfig }> = [
  { dialect: 'sqlite' },
  { dialect: 'postgres', config: { client: 'pg', connection: PG_URL ?? '', searchPath: [PG_SCHEMA] } },
];

for (const { dialect, config } of CELLS) {
  // The SQLite cell runs on the boot the file already has.
  describe.skipIf(config && !PG_URL)(`[#43193] two co-signers clear the approver index at once · ${dialect}`, () => {
    if (config) {
      let sqlite: ObjectKernel;
      const schema = async (statement: string) => {
        const admin = new SqlDriver({ client: 'pg', connection: PG_URL! });
        await admin.connect();
        try { await admin.execute(statement); } finally { await admin.disconnect(); }
      };
      beforeAll(async () => {
        sqlite = kernel;
        await schema(`CREATE SCHEMA "${PG_SCHEMA}"`);
        await boot(config);
      }, 60_000);
      afterAll(async () => {
        await kernel.shutdown();
        kernel = sqlite;
        await schema(`DROP SCHEMA "${PG_SCHEMA}" CASCADE`);
      });
    }

    const clearsIndex = (w: Write) => w.op === 'delete' && w.object === 'sys_approval_approver';
    const throughDecide = (id: string, who: string) =>
      svc.decide(id, { decision: 'approve', actorId: who }, as(who)).then(({ request }) => request.status);
    /** The links are minted before the calls meet, as an e-mail carries them. */
    const throughLinks = async (id: string, first: string, last: string) => {
      const link = new Map<string, string>();
      for (const who of [first, last]) link.set(who, (await svc.issueActionTokens(id, who)).approve);
      return async (_id: string, who: string) => {
        const out = await svc.redeemActionToken(link.get(who)!);
        return out.ok ? out.request.status : out.reason;
      };
    };

    /**
     * `ann` votes and `ben`'s vote completes the step. Each call is stopped at
     * its first delete on the index, so both have read the rows before either
     * takes one out. `goesOn` clears the index and finishes, then the other.
     */
    async function bothReadTheIndex(id: string, vote: (id: string, who: string) => Promise<unknown>, goesOn: 'ann' | 'ben') {
      const calls: Record<string, { answer: Promise<Answer>; release: () => void }> = {};
      for (const who of ['ann', 'ben']) {
        const stop = gate.hold(clearsIndex);
        const answer = answered(vote(id, who));
        const arrived = await Promise.race([stop.at.then(() => 'at the index'), answer]);
        expect(arrived, `${who} never reached the index`).toBe('at the index');
        calls[who] = { answer, release: stop.release };
      }
      calls[goesOn].release();
      await calls[goesOn].answer;
      const other = goesOn === 'ann' ? 'ben' : 'ann';
      calls[other].release();
      return { ann: await calls.ann.answer, ben: await calls.ben.answer };
    }

    for (const door of ['decide', 'approval links'] as const) {
      for (const goesOn of ['ann', 'ben'] as const) {
        for (const slate of [['ann', 'ben'], ['ann', 'ben', 'cat']]) {
          it(`${door}, ${slate.length === 2 ? 'both of two' : 'the last two of three'}, ${goesOn} clears first: both are answered and the run goes on once`, async () => {
            const at = await opened('unanimous', slate);
            if (slate.includes('cat')) await throughDecide(at.request, 'cat');
            const vote = door === 'decide' ? throughDecide : await throughLinks(at.request, 'ann', 'ben');
            const answers = await bothReadTheIndex(at.request, vote, goesOn);
            expect(answers).toMatchObject({ ann: { ok: true }, ben: { ok: true, value: 'approved' } });
            // The flow's mark appends, so one `>yes` says the branch ran once.
            expect(await told(at)).toEqual({ ...OUTCOMES.approved, timeline: slate.map(() => 'approve') });
            expect(errors).toEqual([]);
          });
        }
      }
    }

    it('an index rebuild that meets a row already gone finishes, and drops the rest it has to', async () => {
      const at = await opened('unanimous');
      const orphans = ['orphan_1', 'orphan_2'];
      // Read by the rebuild as rows no pending request asks for.
      for (const id of orphans) {
        await ql.insert('sys_approval_approver', { id, request_id: 'areq_gone', approver: 'ann', organization_id: ORG }, { context: SYS });
      }
      const stop = gate.hold(clearsIndex);
      const rebuild = answered(svc.rebuildApproverIndex());
      await Promise.race([stop.at, rebuild]);
      // Another process that starts at the same moment has taken the row out.
      await ql.delete('sys_approval_approver', { where: { id: { $in: orphans.slice(0, 1) } }, multi: true, context: SYS });
      stop.release();
      expect(await rebuild).toMatchObject({ ok: true });
      expect(await ql.find('sys_approval_approver', { where: { request_id: 'areq_gone' }, context: SYS })).toEqual([]);
      expect((await told(at)).index).toEqual(['ann', 'ben']);
    });
  });
}

/**
 * Two calls of the submitter on a request that was sent back, on SQLite and,
 * where `OS_TEST_POSTGRES_URL` is set, on PostgreSQL in a schema of its own.
 *
 * Held at its claim, the held call read the same row as the other: the stamp
 * settles them. Held after its claim, the held resubmit has taken the request
 * and has not opened the next round yet: the other call reads a row that
 * still says `returned`, and it is the one that has to get 409.
 */
const RETURNED_SCHEMA = `returned_43129_${process.pid}_${Date.now().toString(36)}`;
const RETURNED_CELLS: Array<{ dialect: string; config: () => DriverConfig }> = [
  { dialect: 'sqlite', config: () => ({ client: 'better-sqlite3', connection: { filename: join(dir, 'returned.sqlite') }, useNullAsDefault: true }) },
  { dialect: 'postgres', config: () => ({ client: 'pg', connection: PG_URL ?? '', searchPath: [RETURNED_SCHEMA] }) },
];

for (const { dialect, config } of RETURNED_CELLS) {
  describe.skipIf(dialect === 'postgres' && !PG_URL)(`[#43129] two calls on a returned request · ${dialect}`, () => {
    const schema = async (statement: string) => {
      const admin = new SqlDriver({ client: 'pg', connection: PG_URL! });
      await admin.connect();
      try { await admin.execute(statement); } finally { await admin.disconnect(); }
    };
    let saved: { kernel: ObjectKernel; ql: ObjectQL; automation: AutomationEngine; svc: ApprovalService; gate: ReturnType<typeof gatedEngine> };
    beforeAll(async () => {
      saved = { kernel, ql, automation, svc, gate };
      if (dialect === 'postgres') await schema(`CREATE SCHEMA "${RETURNED_SCHEMA}"`);
      await boot(config());
    }, 60_000);
    afterAll(async () => {
      await kernel.shutdown();
      ({ kernel, ql, automation, svc, gate } = saved);
      if (dialect === 'postgres') await schema(`DROP SCHEMA "${RETURNED_SCHEMA}" CASCADE`);
    });
    beforeEach(() => { gate.reset(); errors.length = 0; });

    async function returned() {
      const at = await opened('first_response');
      await DOORS['ben sends back'](at.request);
      return at;
    }
    const rounds = async (memo: string) =>
      ((await ql.find('sys_approval_request', { where: { record_id: memo }, context: SYS })) as any[]).map((r) => r.status).sort();
    const RESUBMITTED = { request: 'returned', run: 'paused', field: 'pending', timeline: ['resubmit', 'revise'] };
    const RECALLED = { request: 'recalled', run: 'cancelled', field: 'recalled', timeline: ['recall', 'revise'] };
    /** The resubmit's claim has landed; it is held at the next approval row it writes. */
    const afterTheClaim = (w: Write) => w.op === 'insert' && w.object === 'sys_approval_action';

    for (const [first, held, at, outcome, open] of [
      ['the submitter resubmits', 'the submitter resubmits', undefined, RESUBMITTED, ['pending', 'returned']],
      ['the submitter resubmits', 'the submitter recalls', undefined, RESUBMITTED, ['pending', 'returned']],
      ['the submitter recalls', 'the submitter resubmits', undefined, RECALLED, ['recalled']],
      ['the submitter resubmits', 'the submitter resubmits', afterTheClaim, RESUBMITTED, ['pending', 'returned']],
      ['the submitter recalls', 'the submitter resubmits', afterTheClaim, RESUBMITTED, ['pending', 'returned']],
    ] as const) {
      const heldAt = at ? 'after its claim' : 'at its claim';
      it(`${held} held ${heldAt}, ${first} meanwhile: one takes effect, the other gets 409`, async () => {
        const req = await returned();
        // Held after its claim: the held call is the one that took the request.
        const answers = at
          ? await meet(() => DOORS[held](req.request), () => DOORS[first](req.request), at)
          : await meet(() => DOORS[held](req.request), () => DOORS[first](req.request));
        const [winner, loser] = at ? [answers.held, answers.first] : [answers.first, answers.held];
        expect({ winner: winner.ok, loser }).toEqual({
          winner: true, loser: { ok: false, message: expect.stringMatching(/^INVALID_STATE: /) },
        });
        expect(await told(req)).toMatchObject(outcome);
        expect(await rounds(req.memo)).toEqual([...open].sort());
        expect(errors).toEqual([]);
      });
    }

    it('a resubmit whose action cannot be recorded leaves the request open to the next one', async () => {
      const req = await returned();
      gate.refuse(afterTheClaim);
      expect(await answered(DOORS['the submitter resubmits'](req.request))).toEqual({
        ok: false, message: expect.stringContaining('the store refused'),
      });
      expect(await told(req)).toMatchObject({ request: 'returned', run: 'paused', timeline: ['revise'] });
      gate.reset();
      expect(await answered(DOORS['the submitter resubmits'](req.request))).toMatchObject({ ok: true, value: { resumed: true } });
      expect(await told(req)).toMatchObject(RESUBMITTED);
    });

    /** The same service in a process whose clock reads `minutes` later. */
    const later = (minutes: number) => {
      const other = new ApprovalService({
        engine: gate.engine, clock: { now: () => new Date(Date.now() + minutes * 60_000) },
      });
      other.attachAutomation(automation as any);
      return other;
    };
    const markOf = async (id: string) =>
      ((await ql.find('sys_approval_request', { where: { id }, context: SYS })) as any[])[0].resubmitting_since ?? null;

    for (const door of ['resubmit', 'recall'] as const) {
      it(`a resubmit cut off after its claim: a ${door} gets 409 for ten minutes, then takes effect`, async () => {
        const req = await returned();
        // Held for good after its claim, as a process that ended there leaves it.
        const stop = gate.hold(afterTheClaim);
        const cutOff = answered(DOORS['the submitter resubmits'](req.request));
        await Promise.race([stop.at, cutOff]);
        const call = (minutes: number) => answered(later(minutes)[door](req.request, { actorId: 'owner' }, as('owner')));

        expect(await call(9)).toEqual({ ok: false, message: expect.stringMatching(/^INVALID_STATE: /) });
        expect(await told(req)).toMatchObject({ request: 'returned', run: 'paused', timeline: ['revise'] });

        expect(await call(11)).toMatchObject({ ok: true });
        expect(await told(req)).toMatchObject(door === 'resubmit' ? RESUBMITTED : RECALLED);
        expect(await rounds(req.memo)).toEqual(door === 'resubmit' ? ['pending', 'returned'] : ['recalled']);

        expect(await markOf(req.request)).toBeNull();

        // A process that was only slow finds the request moved on.
        stop.release();
        expect(await cutOff).toMatchObject({ ok: false });
        expect(await rounds(req.memo)).toEqual(door === 'resubmit' ? ['pending', 'returned'] : ['recalled']);
      });
    }

    it('while a resubmit is carried out, the operator\'s continue gets 409 and writes nothing; after ten minutes it reads the request as before', async () => {
      const req = await returned();
      const stop = gate.hold(afterTheClaim);
      const resubmit = answered(DOORS['the submitter resubmits'](req.request));
      await Promise.race([stop.at, resubmit]);
      const row = async () => ((await ql.find('sys_approval_request', { where: { id: req.request }, context: SYS })) as any[])[0];
      const marked = await row();
      const goOn = (minutes: number) => answered(later(minutes).continueRestoredRun(req.request, { requestedBy: 'operator' }));

      expect(await goOn(9)).toEqual({ ok: false, message: expect.stringMatching(/^INVALID_STATE: this request is already being resubmitted/) });
      // No action on the request yet, so past the mark there is no outcome to continue with.
      const past = await goOn(11);
      expect(past).toEqual({ ok: false, message: expect.not.stringContaining('already being resubmitted') });
      expect(await row()).toEqual(marked);
      expect(await told(req)).toMatchObject({ request: 'returned', run: 'paused', timeline: ['revise'] });

      // The resubmit it met still takes effect.
      stop.release();
      expect(await resubmit).toMatchObject({ ok: true, value: { resumed: true } });
      expect(await told(req)).toMatchObject(RESUBMITTED);
    });

    it('a resubmit takes off its own mark, and never a later one', async () => {
      const req = await returned();
      const host = { engine: gate.engine, systemContext: SYS };
      const [older, newer] = ['2026-12-31T10:00:00.000Z', '2026-12-31T10:20:00.000Z'];
      await ql.update('sys_approval_request', { id: req.request, resubmitting_since: newer }, { context: SYS });
      await underResubmitMark(host, req.request, older, async () => {});
      expect(new Date(await markOf(req.request)).toISOString()).toBe(newer);
      await underResubmitMark(host, req.request, newer, async () => {});
      expect(await markOf(req.request)).toBeNull();
    });
  });
}
