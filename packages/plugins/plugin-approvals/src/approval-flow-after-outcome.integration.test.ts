// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The flow after an approval goes on from a pause only while no newer approval
 * opened a request on the same status field since its outcome was written on
 * the record as a closed value (ADR-0019 R8). Where one did, the run is
 * cancelled with the runs that wait on it, and it is told.
 *
 * The real kernel, engine, automation service and approval nodes, over a file
 * SQLite. A second process is a second automation engine and approval service
 * over the same database.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { admittedSessionOf, ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RESUME_OPERATOR_ADMISSION } from '@objectstack/spec/contracts';
import { AutomationEngine, AutomationServicePlugin, ObjectStoreSuspendedRunStore, installBuiltinNodes } from '@objectstack/service-automation';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { outcomeNotWrittenNoteText } from './approval-service/between-steps.js';
import { bindApprovalLockHook } from './lifecycle-hooks.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { SysApprovalToken } from './sys-approval-token.object.js';
import { readsBatchItems } from './batch-items.testkit.js';

const ORG = 'org_default';
const SYS = { isSystem: true, tenantId: ORG } as const;
const as = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;
const text = (name: string) => ({ name, type: 'text' as const });
const STATUS = {
  name: 'approval_status', type: 'select' as const, defaultValue: 'draft',
  options: ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled', 'paid'].map((value) => ({ label: value, value })),
};
const CLOSED: Array<[string, Record<string, string[]> | undefined]> = [
  ['crm_invoice', { approval_status: ['approved', 'rejected', 'paid'], other_status: ['approved', 'rejected'] }],
  ['crm_order', { approval_status: ['approved'] }],
  ['crm_claim', { approval_status: ['rejected'] }],
  ['crm_payment', { approval_status: ['paid'] }],
  ['crm_memo', undefined],
];
const OBJECTS = CLOSED.map(([name, closedStates]) => ({
  name, label: name, ...(closedStates ? { closedStates } : {}),
  fields: { name: text('name'), amount: { name: 'amount', type: 'number' as const }, approval_status: STATUS, other_status: { ...STATUS, name: 'other_status' } },
}));

const edge = (source: string, target: string, label?: string) => ({ id: `${source}_${target}_${label ?? ''}`, source, target, ...(label ? { label } : {}) });
const step = (id: string, approvalStatusField = 'approval_status') => ({
  id, type: 'approval', label: id, config: { approvers: [{ type: 'user', value: 'ann' }], behavior: 'first_response', approvalStatusField },
});
const node = (id: string, type: string, more: Record<string, unknown> = {}) => ({ id, type, label: id, ...more });
const flow = (name: string, nodes: unknown[], edges: unknown[], more: Record<string, unknown> = {}) => ({
  name, label: name, type: 'autolaunched', nodes: [node('start', 'start'), ...nodes, node('end', 'end')], edges, ...more,
});
const WAIT = node('wait', 'wait', { waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } });
const HOLD = node('wait', 'hold');
/** A pause of a node type that declares it only once the first request has opened: see `declares`. */
const QUIET = node('wait', 'quiet');
const SCREEN = node('wait', 'screen', { config: { title: 'Pay', fields: [{ name: 'note', label: 'Note', type: 'text' }] } });
const AFTER = node('after', 'passed');
/** One approval, then a pause, then `after`, on both its branches. */
const pays = (name: string, pause: unknown, before: ReturnType<typeof node>[] = []) => flow(name, [step('only'), ...before, pause, AFTER], [
  edge('start', 'only'), edge('only', before[0]?.id ?? 'wait', 'approve'), edge('only', 'wait', 'reject'),
  ...before.map((n) => edge(n.id, 'wait')), edge('wait', 'after'), edge('after', 'end'),
]);
const decides = (name: string, ...args: Parameters<typeof step>) => flow(name, [step(...args)], [
  edge('start', args[0]), edge(args[0], 'end', 'approve'), edge(args[0], 'end', 'reject'),
]);
const call = (flowName: string) => node('call', 'subflow', { config: { flowName } });
const FLOWS = [
  pays('waits', WAIT),
  pays('holds', HOLD),
  pays('pauses', QUIET),
  { ...pays('asks', SCREEN), type: 'screen' },
  flow('moves_on', [step('only'), HOLD, node('pay', 'update_record', {
    config: { objectName: 'crm_invoice', filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { approval_status: 'paid' } },
  }), node('again', 'hold'), AFTER], [
    edge('start', 'only'), edge('only', 'wait', 'approve'), edge('only', 'end', 'reject'), edge('wait', 'pay'), edge('pay', 'again'),
    edge('again', 'after'), edge('after', 'end'),
  ], { runAs: 'system' }),
  pays('fails', HOLD, [node('fail', 'fail')]),
  decides('decides', 'only'),
  decides('decides_other', 'only', 'other_status'),
  flow('two_steps', [step('first'), QUIET, step('second')], [
    edge('start', 'first'), edge('first', 'wait', 'approve'), edge('first', 'end', 'reject'), edge('wait', 'second'),
    edge('second', 'end', 'approve'), edge('second', 'end', 'reject'),
  ]),
  flow('no_approval', [HOLD, AFTER], [edge('start', 'wait'), edge('wait', 'after'), edge('after', 'end')]),
  flow('calls_decides', [call('decides'), HOLD, AFTER], [edge('start', 'call'), edge('call', 'wait'), edge('wait', 'after'), edge('after', 'end')]),
  flow('calls_holds', [call('holds'), node('later', 'passed')], [edge('start', 'call'), edge('call', 'later'), edge('later', 'end')]),
  flow('approves_and_calls', [step('only'), call('no_approval'), node('later', 'passed')], [
    edge('start', 'only'), edge('only', 'call', 'approve'), edge('only', 'end', 'reject'), edge('call', 'later'), edge('later', 'end'),
  ]),
  flow('batch', [
    node('each', 'map', { config: { collection: { dialect: 'cel', source: 'items' }, flowName: 'pauses', itemObject: 'crm_invoice', outputVariable: 'signed' } }),
    node('later', 'passed'),
  ], [edge('start', 'each'), edge('each', 'later'), edge('later', 'end')], { variables: [{ name: 'items', type: 'list', isInput: true }] }),
];

let dir: string;
let kernel: ObjectKernel;
let ql: ObjectQL;
let automation: AutomationEngine;
let svc: ApprovalService;
let records = 0;
const notices: any[] = [];
const passed: string[] = [];
let failing = true;
/** The timers that are armed, by job name. */
const jobs = new Map<string, () => Promise<unknown>>();
const JOBS = {
  name: 'test.jobs', version: '1.0.0',
  init(ctx: any) {
    ctx.registerService('job', {
      schedule: async (name: string, _at: unknown, handler: () => Promise<unknown>) => { jobs.set(name, handler); },
      cancel: async (name: string) => { jobs.delete(name); },
    });
  },
};
const logger: any = { debug() {}, info() {}, warn() {}, error() {}, child() { return logger; } };

/**
 * A node type that pauses, and whether it declares so. An approval on an object
 * that closes does not open where a declared pause stands between two steps or
 * in a batch, and a run may stand at one all the same: its type changed since.
 */
const declares = (engine: AutomationEngine, type: string, supportsPause: boolean) => (engine as any).registerNodeExecutor({
  type, descriptor: { type, supportsPause, resumeAuthority: 'any' },
  async execute() { return { success: true, suspend: true, correlation: type }; },
});
/** The approvals plugin's part of one process on `engine`. */
function approvalsOn(engine: AutomationEngine): ApprovalService {
  const service = new ApprovalService({ engine: ql as any, logger });
  service.noteSweepClockScheduled();
  service.attachMessaging({ emit: async (notice: any) => { notices.push(notice); } } as any);
  service.attachAutomation(engine as any);
  (service as any).holders.organizationAdministrators = async () => ({ ids: ['boss'] });
  registerApprovalNode(engine as any, service, logger);
  (engine as any).registerNodeExecutor({
    type: 'passed', descriptor: { type: 'passed', supportsPause: false },
    async execute(n: any, variables: Map<string, unknown>) { passed.push([n.id, JSON.stringify(variables.get('signed') ?? null)].join(' ')); return { success: true }; },
  });
  declares(engine, 'hold', true);
  readsBatchItems(engine, async (object, id) => [await recordOf(object, id)]);
  declares(engine, 'quiet', true);
  (engine as any).registerNodeExecutor({
    type: 'fail', descriptor: { type: 'fail', supportsPause: false },
    async execute() { if (failing) throw new Error('the node failed'); return { success: true }; },
  });
  return service;
}
/** A second process over the same database: a restart, where the first one is not used any more. */
function anotherProcess(): { automation: AutomationEngine; svc: ApprovalService } {
  const engine = new AutomationEngine(logger, new ObjectStoreSuspendedRunStore(ql as any, logger));
  installBuiltinNodes(engine, { logger, getService: (name: string) => kernel.getService(name) } as never);
  const service = approvalsOn(engine);
  for (const f of FLOWS) engine.registerFlow(f.name, f as any);
  return { automation: engine, svc: service };
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'approval-flow-after-outcome-'));
  kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(JOBS as any);
  await kernel.use(new AutomationServicePlugin());
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');
  automation = kernel.getService<AutomationEngine>('automation');
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
  await driver.connect();
  ql.registerDriver(driver, true);
  for (const def of [...OBJECTS, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
    ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
  }
  ql.registry.registerObject({ name: 'sys_user', label: 'User', tenancy: { enabled: false }, fields: { id: { ...text('id'), primaryKey: true }, email: text('email') } } as any, '@objectstack/plugin-auth');
  ql.registry.registerObject({ name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: text('name'), slug: text('slug') } } as any, '@objectstack/plugin-auth');
  await ql.syncSchemas();
  await ql.insert('sys_organization', { id: ORG, name: 'Default', slug: 'default' }, { context: SYS } as any);
  for (const id of ['owner', 'ann']) await ql.insert('sys_user', { id, email: `${id}@example.test` }, { context: SYS });
  svc = approvalsOn(automation);
  bindApprovalLockHook(ql as any, logger);
  for (const f of FLOWS) automation.registerFlow(f.name, f as any);
}, 60_000);
afterAll(async () => {
  await kernel?.shutdown();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => { passed.length = 0; notices.length = 0; failing = true; });

const recordOf = async (object: string, id: string) => (await ql.find(object, { where: { id }, context: SYS }) as any[])[0];
const requestsOn = async (id: string) =>
  await ql.find('sys_approval_request', { where: { record_id: id }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS }) as any[];
const create = (object: string, id: string) =>
  ql.insert(object, { id, name: id, amount: 100, organization_id: ORG }, { context: SYS } as any);
const pendingOn = async (id: string) => (await requestsOn(id)).find((r) => r.status === 'pending');
const linesOf = async (request: string) =>
  (await ql.find('sys_approval_action', { where: { request_id: request }, context: SYS }) as any[]).map((a) => String(a.comment ?? '')).filter((line) => line.startsWith('The flow after the approval'));
const statusOf = async (run: string, engine = automation) => (await engine.getRun(run))?.status;
/** A later request opens at a later instant. */
const later = () => new Promise((r) => setTimeout(r, 3));
const start = async (name: string, object: string, id: string) => {
  declares(automation, 'quiet', false);
  const started = await automation.execute(name, { object, record: await recordOf(object, id), userId: 'owner' } as any) as any;
  declares(automation, 'quiet', true);
  return started.runId as string;
};
const decide = async (id: string, decision: 'approve' | 'reject' = 'approve') => {
  await svc.decide((await pendingOn(id)).id, { decision, actorId: 'ann', comment: 'seen' }, as('ann'));
  await later();
};
/** A record of `object` whose approval of the flow `name` is over, with the outcome written, and where its run waits. */
async function waiting(name: string, object = 'crm_invoice', decision: 'approve' | 'reject' = 'approve'): Promise<{ id: string; run: string; request: any }> {
  const id = `r${++records}`;
  await create(object, id);
  const run = await start(name, object, id);
  await decide(id, decision);
  const [request] = await requestsOn(id);
  expect(request.unjudged_since ?? null).toBeNull();
  return { id, run, request };
}
/**
 * A batch over two records, whose first item was approved and waits. The outcome
 * of an item whose request names the nodes between its steps is written once
 * its run is over (`stamped`); of one that names none, as it is decided.
 */
async function batchOfTwo(stamped: boolean): Promise<{ ids: string[]; batch: string; item: { id: string; run: string; request: any } }> {
  const ids = [`r${++records}`, `r${++records}`];
  for (const id of ids) await create('crm_invoice', id);
  declares(automation, 'quiet', false);
  const { runId: batch } = await automation.execute('batch', {
    userId: 'owner', params: { items: await Promise.all(ids.map((id) => recordOf('crm_invoice', id))) },
  } as any) as any;
  declares(automation, 'quiet', true);
  if (!stamped) await ql.update('sys_approval_request', { id: (await pendingOn(ids[0])).id, between_steps_json: null }, { context: SYS } as any);
  await decide(ids[0]);
  const [request] = await requestsOn(ids[0]);
  return { ids, batch, item: { id: ids[0], run: request.flow_run_id, request } };
}
/** Comments the platform did not leave: a person's, one taken under a slot, and one whose author is no longer there. */
const NOT_ITS_OWN: Array<[string, Record<string, unknown>]> = [
  ['of a person', { actor_id: 'ann' }], ['under a slot', { actor_id: null, acted_as: 'position:finance' }], ['that names nobody', { actor_id: null }],
];
type End = 'pending' | 'approve' | 'reject' | 'recall';
/** A newer approval on the record: left open, decided or recalled. */
async function newer(id: string, end: End = 'pending', object = 'crm_invoice', name = 'decides'): Promise<void> {
  await start(name, object, id);
  if (end === 'recall') await svc.recall((await pendingOn(id)).id, { actorId: 'owner' } as any, as('owner'));
  else if (end !== 'pending') await decide(id, end);
  await later();
}
async function expectStopped(older: { id: string; run: string; request: any }, runs = [older.run]): Promise<void> {
  for (const run of runs) expect(await statusOf(run)).toBe('cancelled');
  expect(passed).toEqual([]);
  expect(await linesOf(older.request.id)).toHaveLength(1);
  const told = notices.filter((n) => n.dedupKey === `approval-abandoned-${older.request.id}`);
  expect(told.map((n) => [...n.audience].sort())).toEqual([['boss', 'owner']]);
  expect((await requestsOn(older.id))[0]).toMatchObject({ status: older.request.status, unjudged_since: null });
}
/** An approval that is over and waits, its outcome kept off the record by a newer one; `before` runs ahead of that. */
async function notWritten(before?: (older: any, newer: any) => Promise<unknown>, object = 'crm_invoice', decision: 'approve' | 'reject' = 'approve'): Promise<{ id: string; run: string; request: any }> {
  const id = `r${++records}`;
  await create(object, id);
  const run = await start('holds', object, id);
  const judge = (svc as any).judgeApproval;
  (svc as any).judgeApproval = async () => 'undetermined';
  await decide(id);
  (svc as any).judgeApproval = judge;
  await newer(id, 'pending', object);
  const [older, later] = await requestsOn(id);
  await before?.(older, later);
  await decide(id, decision);
  await svc.reconcileMarkedApprovals();
  return { id, run, request: (await requestsOn(id))[0] };
}
/** Reads of `object`, the approval requests where none is named, fail while `fn` runs. */
async function unreadable<T>(fn: () => Promise<T>, object = 'sys_approval_request'): Promise<T> {
  const engine = (svc as any).engine;
  const find = engine.find;
  engine.find = async (name: string, query: any) => {
    if (name === object) throw new Error('the store did not answer');
    return find.call(engine, name, query);
  };
  try { return await fn(); } finally { engine.find = find; }
}
/** The reads of the approval tables while `fn` runs. */
async function reads(fn: () => Promise<unknown>): Promise<number> {
  const engine = (svc as any).engine;
  const find = engine.find;
  let count = 0;
  engine.find = async (name: string, query: any) => { if (name.startsWith('sys_approval')) count++; return find.call(engine, name, query); };
  try { await fn(); } finally { engine.find = find; }
  return count;
}

describe('the flow after an approval, where a newer approval opened on the record since', () => {
  it.each<[string, End]>([['pending', 'pending'], ['approved', 'approve'], ['rejected', 'reject'], ['recalled', 'recall']])(
    'does not go on beside one that is %s, and the record is not written', async (_what, end) => {
      const older = await waiting('holds');
      await newer(older.id, end);
      const before = await recordOf('crm_invoice', older.id);

      expect(await automation.resume(older.run)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND' });

      await expectStopped(older);
      expect(await recordOf('crm_invoice', older.id)).toEqual(before);
      expect((await linesOf(older.request.id))[0]).toContain('What was already done stays done.');
      expect((await requestsOn(older.id))[1].status).toBe({ pending: 'pending', approve: 'approved', reject: 'rejected', recall: 'recalled' }[end]);
    });

  it('does not go on after a rejection either, where the object closes on it as well', async () => {
    const older = await waiting('holds', 'crm_invoice', 'reject');
    await newer(older.id, 'approve');

    await automation.resume(older.run);

    await expectStopped(older);
  });

  it.each<[string, End]>([['pending', 'pending'], ['approved', 'approve'], ['rejected', 'reject'], ['recalled', 'recall']])(
    'does not go on after a rejection where the object closes on `rejected` alone, beside one that is %s', async (_what, end) => {
      const older = await waiting('holds', 'crm_claim', 'reject');
      await newer(older.id, end, 'crm_claim');
      const before = await recordOf('crm_claim', older.id);

      expect(await automation.resume(older.run)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND' });

      await expectStopped(older);
      expect(await recordOf('crm_claim', older.id)).toEqual(before);
    });

  describe('after an approval that was approved, where the object closes on `rejected` alone', () => {
    it('does not go on once a newer approval was rejected, and the record is not written', async () => {
      const older = await waiting('holds', 'crm_claim');
      await newer(older.id, 'reject', 'crm_claim');
      const before = await recordOf('crm_claim', older.id);
      expect(before.approval_status).toBe('rejected');

      expect(await automation.resume(older.run)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND' });

      await expectStopped(older);
      expect(await recordOf('crm_claim', older.id)).toEqual(before);
    });

    it('does not go on from a timer either', async () => {
      const older = await waiting('waits', 'crm_claim');
      await newer(older.id, 'reject', 'crm_claim');

      await jobs.get([...jobs.keys()].find((name) => name.includes(older.run))!)!();

      await expectStopped(older);
    });

    it('does not go on where its outcome was not written, because the newer approval had closed the record', async () => {
      const { id, run, request } = await notWritten(undefined, 'crm_claim', 'reject');
      expect(await recordOf('crm_claim', id)).toMatchObject({ approval_status: 'rejected' });

      await automation.resume(run);

      expect(await statusOf(run)).toBe('cancelled');
      expect(passed).toEqual([]);
      expect(await linesOf(request.id)).toHaveLength(1);
    });

    it.each(['sys_approval_request', 'crm_claim'])('is not resumed while `%s` cannot be read, and is judged once it can', async (unread) => {
      const older = await waiting('holds', 'crm_claim');
      await newer(older.id, 'reject', 'crm_claim');

      expect((await unreadable(() => automation.resume(older.run), unread)).success).toBe(false);
      expect(await statusOf(older.run)).toBe('paused');
      expect(passed).toEqual([]);

      await automation.resume(older.run);
      await expectStopped(older);
    });
  });

  it('does not go on from a timer: no edge is followed, and the timer is taken down', async () => {
    const older = await waiting('waits');
    await newer(older.id);
    const [job] = [...jobs.keys()].filter((name) => name.includes(older.run));

    await jobs.get(job)!();

    await expectStopped(older);
    expect(jobs.has(job)).toBe(false);
  });

  it('does not go on from a screen: the submission is refused', async () => {
    const older = await waiting('asks');
    await newer(older.id);

    expect(await automation.resume(older.run, { variables: { note: 'paid' } } as any)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND' });

    await expectStopped(older);
  });

  it('does not go on in the flow that called the one with the approval', async () => {
    const older = await waiting('calls_decides');
    await newer(older.id, 'approve');

    await automation.resume(older.run);

    await expectStopped(older);
  });

  it.each(['the called run', 'the run that called it'])('does not go on in a called flow, resumed through %s: both runs are cancelled', async (by) => {
    const older = await waiting('approves_and_calls');
    const child = automation.listSuspendedRuns().find((r) => r.flowName === 'no_approval')!.runId;
    await newer(older.id);

    expect((await automation.resume(by === 'the called run' ? child : older.run)).code).toBe('RUN_NOT_FOUND');

    await expectStopped(older, [older.run, child]);
  });

  it('does not go on where the called flow holds the approval and the pause: the run that called it is cancelled too', async () => {
    const older = await waiting('calls_holds');
    await newer(older.id);

    await automation.resume(older.request.flow_run_id);

    await expectStopped(older, [older.request.flow_run_id, older.run]);
  });

  it('does not go on in an item of a batch: the item is recorded as cancelled, and the batch goes on', async () => {
    const { ids, batch, item } = await batchOfTwo(false);
    await newer(ids[0]);

    await automation.resume(item.run);

    await expectStopped(item);
    await decide(ids[1]);
    await automation.resume((await requestsOn(ids[1]))[0].flow_run_id);
    expect(await statusOf(batch)).toBe('completed');
    expect(passed.at(-1)).toContain(`"$status":"cancelled","$itemRunId":"${item.run}"`);
  });

  it('wakes the batch of a stopped item with the session of the request that resumed the item', async () => {
    const { ids, item } = await batchOfTwo(false);
    await newer(ids[0]);
    const resume = vi.spyOn(automation, 'resume');
    try {
      await automation.resume(item.run, { [Symbol.for('objectstack.core.admittedSession')]: { sessionId: 'resumer', userId: 'ann' } } as any);
      const [, ...wakes] = resume.mock.calls;
      expect(wakes.map(([, signal]) => [signal?.correlation, admittedSessionOf(signal)?.sessionId])).toEqual([[`map:${item.run}`, 'resumer']]);
    } finally { resume.mockRestore(); }

    await expectStopped(item);
  });

  it('does not go on once its run was put back at the step that was decided', async () => {
    const id = `r${++records}`;
    await create('crm_invoice', id);
    const run = await start('fails', 'crm_invoice', id);
    await svc.decide((await pendingOn(id)).id, { decision: 'approve', actorId: 'ann' }, as('ann')).catch(() => undefined);
    await later();
    const [request] = await requestsOn(id);
    expect((await recordOf('crm_invoice', id)).approval_status).toBe('approved');
    await newer(id);
    failing = false;
    expect((await automation.restoreConsumedSuspension(run)).restored).toBe(true);

    expect(await svc.continueRestoredRun(request.id)).toMatchObject({ resumed: false, resumeError: expect.stringContaining('a newer approval was opened on the record') });

    await expectStopped({ id, run, request });
  });

  it('opens on no record where the run names no object of its own, whatever the record says', async () => {
    const id = `r${++records}`;
    await create('crm_invoice', id);
    const run = await automation.execute('holds', {
      record: { ...(await recordOf('crm_invoice', id)), object_name: 'crm_invoice' }, userId: 'owner',
    } as any) as any;

    expect(run).toMatchObject({ success: false, error: expect.stringContaining('no target object') });
    expect(await requestsOn(id)).toEqual([]);
  });

  it('does not go on after a restart', async () => {
    const older = await waiting('waits');
    await newer(older.id);
    const second = anotherProcess();

    // An operator's resume: the timer has not run out, and nobody else ends it early.
    expect((await second.automation.resume(older.run, { [RESUME_OPERATOR_ADMISSION]: async () => true })).code).toBe('RUN_NOT_FOUND');

    expect(await statusOf(older.run, second.automation)).toBe('cancelled');
    expect(passed).toEqual([]);
    expect(await linesOf(older.request.id)).toHaveLength(1);
  });

  it('is stopped by two processes at once, and told once', async () => {
    const older = await waiting('holds');
    await newer(older.id);
    const second = anotherProcess();

    const answers = await Promise.all([automation.resume(older.run), second.automation.resume(older.run)]);

    expect(answers.map((a) => a.success)).toEqual([false, false]);
    expect(await statusOf(older.run, anotherProcess().automation)).toBe('cancelled');
    expect(passed).toEqual([]);
    expect(await linesOf(older.request.id)).toHaveLength(1);
    expect(new Set(notices.filter((n) => String(n.dedupKey).endsWith(older.request.id)).map((n) => n.dedupKey)).size).toBe(1);
    expect((await requestsOn(older.id))[0].unjudged_since ?? null).toBeNull();
  });

  it.each(['before it cancelled the run', 'before it told why'])('is ended by the reconciler where the process stopped %s, once', async (when) => {
    const older = await waiting('holds');
    await newer(older.id);
    const [cancel, tell] = [automation.cancelRun, (svc as any).tellOfLateEnd];
    if (when.includes('cancelled')) (automation as any).cancelRun = async () => { throw new Error('the process stopped'); };
    else (svc as any).tellOfLateEnd = async () => { throw new Error('the process stopped'); };
    const answer = await automation.resume(older.run);
    Object.assign(automation as any, { cancelRun: cancel });
    (svc as any).tellOfLateEnd = tell;
    expect(answer.code).toBe(when.includes('cancelled') ? 'STORE_UNAVAILABLE' : 'RUN_NOT_FOUND');
    expect(passed).toEqual([]);
    expect((await requestsOn(older.id))[0].unjudged_since).not.toBeNull();

    expect((await svc.reconcileMarkedApprovals()).judged).toMatchObject({ ended: 1 });
    await svc.reconcileMarkedApprovals();

    await expectStopped(older);
  });

  it('is told nothing of where another process took the run on before it was stopped', async () => {
    const older = await waiting('holds');
    await newer(older.id);
    const cancel = automation.cancelRun;
    (automation as any).cancelRun = async () => { throw new Error('the process stopped'); };
    await automation.resume(older.run);
    (automation as any).cancelRun = cancel;
    const getRun = automation.getRun;
    const suspensionOf = automation.suspensionOf;
    Object.assign(automation as any, { suspensionOf: async () => undefined, getRun: async () => ({ status: 'completed' }) });
    try {
      expect((await svc.reconcileMarkedApprovals()).judged).toMatchObject({ judged: 1 });
    } finally { Object.assign(automation as any, { getRun, suspensionOf }); }

    expect(await linesOf(older.request.id)).toEqual([]);
    expect(notices.filter((n) => n.dedupKey === `approval-abandoned-${older.request.id}`)).toEqual([]);
    const [request] = await requestsOn(older.id);
    expect(request.unjudged_since ?? null).toBeNull();
    expect(JSON.parse(request.node_config_json).__flowStopped).toBeUndefined();
  });

  it('leaves the record open to an edit of the newer approval while the stop is still to be finished', async () => {
    const older = await waiting('holds');
    await newer(older.id, 'recall');
    await ql.update('crm_invoice', { id: older.id, approval_status: 'draft' }, { context: SYS });
    const cancel = automation.cancelRun;
    (automation as any).cancelRun = async () => { throw new Error('the process stopped'); };
    await automation.resume(older.run);
    (automation as any).cancelRun = cancel;

    await ql.update('crm_invoice', { id: older.id, amount: 700 }, { context: as('owner') });

    expect((await recordOf('crm_invoice', older.id)).amount).toBe(700);
    await svc.reconcileMarkedApprovals();
  });

  it.each(['timer', 'plugin pause', 'caller of a called flow'])('stays parked where the approvals cannot be read (%s), and is stopped once they can', async (what) => {
    const older = await waiting(what === 'timer' ? 'waits' : what === 'plugin pause' ? 'holds' : 'approves_and_calls');
    await newer(older.id);
    const [job] = [...jobs.keys()].filter((name) => name.includes(older.run));

    await unreadable(async () => {
      if (what === 'timer') expect(await jobs.get(job)!()).toEqual({ outcome: 'degraded', reason: 'STORE_UNAVAILABLE' });
      else expect((await automation.resume(older.run)).code).toBe('STORE_UNAVAILABLE');
    });

    expect(passed).toEqual([]);
    expect(await statusOf(older.run)).toBe('paused');
    if (what === 'timer') await jobs.get(job)!(); else await automation.resume(older.run);
    await expectStopped(older);
  });
});

describe('the flow after an approval goes on', () => {
  const goesOn = async (older: { id: string; run: string; request: any }, engine = automation) => {
    expect((await engine.resume(older.run)).success).toBe(true);
    expect(passed.length).toBeGreaterThan(0);
    expect(await linesOf(older.request.id)).toEqual([]);
    expect(notices.filter((n) => String(n.dedupKey).startsWith('approval-abandoned-'))).toEqual([]);
  };

  it('where no newer approval opened, whatever the status of the record reads by now', async () => {
    const older = await waiting('moves_on');
    expect((await automation.resume(older.run)).success).toBe(true);
    expect((await recordOf('crm_invoice', older.id)).approval_status).toBe('paid');
    await goesOn(older);
  });

  it('beside a newer approval on another status field', async () => {
    const older = await waiting('holds');
    await newer(older.id, 'approve', 'crm_invoice', 'decides_other');
    await goesOn(older);
  });

  it('beside an approval of another record', async () => {
    const older = await waiting('holds');
    const other = await waiting('holds');
    await newer(other.id);
    await goesOn(older);
  });

  it.each([
    ['closes on no value', 'crm_memo', 'approve'],
    ['closes on neither decision and the older one was approved', 'crm_payment', 'approve'],
    ['closes on neither decision and the older one was rejected', 'crm_payment', 'reject'],
    ['closes on `approved` alone and the older one was rejected', 'crm_order', 'reject'],
    ['closes on `rejected` alone and the older one was approved', 'crm_claim', 'approve'],
  ] as const)('where the object %s', async (_what, object, decision) => {
    const older = await waiting('holds', object, decision);
    await newer(older.id, 'approve', object);
    await goesOn(older);
  });

  it.each<[string, End]>([['pending', 'pending'], ['recalled', 'recall']])(
    'where the object closes on `rejected` alone, the older one was approved and the newer one is %s', async (_what, end) => {
      const older = await waiting('holds', 'crm_claim');
      await newer(older.id, end, 'crm_claim');
      await goesOn(older);
    });

  it('where the object closes on `rejected` alone, the older one was approved, and the record was moved to an open value since the newer one was rejected', async () => {
    const older = await waiting('holds', 'crm_claim');
    await newer(older.id, 'reject', 'crm_claim');
    await ql.update('crm_claim', { id: older.id, approval_status: 'draft' }, { context: SYS });
    await goesOn(older);
  });

  it('where the object closes on `rejected` alone, beside an approval that started earlier and was rejected later', async () => {
    const earlier = await waitingBetween('crm_claim');
    const run = await start('holds', 'crm_claim', earlier.id);
    await decide(earlier.id);
    await automation.resume(earlier.run);
    await decide(earlier.id, 'reject');
    expect((await requestsOn(earlier.id)).map((r) => r.status)).toEqual(['approved', 'approved', 'rejected']);
    expect((await recordOf('crm_claim', earlier.id)).approval_status).toBe('rejected');

    await goesOn({ id: earlier.id, run, request: (await requestsOn(earlier.id))[1] });
  });

  it('beside an older approval that opens a later step', async () => {
    const first = await waitingBetween();
    const id = first.id;
    const run = await start('holds', 'crm_invoice', id);
    await decide(id);
    for (const r of await requestsOn(id)) if (r.unjudged_since != null) await ql.update('sys_approval_request', { id: r.id, unjudged_since: null }, { context: SYS });
    await ql.insert('sys_approval_request', {
      id: `areq_later_${id}`, object_name: 'crm_invoice', record_id: id, status: 'pending', process_name: 'flow:two_steps', flow_run_id: first.run,
      root_run_id: first.run, record_run_id: first.run, organization_id: ORG, node_config_json: JSON.stringify({ approvers: [], approvalStatusField: 'approval_status' }),
      created_at: new Date().toISOString(),
    }, { context: SYS });

    await goesOn({ id, run, request: (await requestsOn(id))[1] });
  });

  it('where the newer approval had ended before the outcome that waited for it was written', async () => {
    const id = `r${++records}`;
    await create('crm_invoice', id);
    const run = await start('holds', 'crm_invoice', id);
    const judge = (svc as any).judgeApproval;
    (svc as any).judgeApproval = async () => 'undetermined';
    await decide(id);
    (svc as any).judgeApproval = judge;
    await newer(id, 'recall');
    await svc.reconcileMarkedApprovals();
    expect(await recordOf('crm_invoice', id)).toMatchObject({ approval_status: 'approved' });

    await goesOn({ id, run, request: (await requestsOn(id))[0] });
  });

  it('as before where its outcome was not written on the record', async () => {
    const { run, request } = await notWritten();
    expect(await outcomeLinesOf(request.id)).toHaveLength(1);

    expect((await automation.resume(run)).success).toBe(true);

    expect(passed).toHaveLength(1);
    expect(await linesOf(request.id)).toEqual([]);
  });

  it.each(NOT_ITS_OWN)("not where a comment %s says that its outcome was not written: the platform's own lines alone count", async (_who, by) => {
    const { request } = await notWritten();
    const [line] = await outcomeLinesOf(request.id);
    const older = await waiting('holds');
    await comment(older.request.id, line.comment, by);
    await newer(older.id);

    await automation.resume(older.run);

    await expectStopped(older);
  });

  it.each(NOT_ITS_OWN)('and its own line stays where a comment %s says the same before it', async (_who, by) => {
    const { run, request } = await notWritten((latest, later) => comment(latest.id,
      outcomeNotWrittenNoteText('approved', `the request '${later.id}' of another approval was decided on the record since.`), by));

    const lines = await outcomeLinesOf(request.id);
    expect(lines.map((line) => String(line.id).startsWith('said_')).sort()).toEqual([false, true]);
    expect(new Set(lines.map((line) => line.comment)).size).toBe(1);
    expect((await automation.resume(run)).success).toBe(true);
    expect(passed).toHaveLength(1);
  });

  it('as before in an item of a batch whose outcome waits for the end of its run', async () => {
    const { ids, item } = await batchOfTwo(true);
    await newer(ids[0]);
    expect((await requestsOn(ids[0]))[0].unjudged_since).not.toBeNull();

    expect((await automation.resume(item.run)).success).toBe(true);

    expect(passed).toHaveLength(1);
  });

  it('to its next step, whose request the step itself judges', async () => {
    const { id, run } = await waitingBetween();

    expect((await automation.resume(run)).success).toBe(true);

    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['approved', 'pending']);
  });

  it('with an engine that asks nothing', async () => {
    const executors: any[] = [];
    registerApprovalNode({ registerNodeExecutor: (e: any) => executors.push(e) } as any, svc, logger);
    expect(executors.map((e) => e.type).sort()).toEqual(['approval', 'approval_reassign', 'approval_revise']);
  });

  it('reads the approvals twice where it goes on, once between two steps, and never without an approval or a closing object', async () => {
    const [closed, open, between] = [await waiting('holds'), await waiting('holds', 'crm_memo'), await waitingBetween()];
    expect(await reads(async () => { await automation.resume(closed.run); })).toBe(2);
    expect(await reads(async () => { await automation.resume(open.run); })).toBe(0);
    const id = `r${++records}`;
    await create('crm_invoice', id);
    const run = await start('no_approval', 'crm_invoice', id);
    expect(await reads(async () => { await automation.resume(run); })).toBe(0);
    const asked = await reads(async () => { await svc.judgeResumingFlow({
      runId: between.run, nodeId: 'wait', nodeType: 'hold', context: {}, passed: [{ runId: between.run, object: 'crm_invoice', recordId: between.id }], rootRunId: between.run,
    }); });
    expect(asked).toBe(1);
  });

  const outcomeLinesOf = async (request: string) =>
    (await ql.find('sys_approval_action', { where: { request_id: request, action: 'comment' }, context: SYS }) as any[])
      .filter((a) => String(a.comment).includes('was not written on the record'));
  const comment = (request: string, text: string, by: Record<string, unknown>) => ql.insert('sys_approval_action', {
    id: `said_${request}`, request_id: request, organization_id: ORG, step_index: 0, action: 'comment', ...by, comment: text,
    created_at: new Date().toISOString(),
  }, { context: SYS } as any);

  /** A record whose approval waits between its two steps. */
  async function waitingBetween(object = 'crm_invoice'): Promise<{ id: string; run: string }> {
    const id = `r${++records}`;
    await create(object, id);
    const run = await start('two_steps', object, id);
    await decide(id);
    return { id, run };
  }
});
