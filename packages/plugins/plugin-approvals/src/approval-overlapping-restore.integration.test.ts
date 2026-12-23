// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Approvals that overlap on one record, held to one rule: when an approval ends
 * without approving, each field it changed goes back to the value of the last
 * approval that was approved, or, where none was, to the earliest value. A
 * value somebody else changed meanwhile stays, and while another approval that
 * opened since is still open, nothing moves.
 *
 * `the rule` runs seeded random orders of up to three approvals, some with the
 * restore switched off on their nodes and some opened before requests recorded
 * what they read, and checks the record against a model of that rule. `OVERLAP_SEQUENCES` and `OVERLAP_SEED`
 * run more, or others; a failure names its sequence.
 *
 * The real kernel, engine, automation service, approval nodes and record lock,
 * over a file SQLite. An approval of `two_steps` fails between its steps, one
 * of `two_wait` stands there until it is resumed.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { ApprovalService, RECONCILER_AGE_BOUND_MS } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { bindApprovalLockHook } from './lifecycle-hooks.js';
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
    name: text('name'), amount: { name: 'amount', type: 'number' as const }, note: text('note'), stage: text('stage'),
    approval_status: {
      name: 'approval_status', type: 'select' as const, defaultValue: 'draft',
      options: ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'].map((value) => ({ label: value, value })),
    },
  },
};
/** Closes on its approval's outcome, so a step's decision is held back and the reconciler judges it. */
const INVOICE = { ...MEMO, name: 'crm_invoice', label: 'Invoice', closedStates: { approval_status: ['approved', 'rejected'] } };

const edge = (source: string, target: string, label?: string, type?: string) =>
  ({ id: `${source}_${target}`, source, target, ...(label ? { label } : {}), ...(type ? { type } : {}) });
const step = (id: string, approvalStatusField?: string, restorePriorValues = true) => ({
  id, type: 'approval', label: id,
  config: { approvers: [{ type: 'user', value: 'ann' }], behavior: 'first_response', maxRevisions: 50, restorePriorValues, ...(approvalStatusField ? { approvalStatusField } : {}) },
});
const flow = (name: string, nodes: unknown[], edges: unknown[]) => ({
  name, label: name, type: 'autolaunched',
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...nodes, { id: 'end', type: 'end', label: 'End' }], edges,
});
const FLOWS = [
  // The run fails at `boom`, between the two steps.
  flow('two_steps', [step('first', 'approval_status'), { id: 'boom', type: 'boom', label: 'Boom' }, step('second', 'approval_status')], [
    edge('start', 'first'), edge('first', 'boom', 'approve'), { ...edge('first', 'end', 'reject'), id: 'first_reject' }, edge('boom', 'second'),
    edge('second', 'end', 'approve'), { ...edge('second', 'end', 'reject'), id: 'second_reject' },
  ]),
  ...([['one_step', true], ['one_step_keep', false]] as const).map(([name, restores]) => flow(name, [step('only', 'approval_status', restores), { id: 'revise', type: 'approval_revise', label: 'Revise' }], [
    edge('start', 'only'), edge('only', 'end', 'approve'), { ...edge('only', 'end', 'reject'), id: 'only_reject' },
    edge('only', 'revise', 'revise'), edge('revise', 'only', 'resubmit', 'back'),
  ])),
  // `_keep`: the restore is switched off on every step.
  ...([['two_wait', true], ['two_wait_keep', false]] as const).map(([name, restores]) => flow(name, [
    step('first', 'approval_status', restores), { id: 'hold', type: 'hold', label: 'Hold' }, step('second', 'approval_status', restores),
    { id: 'revise_first', type: 'approval_revise', label: 'Revise' }, { id: 'revise_second', type: 'approval_revise', label: 'Revise' },
  ], [
    edge('start', 'first'), edge('first', 'hold', 'approve'), { ...edge('first', 'end', 'reject'), id: 'first_reject' }, edge('hold', 'second'),
    edge('second', 'end', 'approve'), { ...edge('second', 'end', 'reject'), id: 'second_reject' },
    edge('first', 'revise_first', 'revise'), edge('revise_first', 'first', 'resubmit', 'back'),
    edge('second', 'revise_second', 'revise'), edge('revise_second', 'second', 'resubmit', 'back'),
  ])),
];

let dir: string;
let kernel: ObjectKernel;
let ql: ObjectQL;
let automation: AutomationEngine;
let svc: ApprovalService;
let records = 0;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'approval-overlap-'));
  kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AutomationServicePlugin());
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');
  automation = kernel.getService<AutomationEngine>('automation');
  const driver = new SqlDriver({
    client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true,
  });
  await driver.connect();
  ql.registerDriver(driver, true);
  for (const def of [MEMO, INVOICE, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
    ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
  }
  for (const { def, owner } of DIRECTORY) ql.registry.registerObject(def as any, owner);
  await ql.syncSchemas();
  await ql.insert('sys_organization', { id: ORG, name: 'Default', slug: 'default' }, { context: SYS });
  for (const id of ['owner', 'ann']) {
    await ql.insert('sys_user', { id, email: `${id}@example.test` }, { context: SYS });
    await ql.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: ORG, role: 'member' }, { context: SYS });
  }

  const logger: any = { debug() {}, info() {}, warn() {}, error() {} };
  bindApprovalLockHook(ql as any, logger);
  svc = new ApprovalService({ engine: ql as any, logger });
  svc.noteSweepClockScheduled();
  svc.attachMessaging({ emit: async () => {} } as any);
  svc.attachAutomation(automation as any);
  registerApprovalNode(automation as any, svc, logger);
  (automation as any).registerNodeExecutor({
    type: 'boom', descriptor: { type: 'boom', supportsPause: false },
    async execute() { throw new Error('the node failed'); },
  });
  (automation as any).registerNodeExecutor({
    type: 'hold', descriptor: { type: 'hold', supportsPause: true, resumeAuthority: 'any' },
    async execute() { return { success: true, suspend: true, correlation: 'hold' }; },
  });
  for (const f of FLOWS) automation.registerFlow(f.name, f as any);
}, 60_000);

afterAll(async () => {
  await kernel?.shutdown();
  rmSync(dir, { recursive: true, force: true });
});

const recordOf = async (object: string, id: string) => (await ql.find(object, { where: { id }, context: SYS }) as any[])[0];
const requestsOn = async (id: string) =>
  await ql.find('sys_approval_request', { where: { record_id: id }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS }) as any[];

type Ends = 'approve' | 'reject' | 'recall' | 'sendBack';

/** Save `values` on the record and start `name` off that save; the id of the request it opens. */
async function submit(object: string, id: string, values: Record<string, unknown>, name = 'one_step'): Promise<string> {
  const previous = await recordOf(object, id);
  await ql.update(object, { id, ...values }, { context: SYS });
  await automation.execute(name, { object, record: await recordOf(object, id), previous, userId: 'owner', event: 'update' } as any);
  const request = (await requestsOn(id)).find((r) => r.status === 'pending');
  // A later request opens at a later instant.
  await new Promise((r) => setTimeout(r, 3));
  return request.id;
}
async function act(request: string, how: Ends): Promise<void> {
  if (how === 'recall') await svc.recall(request, { actorId: 'owner' }, as('owner'));
  else if (how === 'sendBack') await svc.sendBack(request, { actorId: 'ann' } as any, as('ann'));
  else await svc.decide(request, { decision: how, actorId: 'ann', comment: 'read' }, as('ann'));
}
/** A record that held 100 and `old`. */
async function record(object = 'crm_memo'): Promise<string> {
  const id = `${object}_${++records}`;
  await ql.insert(object, { id, name: id, amount: 100, note: 'old', stage: 's0', organization_id: ORG }, { context: { ...SYS, tenantId: ORG } as any });
  return id;
}

/** Run `fn` with no door judging, as where the process stops after the decision. */
async function withoutDoor(fn: () => Promise<void>): Promise<void> {
  const judge = (svc as any).judgeApprovalAfterDoor;
  (svc as any).judgeApprovalAfterDoor = async () => 'undetermined';
  try { await fn(); } finally { (svc as any).judgeApprovalAfterDoor = judge; }
}

const DOORS = [
  {
    door: 'the reconciler', object: 'crm_invoice',
    abandon: async (id: string) => {
      const past = new Date(Date.now() - 2 * RECONCILER_AGE_BOUND_MS).toISOString();
      for (const r of await requestsOn(id)) {
        if (r.unjudged_since != null) await ql.update('sys_approval_request', { id: r.id, unjudged_since: past }, { context: SYS });
      }
      expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });
    },
  },
  {
    door: 'a step refused on the ended run', object: 'crm_memo',
    abandon: async (id: string) => {
      const first = (await requestsOn(id)).at(-1);
      expect(await svc.abandonAtRefusedStep({
        runId: first.flow_run_id, nodeId: 'second', object: 'crm_memo', recordId: id, runStatus: 'failed',
      })).toBe('abandoned');
    },
  },
];

type Values = Record<string, unknown>;

/** One approval of a random sequence. */
interface Running {
  twoSteps: boolean;
  state: 'pending' | 'returned' | 'waiting' | 'ended';
  request: string;
  run: string;
  /** Its end puts its changes back: not where its nodes switch the restore off, or it opened before its readings were recorded. */
  restores: boolean;
  /** The moves at which its requests opened. */
  opened: number[];
  /** What the record held as its last request opened. */
  openedOn?: Values;
  /** What the record held as its open revise window began, or as another approval was approved in it. */
  window?: { values: Values; since: number };
  /** Another approval was approved in its open revise window. */
  spansAnApproval?: boolean;
}

/** One field changed, by an approval's own save, and in the open revise windows of others. */
interface Change { field: string; before: unknown; by?: Running; windows: Set<Running>; notSubmitted: Set<Running> }

type Move = [what: string, approval?: Running];

/** A random sequence of approvals on one record, beside a model of what the rule leaves there. */
class Sequence {
  readonly log: string[] = [];
  private readonly approvals: Running[] = [];
  private changes: Change[] = [];
  /** The approvals that ended and left their changes to one still open. */
  private left: Running[] = [];
  private value = 100;
  private at = 0;
  private seed: number;
  private id = '';
  /** Up to this move, requests hold no readings, as before they were recorded. */
  private readonly recordedFrom: number;

  constructor(seed: number) {
    this.seed = seed;
    for (let i = 0; i < 5; i++) this.pick(1);
    this.recordedFrom = this.pick(4) ? 0 : 1 + this.pick(5);
  }

  private pick(n: number): number {
    this.seed = (this.seed * 1664525 + 1013904223) % 4294967296;
    return Math.floor((this.seed / 4294967296) * n);
  }

  /** New values of the amount, the note, or both. */
  private values(): Values {
    const amount = (this.value += 100);
    return [{ amount }, { note: `n${amount}` }, { amount, note: `n${amount}` }][this.pick(3)];
  }

  private async held(): Promise<Values> {
    const { amount, note, stage } = await recordOf('crm_memo', this.id);
    return { amount, note, stage };
  }

  /** What can happen next, each as often as its weight: most of a sequence is approvals that overlap. */
  private moves(last: boolean): Move[] {
    const open = this.approvals.filter((a) => a.state !== 'ended');
    const returned = open.filter((a) => a.state === 'returned');
    const pending = open.find((a) => a.state === 'pending');
    const out: Move[] = [];
    const add = (weight: number, what: string, a?: Running) => { for (let i = 0; i < weight; i++) out.push([what, a]); };
    for (const a of returned) add(last || open.length > 1 ? 1 : 0, 'recall', a);
    if (pending) {
      const alone = open.length === 1 && !last;
      add(alone ? 0 : 1, 'recall', pending);
      add(alone ? 0 : 1, 'reject', pending);
      add(alone && !pending.twoSteps ? 0 : 1, 'approve', pending);
      add(last ? 0 : 4, 'sendBack', pending);
      return out;
    }
    for (const a of open) if (a.state === 'waiting') { add(2, 'continue', a); add(1, 'abandon', a); }
    if (last) return out;
    add(this.approvals.length < 3 ? 5 : 0, 'open');
    for (const a of returned) { add(1, 'resubmit', a); add(2, 'editAndResubmit', a); }
    if (returned.length > 0) add(1, 'edit');
    else if (open.length > 0) add(1, 'somebodyElse');
    return out;
  }

  async run(): Promise<void> {
    this.id = await record();
    const length = 6 + this.pick(8);
    for (this.at = 0; ; this.at++) {
      const moves = this.moves(this.at >= length);
      if (moves.length === 0) return;
      await this.make(moves[this.pick(moves.length)]);
    }
  }

  /** What a save changed: the approval's that made it, and that of every approval in a revise window (ADR-0019 R8). */
  private changed(before: Values, after: Values, by?: Running): void {
    const windows = this.approvals.filter((a) => a.state === 'returned');
    for (const field of Object.keys(before)) {
      if (before[field] === after[field]) continue;
      this.changes.push({
        field, before: before[field], by, windows: new Set(windows), notSubmitted: new Set(windows.filter((a) => a.spansAnApproval)),
      });
    }
  }

  /** The window of `a` closes on `now`: a field that is back at its first value there did not change in it. */
  private closeWindow(a: Running, now: Values): void {
    for (const c of a.window ? this.changes.slice(a.window.since) : []) if (now[c.field] === a.window!.values[c.field]) c.windows.delete(a);
    a.window = undefined;
    a.spansAnApproval = false;
  }

  /** The rule: the record as `a` ends without approving, once no approval is open. */
  private afterTheLast(a: Running, now: Values): Values {
    const ending = new Set([...this.left, a].filter((one) => one.restores));
    const out = { ...now };
    for (const field of Object.keys(now)) {
      const first = this.changes.find((c) => c.field === field
        && ((c.by && ending.has(c.by)) || [...c.windows].some((one) => ending.has(one) && !c.notSubmitted.has(one))));
      if (first) out[field] = first.before;
    }
    return out;
  }

  private async make([what, a]: Move): Promise<void> {
    const before = await this.held();
    const pendingRequest = async () => (await requestsOn(this.id)).find((r) => r.status === 'pending');
    const save = async (values: Values) => {
      await ql.update('crm_memo', { id: this.id, ...values }, { context: SYS });
      this.changed(before, { ...before, ...values });
    };
    const opened = async (one: Running) => {
      Object.assign(one, { request: (await pendingRequest()).id, state: 'pending' });
      one.opened.push(this.at);
      one.openedOn = await this.held();
    };
    let ended = false;
    /** Abandoned with no request open: a field that moved since its last one opened stays (ADR-0019 R4). */
    let moved: string[] = [];
    if (what === 'open') {
      const [twoSteps, keep] = [this.pick(2) === 1, this.pick(4) === 0];
      const values = this.values();
      const request = await submit('crm_memo', this.id, values, `${twoSteps ? 'two_wait' : 'one_step'}${keep ? '_keep' : ''}`);
      const one: Running = {
        twoSteps, state: 'pending', request, run: (await pendingRequest()).flow_run_id,
        restores: !keep && this.at >= this.recordedFrom, opened: [this.at],
      };
      this.changed(before, { ...before, ...values }, one);
      one.openedOn = await this.held();
      this.approvals.push(one);
      a = one;
    } else if (what === 'edit') {
      await save(this.values());
    } else if (what === 'somebodyElse') {
      await save({ stage: `s${(this.value += 100)}` });
    } else if (what === 'resubmit' || what === 'editAndResubmit') {
      if (what === 'editAndResubmit') await save(this.values());
      await svc.resubmit(a!.request, { actorId: 'owner' } as any, as('owner'));
      for (const c of this.changes) c.notSubmitted.delete(a!);
      this.closeWindow(a!, await this.held());
      await opened(a!);
    } else if (what === 'continue') {
      await automation.resume(a!.run, {} as any);
      await opened(a!);
    } else if (what === 'abandon') {
      expect(await svc.abandonAtRefusedStep({
        runId: a!.run, nodeId: 'second', object: 'crm_memo', recordId: this.id, runStatus: 'failed',
      })).toBe('abandoned');
      a!.state = 'ended';
      ended = true;
      moved = Object.keys(before).filter((field) => before[field] !== a!.openedOn![field]);
    } else {
      const first = (await requestsOn(this.id)).find((r) => r.id === a!.request).flow_node_id === 'first';
      await act(a!.request, what as Ends);
      if (a!.state === 'returned') this.closeWindow(a!, before);
      if (what === 'sendBack') a!.window = { values: before, since: this.changes.length };
      a!.state = what === 'sendBack' ? 'returned' : what === 'approve' && first ? 'waiting' : 'ended';
      if (a!.state === 'ended' && what === 'approve') {
        this.changes = [];
        for (const one of this.approvals) if (one.state === 'returned') Object.assign(one, { spansAnApproval: true, window: { values: before, since: 0 } });
      } else {
        ended = a!.state === 'ended';
      }
    }
    if (this.at < this.recordedFrom) {
      for (const r of await requestsOn(this.id)) await ql.update('sys_approval_request', { id: r.id, prior_values_json: null }, { context: SYS });
    }
    await new Promise((r) => setTimeout(r, 3));
    const after = await this.held();
    this.log.push(`${what}${a ? ` ${this.approvals.indexOf(a) + 1}${a.restores ? '' : ' (keeps)'}` : ''} -> ${Object.values(after).join('/')}`);
    if (!ended) return;

    const open = this.approvals.filter((one) => one.state !== 'ended');
    if (open.length === 0) expect(after, this.log.join(' | ')).toEqual({
      ...this.afterTheLast(a!, before), ...Object.fromEntries(moved.map((field) => [field, before[field]])),
    });
    else if (open.some((one) => one.state === 'pending')) expect(after, this.log.join(' | ')).toEqual(before);
    // It put back what it could, or left its changes to one that opened since and is still open.
    const waits = (one: Running) => open.some((o) => o.opened.some((at) => at > one.opened[0]));
    this.left = waits(a!) ? [...this.left, a!] : this.left.filter(waits);
  }
}

describe('the rule', () => {
  const sequences = Number(process.env.OVERLAP_SEQUENCES ?? 60);
  const from = Number(process.env.OVERLAP_SEED ?? 1);

  it(`holds in ${sequences} random orders of up to three approvals`, async () => {
    const failed: string[] = [];
    for (let seed = from; seed < from + sequences; seed++) {
      const sequence = new Sequence(seed * 104729);
      try { await sequence.run(); } catch (err: any) { failed.push(`seed ${seed}: ${sequence.log.join(' | ')}\n${err?.message}`); }
    }
    expect(failed.length, failed.slice(0, 5).join('\n\n')).toBe(0);
  }, 60_000 + sequences * 2_000);
});

describe('two approvals on one record', () => {
  /** Two approvals on one record: the first sent back at 500, the second open at 900. */
  async function two(): Promise<{ id: string; first: string; second: string }> {
    const id = await record();
    const first = await submit('crm_memo', id, { amount: 500 });
    await act(first, 'sendBack');
    return { id, first, second: await submit('crm_memo', id, { amount: 900 }) };
  }

  it.each([
    ['pending, then recalled', [], 'recall'],
    ['pending, then rejected', [], 'reject'],
    ['sent back, then recalled', ['sendBack'], 'recall'],
  ] as const)('the values from before both come back where the other one is %s', async (_when, before, how) => {
    const { id, first, second } = await two();
    for (const step of before) await act(second, step);

    await act(first, 'recall');
    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 900 });
    await act(second, how);

    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 100 });
  });

  it('the value stays where the other one is then approved', async () => {
    const { id, first, second } = await two();

    await act(first, 'recall');
    await act(second, 'approve');

    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 900, approval_status: 'approved' });
  });

  it('a field only the first one changed comes back too', async () => {
    const id = await record();
    const first = await submit('crm_memo', id, { amount: 500, note: 'new' });
    await act(first, 'sendBack');
    const second = await submit('crm_memo', id, { amount: 900 });

    await act(first, 'recall');
    await act(second, 'reject');

    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 100, note: 'old' });
  });

  it('a value the first one has as it opened again after the other one is not older than the other one\'s own', async () => {
    const { id, first, second } = await two();
    await act(second, 'sendBack');
    await svc.resubmit(first, { actorId: 'owner' } as any, as('owner'));
    const round = (await requestsOn(id)).find((r) => r.status === 'pending').id;

    await act(second, 'recall');
    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 900 });
    await act(round, 'reject');

    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 100 });
  });

  it('the values pass on through every approval that is open in turn', async () => {
    const { id, first, second } = await two();
    await act(second, 'sendBack');
    const third = await submit('crm_memo', id, { amount: 950 });

    await act(first, 'recall');
    await act(second, 'recall');
    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 950 });
    await act(third, 'reject');

    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 100 });
  });

  it('an approval opened after one that was approved puts back the approved value', async () => {
    const { id, first, second } = await two();
    await act(second, 'approve');
    const third = await submit('crm_memo', id, { amount: 950 });

    await act(first, 'recall');
    await act(third, 'reject');

    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 900 });
  });

  it('a change submitted again after the other one was approved goes back to the approved value', async () => {
    const { id, first, second } = await two();
    await act(second, 'approve');
    await ql.update('crm_memo', { id, amount: 950 }, { context: SYS });
    await svc.resubmit(first, { actorId: 'owner' } as any, as('owner'));

    await act((await requestsOn(id)).find((r) => r.status === 'pending').id, 'reject');

    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 900 });
  });

  it('a change made after the other one was approved, and not submitted again, stays', async () => {
    const { id, first, second } = await two();
    await act(second, 'approve');
    await ql.update('crm_memo', { id, stage: 'won' }, { context: SYS });

    await act(first, 'recall');

    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 900, stage: 'won' });
  });

  it('the values come back where both end at the same time', async () => {
    const { id, first, second } = await two();

    await Promise.all([act(first, 'recall'), act(second, 'recall')]);

    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 100 });
  });

  it('each request keeps the prior values it was opened with', async () => {
    const { first, second } = await two();
    const priorOf = async (request: string) =>
      JSON.parse((await ql.find('sys_approval_request', { where: { id: request }, context: SYS }) as any[])[0].prior_values_json).prior_values;
    const own = await priorOf(second);

    await act(first, 'recall');

    expect(own).toMatchObject({ amount: 500 });
    expect(await priorOf(second)).toEqual(own);
  });
});

describe('an approval that ends last and puts none of its own changes back', () => {
  /** The first at 500, open again after the second, which changed both fields and left them to it. */
  async function last(flowName: string, before?: (id: string) => Promise<void>): Promise<{ id: string; round: string }> {
    const id = await record();
    const first = await submit('crm_memo', id, { amount: 500 }, flowName);
    await before?.(id);
    await act(first, 'sendBack');
    await before?.(id);
    const second = await submit('crm_memo', id, { amount: 900, note: 'new' });
    await act(second, 'sendBack');
    await svc.resubmit(first, { actorId: 'owner' } as any, as('owner'));
    const round = (await requestsOn(id)).find((r) => r.status === 'pending').id;
    await act(second, 'recall');
    return { id, round };
  }

  it.each(['reject', 'recall'] as const)('its node switches the restore off, and it ends by a %s: the other one\'s fields go back', async (how) => {
    const { id, round } = await last('one_step_keep');

    await act(round, how);

    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 500, note: 'old' });
  });

  it('it opened before requests recorded what they read: the other one\'s fields go back', async () => {
    const { id, round } = await last('one_step', async (memo) => {
      for (const r of await requestsOn(memo)) await ql.update('sys_approval_request', { id: r.id, prior_values_json: null }, { context: SYS });
    });

    await act(round, 'reject');

    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 500, note: 'old' });
  });
});

describe.each(DOORS)('an approval beside one that was abandoned by $door', ({ object, abandon }) => {
  it('puts the values back and writes its status: the other one approved nothing', async () => {
    const id = await record(object);
    const first = await submit(object, id, { amount: 500 });
    await act(first, 'sendBack');
    await withoutDoor(async () => { await act(await submit(object, id, { amount: 900 }, 'two_steps'), 'approve').catch(() => undefined); });
    await abandon(id);
    expect(await recordOf(object, id)).toMatchObject({ amount: 500 });

    await act(first, 'recall');

    expect(await recordOf(object, id)).toMatchObject({ amount: 100, approval_status: 'recalled' });
  });
});
