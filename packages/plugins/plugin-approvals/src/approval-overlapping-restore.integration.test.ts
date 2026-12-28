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
 * what they read, some whose own flow writes on the record between two steps,
 * some judged by another process before their end was put back, and some whose
 * put-back is tried again or made by two reconcilers, and checks
 * the record against a model of that rule. `OVERLAP_SEQUENCES` and
 * `OVERLAP_SEED` run more, or others; a failure names its sequence.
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

/** Closes on nothing, and cannot hold `recalled`: an approval that ends with no decision puts back what the field held before it. */
const PLAIN = {
  ...MEMO, name: 'crm_plain', label: 'Plain',
  fields: { ...MEMO.fields, approval_status: { ...MEMO.fields.approval_status, options: MEMO.fields.approval_status.options.filter((o) => o.value !== 'recalled') } },
};

/** A weight and a tare in the unit of the record. */
const inUnit = (name: string) => ({ name, type: 'number' as const, unitConfig: { unitMode: 'record' as const, unitField: 'unit' } });
const LOAD = { ...MEMO, name: 'crm_load', label: 'Load', fields: { ...MEMO.fields, weight: inUnit('weight'), tare: inUnit('tare'), unit: { name: 'unit', type: 'text' as const } } };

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
/** What an approval's own flow writes on the stage. */
const OWN_STAGE = 'own';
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
  // `_keep`: the restore is switched off on every step. `two_flaky`: for an object that closes, whose approvals nothing pauses.
  ...([['two_wait', true, 'hold'], ['two_wait_keep', false, 'hold'], ['two_flaky', true, 'flaky'], ['two_flaky_keep', false, 'flaky']] as const).map(([name, restores, between]) => flow(name, [
    step('first', 'approval_status', restores), { id: 'hold', type: between, label: 'Between' }, step('second', 'approval_status', restores),
    { id: 'revise_first', type: 'approval_revise', label: 'Revise' }, { id: 'revise_second', type: 'approval_revise', label: 'Revise' },
  ], [
    edge('start', 'first'), edge('first', 'hold', 'approve'), { ...edge('first', 'end', 'reject'), id: 'first_reject' }, edge('hold', 'second'),
    edge('second', 'end', 'approve'), { ...edge('second', 'end', 'reject'), id: 'second_reject' },
    edge('first', 'revise_first', 'revise'), edge('revise_first', 'first', 'resubmit', 'back'),
    edge('second', 'revise_second', 'revise'), edge('revise_second', 'second', 'resubmit', 'back'),
  ])),
  // Writes on the record itself between its steps, as the person who started it or as the system.
  ...(['user', 'system'] as const).map((runAs) => ({
    ...flow(`two_write_${runAs}`, [
      step('first', 'approval_status'), { id: 'hold', type: 'flaky', label: 'Between' },
      { id: 'write', type: 'update_record', label: 'Write', config: { objectName: 'crm_invoice', filter: { id: { dialect: 'cel', source: 'record.id' } }, fields: { stage: OWN_STAGE } } },
      step('second', 'approval_status'),
      { id: 'revise_first', type: 'approval_revise', label: 'Revise' }, { id: 'revise_second', type: 'approval_revise', label: 'Revise' },
    ], [
      edge('start', 'first'), edge('first', 'hold', 'approve'), { ...edge('first', 'end', 'reject'), id: 'first_reject' }, edge('hold', 'write'), edge('write', 'second'),
      edge('second', 'end', 'approve'), { ...edge('second', 'end', 'reject'), id: 'second_reject' },
      edge('first', 'revise_first', 'revise'), edge('revise_first', 'first', 'resubmit', 'back'),
      edge('second', 'revise_second', 'revise'), edge('revise_second', 'second', 'resubmit', 'back'),
    ]), runAs,
  })),
];

let dir: string;
let kernel: ObjectKernel;
let ql: ObjectQL;
let automation: AutomationEngine;
let svc: ApprovalService;
let records = 0;
/** The app refuses that a request opens. */
let refuseOpening = false;
/** The node between the two steps fails. */
let failBetween = false;
/** The requests whose abandoned approval is put back in part: the app refuses the status, or the process stops with the marks still there. */
const putBackInPart = new Map<string, 'refused' | 'marked'>();
/** The app refuses the status an abandoned approval leaves. */
let refuseLeft = false;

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
  for (const def of [MEMO, INVOICE, PLAIN, LOAD, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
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
  const { abandonApproval, clearMarks } = svc as any;
  (svc as any).abandonApproval = async function inPart(this: any, latest: any, ...rest: unknown[]) {
    const how = putBackInPart.get(String(latest.id));
    putBackInPart.delete(String(latest.id));
    refuseLeft = how === 'refused';
    if (how === 'marked') this.clearMarks = async () => undefined;
    try { return await abandonApproval.call(this, latest, ...rest); } finally { refuseLeft = false; this.clearMarks = clearMarks; }
  };
  (automation as any).registerNodeExecutor({
    type: 'boom', descriptor: { type: 'boom', supportsPause: false },
    async execute() { throw new Error('the node failed'); },
  });
  (automation as any).registerNodeExecutor({
    type: 'flaky', descriptor: { type: 'flaky', supportsPause: false },
    async execute() { if (failBetween) throw new Error('the node failed'); return { success: true }; },
  });
  (automation as any).registerNodeExecutor({
    type: 'hold', descriptor: { type: 'hold', supportsPause: true, resumeAuthority: 'any' },
    async execute() { return { success: true, suspend: true, correlation: 'hold' }; },
  });
  ql.registerHook('beforeUpdate', async (ctx: any) => {
    if (refuseOpening && ctx.input?.data?.approval_status === 'pending') throw new Error('the app refuses it');
    if (refuseLeft && ctx.input?.data?.approval_status === 'recalled') throw new Error('the app refuses it');
  }, { packageId: 'approvals-test' } as any);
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
async function submit(object: string, id: string, values: Record<string, unknown>, name = 'one_step', since?: Record<string, unknown>): Promise<string> {
  const previous = await recordOf(object, id);
  await ql.update(object, { id, ...values }, { context: SYS });
  const saved = await recordOf(object, id);
  // What lands after the save and before the request opens.
  if (since) await ql.update(object, { id, ...since }, { context: SYS });
  await automation.execute(name, { object, record: saved, previous, userId: 'owner', event: 'update' } as any);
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

/** Close a request with `close`, stop before the record is put back, and let two reconcilers finish it past the age bound, one inside the other. */
async function finishedByTwo(request: string, close: () => Promise<void>): Promise<void> {
  const { syncApproverIndex: sync, finishPutBack: finish } = svc as any;
  (svc as any).syncApproverIndex = async () => { throw new Error('the process stopped'); };
  try { await close().catch(() => undefined); } finally { (svc as any).syncApproverIndex = sync; }
  const past = new Date(Date.now() - 2 * RECONCILER_AGE_BOUND_MS).toISOString();
  await ql.update('sys_approval_request', { id: request, unjudged_since: past }, { context: SYS });
  (svc as any).finishPutBack = async function slower(this: unknown, ...args: unknown[]) {
    (svc as any).finishPutBack = finish;
    await svc.reconcileMarkedApprovals();
    return finish.apply(this, args);
  };
  try { await svc.reconcileMarkedApprovals(); } finally { (svc as any).finishPutBack = finish; }
}

/** Run `fn`, and judge every approval as another process would, before the record is put back in it. */
async function withJudgementBetween(fn: () => Promise<void>): Promise<void> {
  const putBack = (svc as any).restoreAt;
  (svc as any).restoreAt = async function between(this: unknown, ...args: unknown[]) {
    (svc as any).restoreAt = putBack;
    await svc.reconcileMarkedApprovals();
    return putBack.apply(this, args);
  };
  try { await fn(); } finally { (svc as any).restoreAt = putBack; }
}

type Values = Record<string, unknown>;

/** What the model keeps of an approval, or of one that could not open, to tell which values were approved. */
interface Readings {
  /** The moves at which its requests opened. */
  opened: number[];
  /** What the record held before the save that started it. */
  found?: Values;
  /** The values its saves, and the edits in its revise windows, replaced. */
  prior: Values;
  /** What the record held as its first request opened, and as that one was sent back. */
  firstOpenedOn?: Values;
  firstSentBackOn?: Values;
  /** The move at which it ended, or was decided last. */
  endedAt?: number;
  approved?: boolean;
  /** It ended with no decision: it leaves nothing to the others. */
  noDecision?: boolean;
}

/** One approval of a random sequence. */
interface Running extends Readings {
  twoSteps: boolean;
  state: 'pending' | 'returned' | 'waiting' | 'ended';
  /** 2 once its first step was approved. */
  step?: 2;
  request: string;
  run: string;
  /** Its end puts its changes back: not where its nodes switch the restore off, or it opened before its readings were recorded. */
  restores: boolean;
  /** Its own flow writes the stage between its steps. */
  writes: boolean;
  /** What the record held as its last request opened. */
  openedOn?: Values;
  /** What the record held as its open revise window began, or as another approval was approved in it. */
  window?: { values: Values; since: number };
  /** Another approval was approved in its open revise window. */
  spansAnApproval?: boolean;
  /** Its outcome that is not on the record yet. */
  due?: 'approved' | 'rejected' | 'recalled';
  /** What the record held as it was last sent back. */
  sentBackOn?: Values;
  /** Its put-back is made in part, and then: what the status read as it was, for the next one to tell. */
  inPart?: 'refused' | 'marked';
  again?: { reads: string };
}

/** One field changed, by an approval's own save, and in the open revise windows of others. */
interface Change { at: number; field: string; before: unknown; by?: Running; windows: Set<Running>; notSubmitted: Set<Running> }

type Move = [what: string, approval?: Running];

/** A random sequence of approvals on one record, beside a model of what the rule leaves there. */
class Sequence {
  readonly log: string[] = [];
  private readonly approvals: Running[] = [];
  private changes: Change[] = [];
  /** The approvals that ended and left their changes to one still open. */
  private left: Running[] = [];
  /** The approvals that could not open. */
  private readonly refused: Readings[] = [];
  private value = 100;
  private at = 0;
  private seed: number;
  private id = '';
  /** Up to this move, requests hold no readings, as before they were recorded. */
  private readonly recordedFrom: number;
  /** What was written on the status field, in order, and whose value it is: one that puts back what it found writes another's, or nobody's. */
  private readonly written: { by?: Running; value: string }[] = [];
  private get status(): string { return this.written.at(-1)?.value ?? 'draft'; }

  /** `object` closes on its outcome, or on nothing: where it does, a decision lands once its approval is over. */
  constructor(seed: number, private readonly object: 'crm_memo' | 'crm_invoice' | 'crm_plain') {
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
    const { amount, note, stage } = await recordOf(this.object, this.id);
    return { amount, note, stage };
  }

  /** What can happen next, each as often as its weight: most of a sequence is approvals that overlap. */
  private moves(last: boolean): Move[] {
    const open = this.approvals.filter((a) => a.state !== 'ended');
    // Another process judges the others before the record is put back. Not where one of them is to end there: an abandoned
    // approval waits for none, and a newer outcome does not wait for this one, so that one would end first.
    const watched = (a: Running) => this.closes && !this.approvals.some((d) => d.due && (d.due === 'recalled' || d.opened.at(-1)! > a.opened.at(-1)!));
    const returned = open.filter((a) => a.state === 'returned');
    const pending = open.find((a) => a.state === 'pending');
    const out: Move[] = [];
    const add = (weight: number, what: string, a?: Running) => { for (let i = 0; i < weight; i++) out.push([what, a]); };
    for (const a of returned) { add(last || open.length > 1 ? 1 : 0, 'recall', a); add((last || open.length > 1) && watched(a) ? 1 : 0, 'recallWatched', a); }
    if (pending) {
      const alone = open.length === 1 && !last;
      add(alone ? 0 : 1, 'recall', pending);
      add(!alone && watched(pending) ? 1 : 0, this.pick(2) ? 'recallWatched' : 'sweepWatched', pending);
      add(!alone && watched(pending) ? 1 : 0, this.pick(2) ? 'recallByTwo' : 'sweepByTwo', pending);
      add(alone ? 0 : 1, 'reject', pending);
      add(alone && !pending.twoSteps ? 0 : 1, 'approve', pending);
      add(alone ? 0 : 1, 'sweep', pending);
      if (this.closes && !last && this.recordedFrom === 0) { add(2, 'approveLate', pending); add(1, 'rejectLate', pending); }
      if (this.closes && pending.twoSteps && pending.step !== 2) { add(1, 'stop', pending); add(last ? 0 : 2, 'stopLate', pending); }
      add(last ? 0 : 4, 'sendBack', pending);
      return out;
    }
    for (const a of open) if (a.state === 'waiting' && !a.due) { add(2, 'continue', a); add(1, 'abandon', a); }
    if (this.closes && this.approvals.some((a) => a.due || a.again)) add(this.approvals.some((a) => a.again) ? 3 : 1, 'judge');
    if (last) return out;
    add(this.approvals.length < 3 ? 5 : 0, 'open');
    // An approval that stopped reads as approved until it is judged, so a save in another's window counts from there.
    if (this.closes && !this.approvals.some((a) => a.due === 'recalled')) add(1, 'refusedOpening');
    // An edit in the revise window of an approval older than an outcome that is due is nobody's: the record is held.
    const free = (a: Running) => !this.approvals.some((d) => d.due && d.opened.at(-1)! > a.opened.at(-1)!);
    for (const a of returned) { add(1, 'resubmit', a); add(free(a) ? 2 : 0, 'editAndResubmit', a); add(1, 'sweep', a); }
    if (returned.length > 0) add(returned.every(free) ? 1 : 0, 'edit');
    else if (open.length > 0) add(1, 'somebodyElse');
    return out;
  }

  async run(): Promise<void> {
    this.id = await record(this.object);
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
        at: this.at, field, before: before[field], by, windows: new Set(windows), notSubmitted: new Set(windows.filter((a) => a.spansAnApproval)),
      });
    }
  }

  /** The window of `a` closes on `now`: a field that is back at its first value there did not change in it. */
  private closeWindow(a: Running, now: Values): void {
    for (const field of Object.keys(now)) if (now[field] !== a.sentBackOn![field] && !(field in a.prior)) a.prior[field] = a.sentBackOn![field];
    for (const c of a.window ? this.changes.slice(a.window.since) : []) if (now[c.field] === a.window!.values[c.field]) c.windows.delete(a);
    a.window = undefined;
    a.spansAnApproval = false;
  }

  /**
   * The rule: the record as `a` ends without approving, once no approval is open. One that stopped between two steps and is not
   * judged yet reads as approved: what was changed before it opened goes back as it is judged.
   */
  private afterTheLast(a: Running, now: Values): Values {
    const ending = new Set([...this.left, a].filter((one) => one.restores));
    const out = { ...now };
    const stopped = Math.max(-1, ...this.approvals.filter((one) => one !== a && one.due === 'recalled').map((one) => one.opened.at(-1)!));
    for (const field of Object.keys(now)) {
      const first = this.changes.find((c) => c.field === field && c.at > stopped
        && ((c.by && ending.has(c.by)) || [...c.windows].some((one) => ending.has(one) && !c.notSubmitted.has(one))));
      if (first) out[field] = first.before;
    }
    return out;
  }

  /** `a` ended: it put back what it could, or left its changes to one that opened since and is still open. */
  private leave(a: Running): void {
    const open = this.approvals.filter((one) => one.state !== 'ended');
    const waits = (one: Running) => open.some((o) => o.opened.some((at) => at > one.opened[0]));
    this.left = waits(a) ? [...this.left, a] : this.left.filter(waits);
  }

  private write(by: Running, value: string): void { this.written.push({ by, value }); }

  /**
   * The status once `a` ended with no decision: `recalled`, or, where the field cannot hold it, what it held as `a` was
   * first submitted. Where that was written by an approval that ended with no decision since, what it held before that one.
   */
  private writeAbandoned(a: Running): void {
    if (this.object !== 'crm_plain') { this.write(a, 'recalled'); return; }
    for (let one: Running | undefined = a; ;) {
      const found: { by?: Running; value: string } | undefined = this.written[this.written.findIndex(({ by }) => by === one) - 1];
      if (found?.by?.noDecision) { one = found.by; continue; }
      this.written.push({ by: found?.by, value: found?.value ?? 'draft' });
      return;
    }
  }

  private get closes(): boolean { return this.object === 'crm_invoice'; }

  /** A newer approval than `a`'s last request writes the status field: one that ended with no decision does not. */
  private statusLeft(a: Running): boolean {
    return this.approvals.some((n) => n !== a && !n.noDecision && n.opened.at(-1)! > a.opened.at(-1)!);
  }

  /** A newer approval was decided on the record and closed it: `a` opens no further request. */
  private taken(a: Running): boolean {
    return this.closes && ['approved', 'rejected'].includes(this.status)
      && this.approvals.some((n) => n !== a && n.state === 'ended' && !n.due && !n.noDecision && n.opened[0] > a.opened[0]);
  }

  /** The outcomes that are due, on a record that reads `now`; what it reads then. A door judges the newest first, and not the one it closed again. */
  private land(now: Values, but?: Running): Values {
    return this.approvals.filter((a) => a !== but).sort((x, y) => y.opened.at(-1)! - x.opened.at(-1)!).reduce((out, a) => this.landOne(a, out) ?? out, now);
  }

  /** The reconciler's pass: the oldest mark first, and after each that is over the others, as at a door. */
  private reconcile(now: Values): Values {
    return [...this.approvals].sort((x, y) => x.opened.at(-1)! - y.opened.at(-1)!).reduce((out, a) => {
      const landed = this.landOne(a, out);
      return landed ? this.land(landed, a) : out;
    }, now);
  }

  /** The record once the outcome of `a` landed, `undefined` where none is due, or it waits for a newer approval. */
  private landOne(a: Running, now: Values): Values | undefined {
    let out = now;
    const open = this.approvals.some((n) => n !== a && n.state !== 'ended' && !n.due);
    if (a.again) {
      // Tried again: the status only, where nobody wrote it since, or only an approval that ended with no decision.
      const free = this.status === a.again.reads || this.written.at(-1)?.by?.noDecision;
      if (free && !this.statusLeft(a) && !open) this.write(a, 'recalled');
      a.again = undefined;
      return out;
    }
    const waits = this.approvals.some((n) => n !== a && (n.due || n.state !== 'ended') && n.opened.at(-1)! > a.opened.at(-1)!);
    if (!a.due || (waits && a.due !== 'recalled')) return undefined;
    const lands = a.due === 'recalled' || this.onlyApproved(a, out);
    // An abandoned approval leaves the field to any other that is open.
    const kept = this.statusLeft(a) || (a.due === 'recalled' && open);
    if (!kept && a.inPart !== 'refused') this.write(a, lands ? a.due : 'recalled');
    if (a.inPart === 'marked' || (a.inPart && !kept)) a.again = { reads: this.status };
    a.inPart = undefined;
    if (a.due === 'recalled') {
      Object.assign(a, { state: 'ended', noDecision: true, endedAt: this.at });
      const moved = Object.keys(out).filter((field) => out[field] !== a.openedOn![field]);
      out = { ...this.afterTheLast(a, out), ...Object.fromEntries(moved.map((field) => [field, out[field]])) };
      this.leave(a);
    }
    a.due = undefined;
    return out;
  }

  /**
   * Whether every field reads what `a` was decided on, what the last approval approved since, or what the first
   * approval since then that ended without approving found: a value written while one of those stood counts for nobody.
   */
  private onlyApproved(a: Running, now: Values): boolean {
    const newer = [...this.approvals, ...this.refused].filter((n) => n !== a && n.opened.at(-1)! > a.opened.at(-1)!)
      .sort((x, y) => y.endedAt! - x.endedAt!);
    const last = newer.findIndex((n) => n.approved);
    const approved = last < 0 ? undefined : newer[last] as Running;
    const [first] = (approved ? newer.slice(0, last) : newer).sort((x, y) => x.opened[0] - y.opened[0]);
    if (!first) return true;
    const recorded = (one: Readings, at: number) => one.opened.at(at)! >= this.recordedFrom;
    if (!recorded(a, -1)) return false;
    const settled: Values[] = [a.openedOn!];
    if (a.due === 'rejected') settled.push(a.prior);
    if (approved && recorded(approved, -1)) settled.push(approved.openedOn!);
    if (recorded(first, 0) && first.opened[0] > (approved ? approved.endedAt! : a.opened.at(-1)!)) {
      const found: Values = { ...first.firstOpenedOn };
      for (const [field, value] of Object.entries(first.prior)) {
        if (!first.firstSentBackOn || first.firstSentBackOn[field] !== value) found[field] = value;
        else if (found[field] !== value) delete found[field];
      }
      settled.push(found);
    }
    return Object.keys(now).every((field) => settled.some((values) => field in values && values[field] === now[field]));
  }

  private async make([what, a]: Move): Promise<void> {
    const before = await this.held();
    let now = before;
    let putBackInPartOf: string | undefined;
    /** The door judges what waited for this approval too. */
    let judges = false;
    const pendingRequest = async () => (await requestsOn(this.id)).find((r) => r.status === 'pending');
    const save = async (values: Values) => {
      await ql.update(this.object, { id: this.id, ...values }, { context: SYS });
      this.changed(before, { ...before, ...values });
    };
    const opened = async (one: Running) => {
      Object.assign(one, { request: (await pendingRequest()).id, state: 'pending' });
      one.opened.push(this.at);
      one.openedOn = await this.held();
      this.write(one, 'pending');
    };
    let ended = false;
    /** Abandoned with no request open: a field that moved since its last one opened stays (ADR-0019 R4). */
    let moved: string[] = [];
    if (what === 'open') {
      const [twoSteps, keep] = [this.pick(2) === 1, this.pick(4) === 0];
      const values = this.values();
      const writes = this.closes && twoSteps && !keep && this.pick(2) === 1;
      const name = writes ? `two_write_${this.pick(2) ? 'user' : 'system'}` : `${twoSteps ? (this.closes ? 'two_flaky' : 'two_wait') : 'one_step'}${keep ? '_keep' : ''}`;
      const request = await submit(this.object, this.id, values, name);
      const one: Running = {
        twoSteps, writes, state: 'pending', request, run: (await pendingRequest()).flow_run_id,
        restores: !keep && this.at >= this.recordedFrom, opened: [this.at],
        prior: Object.fromEntries(Object.keys(values).map((field) => [field, before[field]])),
      };
      this.changed(before, { ...before, ...values }, one);
      one.firstOpenedOn = one.openedOn = await this.held();
      this.approvals.push(one);
      this.write(one, 'pending');
      a = one;
    } else if (what === 'refusedOpening') {
      const values = this.values();
      refuseOpening = true;
      try { await submit(this.object, this.id, values).catch(() => undefined); } finally { refuseOpening = false; }
      this.changed(before, { ...before, ...values });
      this.refused.push({
        opened: [this.at], endedAt: this.at, noDecision: true, firstOpenedOn: { ...before, ...values },
        prior: Object.fromEntries(Object.keys(values).map((field) => [field, before[field]])),
      });
    } else if (what === 'judge') {
      await svc.reconcileMarkedApprovals();
      judges = true;
    } else if (what === 'edit') {
      await save(this.values());
    } else if (what === 'somebodyElse') {
      await save({ stage: `s${(this.value += 100)}` });
    } else if (what === 'resubmit' || what === 'editAndResubmit') {
      if (what === 'editAndResubmit') await save(this.values());
      const taken = this.taken(a!);
      const refusal = await svc.resubmit(a!.request, { actorId: 'owner' } as any, as('owner')).then(() => undefined, (err) => err);
      if (refusal && !taken) throw refusal;
      expect(refusal === undefined, `${this.log.join(' | ')} | ${what}: refused`).toBe(!taken);
      if (!taken) {
        for (const c of this.changes) c.notSubmitted.delete(a!);
        this.closeWindow(a!, await this.held());
        await opened(a!);
      }
    } else if (what === 'continue') {
      await automation.resume(a!.run, {} as any);
      await opened(a!);
    } else if (what === 'abandon') {
      expect(await svc.abandonAtRefusedStep({
        runId: a!.run, nodeId: 'second', object: this.object, recordId: this.id, runStatus: 'failed',
      })).toBe('abandoned');
      if (!this.statusLeft(a!)) this.writeAbandoned(a!);
      a!.state = 'ended';
      ended = true;
      moved = Object.keys(before).filter((field) => before[field] !== a!.openedOn![field]);
      Object.assign(a!, { noDecision: true, endedAt: this.at });
    } else if (what === 'stop' || what === 'stopLate') {
      // Approved at its first step, and the run fails before the second.
      const inPart = ([undefined, 'refused', 'marked'] as const)[this.pick(3)];
      if (inPart) putBackInPart.set(a!.request, inPart);
      a!.inPart = putBackInPartOf = inPart;
      const stop = () => act(a!.request, 'approve').catch(() => undefined);
      failBetween = true;
      try { await (what === 'stop' ? stop() : withoutDoor(async () => { await stop(); })); } finally { failBetween = false; }
      Object.assign(a!, { state: 'waiting', due: 'recalled' });
      judges = what === 'stop';
    } else {
      const how = what.replace(/Late|Watched|ByTwo/, '') as Ends | 'sweep';
      const late = what.endsWith('Late');
      const watch = what.endsWith('Watched') ? withJudgementBetween
        : what.endsWith('ByTwo') ? (fn: () => Promise<void>) => finishedByTwo(a!.request, fn) : (fn: () => Promise<void>) => fn();
      const first = a!.twoSteps && a!.step !== 2;
      if (how === 'sweep') {
        await automation.cancelRun(a!.run, 'an operator').catch(() => undefined);
        await watch(async () => { await svc.releaseDeadRunRequests(); });
      } else if (late) {
        await withoutDoor(() => act(a!.request, how));
      } else {
        await watch(() => act(a!.request, how));
      }
      const abandons = how === 'recall' || how === 'sweep';
      if (how === 'sendBack') this.write(a!, 'returned');
      else if (abandons) { if (a!.state === 'pending' || !this.statusLeft(a!)) this.writeAbandoned(a!); }
      else if (!this.closes) this.write(a!, how === 'approve' ? 'approved' : 'rejected');
      else if (how === 'reject' || !first) a!.due = how === 'approve' ? 'approved' : 'rejected';
      judges = !late && how !== 'sendBack' && !(how === 'approve' && first);
      if (abandons) a!.noDecision = true;
      if (a!.state === 'returned') this.closeWindow(a!, before);
      if (how === 'sendBack') {
        a!.window = { values: before, since: this.changes.length };
        a!.sentBackOn = before;
        if (a!.opened.length === 1) a!.firstSentBackOn = before;
      }
      a!.state = how === 'sendBack' ? 'returned' : how === 'approve' && first ? 'waiting' : 'ended';
      if (a!.state === 'waiting') a!.step = 2;
      if (a!.state === 'waiting' && a!.writes) this.changed(before, { ...before, stage: OWN_STAGE });
      if (a!.state === 'waiting' && this.closes) await opened(a!);
      if (a!.state === 'ended') Object.assign(a!, { endedAt: this.at, approved: how === 'approve' });
      if (a!.state === 'ended' && how === 'approve') {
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
    const { approval_status: status } = await recordOf(this.object, this.id);
    this.log.push(`${what}${what.startsWith('stop') && putBackInPartOf ? ` (${putBackInPartOf})` : ''}${a ? ` ${this.approvals.indexOf(a) + 1}${a.restores ? '' : ' (keeps)'}` : ''} -> ${Object.values(after).join('/')} ${status}`);
    if (ended) {
      now = { ...this.afterTheLast(a!, before), ...Object.fromEntries(moved.map((field) => [field, before[field]])) };
      if (this.approvals.some((one) => one.state === 'pending')) expect(after, this.log.join(' | ')).toEqual(before);
      this.leave(a!);
    }
    if (judges) now = what === 'judge' ? this.reconcile(now) : this.land(now);
    expect(status, this.log.join(' | ')).toBe(this.status);
    if ((ended || judges) && this.approvals.every((one) => one.state === 'ended')) expect(after, this.log.join(' | ')).toEqual(now);
  }
}

describe('the rule', () => {
  const sequences = Number(process.env.OVERLAP_SEQUENCES ?? 60);
  const from = Number(process.env.OVERLAP_SEED ?? 1);

  it.each(['crm_memo', 'crm_invoice', 'crm_plain'] as const)(`holds in ${sequences} random orders of up to three approvals on %s`, async (object) => {
    const failed: string[] = [];
    for (let seed = from; seed < from + sequences; seed++) {
      const sequence = new Sequence(seed * 104729, object);
      try { await sequence.run(); } catch (err: any) { failed.push(`seed ${seed}: ${sequence.log.join(' | ')}\n${err?.message}`); }
    }
    expect(failed.length, failed.slice(0, 5).join('\n\n')).toBe(0);
  }, 60_000 + sequences * 2_000);
});

describe('a put-back that is tried again', () => {
  /** Approve the first step of an approval on an invoice, and let its run fail before the second. */
  const stop = async (request: string) => {
    failBetween = true;
    try { await act(request, 'approve').catch(() => undefined); } finally { failBetween = false; }
  };

  it.each([
    ['the app refused the status', 'refused'], ['the process stopped before the marks were cleared', 'marked'],
  ] as const)('writes no value: what an approval that keeps its changes wrote stays, where %s', async (_why, inPart) => {
    const id = await record('crm_invoice');
    const first = await submit('crm_invoice', id, { note: 'by B' }, 'two_flaky');
    await withoutDoor(() => stop(first));
    const second = await submit('crm_invoice', id, { note: 'by C' }, 'two_flaky_keep');
    putBackInPart.set(second, inPart);
    // Judges the second approval, then the first.
    await stop(second);
    expect(await recordOf('crm_invoice', id)).toMatchObject({ note: 'by C' });
    expect((await requestsOn(id)).map((r) => r.unjudged_since != null)).toEqual([false, true]);

    await svc.reconcileMarkedApprovals();

    expect(await recordOf('crm_invoice', id)).toMatchObject({ note: 'by C', approval_status: 'recalled' });
    expect((await requestsOn(id)).map((r) => r.unjudged_since != null)).toEqual([false, false]);
  });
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

  it('what a revise window changed goes back to what an approval that keeps its changes left, not to before it', async () => {
    const id = await record();
    const first = await submit('crm_memo', id, { note: 'new' }, 'two_wait');
    await act(first, 'approve');
    await act(await submit('crm_memo', id, { amount: 900 }, 'one_step_keep'), 'recall');
    await automation.resume((await requestsOn(id))[0].flow_run_id, {} as any);
    const second = (await requestsOn(id)).find((r) => r.status === 'pending');
    await act(second.id, 'sendBack');
    await ql.update('crm_memo', { id, amount: 1000 }, { context: SYS });
    await act(second.id, 'recall');
    expect(await recordOf('crm_memo', id)).toMatchObject({ amount: 900, note: 'old' });
  });

  describe('a number and its unit (#46056)', () => {
    const load = async (): Promise<string> => {
      const id = `crm_load_${++records}`;
      await ql.insert('crm_load', { id, name: id, weight: 500, tare: 20, unit: 'GRM', stage: 's0', organization_id: ORG }, { context: { ...SYS, tenantId: ORG } as any });
      return id;
    };
    const write = (id: string, values: Record<string, unknown>) => ql.update('crm_load', { id, ...values }, { context: SYS });
    const pending = async (id: string) => (await requestsOn(id)).find((r) => r.status === 'pending').id;
    const IN_KILOGRAM = { weight: 0.6, tare: 0.03, unit: 'KGM' };

    it('goes back to what somebody else had set in that unit, where the other approval converted it', async () => {
      const id = await load();
      await act(await submit('crm_load', id, { weight: 600 }, 'two_wait'), 'approve');
      const [first] = await requestsOn(id);
      await write(id, { tare: 30 });
      const second = await submit('crm_load', id, IN_KILOGRAM);
      await svc.abandonAtRefusedStep({ runId: first.flow_run_id, nodeId: 'second', object: 'crm_load', recordId: id, runStatus: 'failed' });

      await act(second, 'reject');

      expect(await recordOf('crm_load', id)).toMatchObject({ weight: 500, tare: 30, unit: 'GRM' });
    });

    it.each(['in its revise window', 'between its steps'])('keeps what an approval that keeps its changes had set in that unit, where it was converted %s', async (when) => {
      const id = await load();
      await act(await submit('crm_load', id, { weight: 600 }, 'two_wait'), 'approve');
      await act(await submit('crm_load', id, { tare: 30 }, 'one_step_keep'), 'recall');
      if (when === 'between its steps') await write(id, IN_KILOGRAM);
      await automation.resume((await requestsOn(id))[0].flow_run_id, {} as any);
      const second = await pending(id);
      if (when === 'in its revise window') {
        await act(second, 'sendBack');
        await write(id, IN_KILOGRAM);
      }

      await act(second, 'recall');

      expect(await recordOf('crm_load', id)).toMatchObject({ weight: 500, tare: 30, unit: 'GRM' });
    });

    it('stays where an approval that keeps its changes converted it', async () => {
      const id = await load();
      await act(await submit('crm_load', id, { weight: 600 }, 'two_wait'), 'approve');
      await act(await submit('crm_load', id, IN_KILOGRAM, 'one_step_keep'), 'recall');
      await automation.resume((await requestsOn(id))[0].flow_run_id, {} as any);

      await act(await pending(id), 'reject');

      expect(await recordOf('crm_load', id)).toMatchObject(IN_KILOGRAM);
    });

    /** The first approval waits between its steps, `meanwhile` happens, the record is converted, and the second step is rejected. */
    const rejectedAfter = async (meanwhile: (id: string) => Promise<unknown>, converted: Record<string, unknown> | undefined = IN_KILOGRAM) => {
      const id = await load();
      await act(await submit('crm_load', id, { weight: 600 }, 'two_wait'), 'approve');
      const [first] = await requestsOn(id);
      await meanwhile(id);
      if (converted) await write(id, converted);
      await automation.resume(first.flow_run_id, {} as any);
      await act(await pending(id), 'reject');
      return recordOf('crm_load', id);
    };

    it.each<[what: string, save: Record<string, unknown>, how: Ends]>([
      ['recalled, changed something else', { stage: 's1' }, 'recall'],
      ['rejected, changed something else', { stage: 's1' }, 'reject'],
      ['recalled, changed it again', { tare: 30 }, 'recall'],
    ])('goes back to what somebody else had set, read by an approval that was put back since: %s', async (_what, save, how) => {
      expect(await rejectedAfter(async (id) => {
        await write(id, { tare: 25 });
        await act(await submit('crm_load', id, save), how);
      })).toMatchObject({ weight: 500, tare: 25, unit: 'GRM', stage: 's0' });
    });

    // An older request does not say which of its values a send-back read: `prior_values_from_send_back` is not in its readings.
    it.each<[what: string, before: (id: string) => Promise<unknown>]>([
      ['approved in kilogram', async (id) => {
        await write(id, { weight: 0.4, tare: 0.01, unit: 'KGM' });
        await act(await submit('crm_load', id, { weight: 0.5 }), 'approve');
        await write(id, { weight: 500, tare: 20, unit: 'GRM' });
      }],
      ['converted it and was put back', async (id) => { await act(await submit('crm_load', id, IN_KILOGRAM), 'recall'); }],
    ])('puts an older request back as held, whatever unit an approval before it read: one that %s', async (_what, before) => {
      const id = await load();
      await before(id);
      expect(await recordOf('crm_load', id)).toMatchObject({ weight: 500, tare: 20, unit: 'GRM' });
      const request = await submit('crm_load', id, { weight: 600 });
      await act(request, 'sendBack');
      const [stored] = await ql.find('sys_approval_request', { where: { id: request }, fields: ['id', 'prior_values_json'], context: SYS }) as any[];
      const { prior_values_from_send_back: _names, ...rest } = JSON.parse(stored.prior_values_json);
      await ql.update('sys_approval_request', { id: request, prior_values_json: JSON.stringify(rest) }, { context: SYS });
      await write(id, { tare: 25 });

      await act(request, 'recall');

      expect(await recordOf('crm_load', id)).toMatchObject({ weight: 500, tare: 20, unit: 'GRM' });
    });

    it('goes back to what an approval that keeps its changes had saved, where the record was converted before its request opened', async () => {
      expect(await rejectedAfter(async (id) => {
        await act(await submit('crm_load', id, { tare: 30 }, 'one_step_keep', IN_KILOGRAM), 'recall');
      }, undefined)).toMatchObject({ weight: 500, tare: 30, unit: 'GRM' });
    });

    it.each<[what: string, last: 'older' | 'newer']>([
      ['the older one ended last', 'older'], ['the newer one ended last', 'newer'],
    ])('does not take what an approval had set from the readings of one that stood beside it: %s', async (_what, last) => {
      expect(await rejectedAfter(async (id) => {
        const older = await submit('crm_load', id, { tare: 30 });
        await act(older, 'sendBack');
        const newer = await submit('crm_load', id, { stage: 's1' });
        if (last === 'older') await act(newer, 'recall');
        else await act(newer, 'sendBack');
        await act(older, 'recall');
        if (last === 'newer') {
          await svc.resubmit(newer, { actorId: 'owner' } as any, as('owner'));
          await new Promise((r) => setTimeout(r, 3));
          await act(await pending(id), 'recall');
        }
        expect(await recordOf('crm_load', id)).toMatchObject({ weight: 600, tare: 20, stage: 's0' });
      })).toMatchObject({ weight: 500, tare: 20, unit: 'GRM' });
    });

    it('does not take what another approval had set and put back', async () => {
      const id = await load();
      await act(await submit('crm_load', id, { weight: 600 }, 'two_wait'), 'approve');
      await act(await submit('crm_load', id, { tare: 30 }), 'recall');
      expect(await recordOf('crm_load', id)).toMatchObject({ weight: 600, tare: 20 });
      await write(id, { weight: 0.6, tare: 0.02, unit: 'KGM' });
      await automation.resume((await requestsOn(id))[0].flow_run_id, {} as any);

      await act(await pending(id), 'reject');

      expect(await recordOf('crm_load', id)).toMatchObject({ weight: 500, tare: 20, unit: 'GRM' });
    });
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

  it('a later request of it holds no recorded values: its own changes stay, as where it is alone', async () => {
    const { id, round } = await last('one_step');
    const [row] = await ql.find('sys_approval_request', { where: { id: round }, context: SYS }) as any[];
    const { prior_values: _set, ...held } = JSON.parse(row.prior_values_json);
    await ql.update('sys_approval_request', { id: round, prior_values_json: JSON.stringify({ ...held, prior_values_unrecorded: 'unreadable' }) }, { context: SYS });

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
