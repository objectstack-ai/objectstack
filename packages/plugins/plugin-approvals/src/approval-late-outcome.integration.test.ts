// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A late outcome of an approval does not change a record that a newer approval
 * has closed (ADR-0019 R2, R8). Beside a newer approval that is not over it
 * waits, and the record stays held (ADR-0162 D5); one that ended with no
 * decision does not count once the record was put back. A value written while
 * one that was not approved stood on the record counts as not approved.
 *
 * The real kernel, engine, automation service and approval nodes, over a file
 * SQLite.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { admittedSessionOf, ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { ApprovalService, RECONCILER_AGE_BOUND_MS } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { bindApprovalLockHook, bindDetailRowLockHook } from './lifecycle-hooks.js';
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
    name: text('name'), amount: { name: 'amount', label: 'Amount', type: 'number' as const },
    approval_status: {
      name: 'approval_status', type: 'select' as const, defaultValue: 'draft',
      options: ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'].map((value) => ({ label: value, value })),
    },
  },
};
/** A `master_detail` line of the invoice. */
const LINE = {
  name: 'crm_invoice_line', label: 'Invoice Line',
  fields: { name: text('name'), invoice: { name: 'invoice', type: 'master_detail' as const, reference: 'crm_invoice', required: true } },
};
/** Closes on its approval's outcome. */
const INVOICE = { ...MEMO, name: 'crm_invoice', label: 'Invoice', closedStates: { approval_status: ['approved', 'rejected'] } };
/** The two again, with a status field that cannot take `recalled`. */
const [PLAIN_MEMO, PLAIN_INVOICE] = [MEMO, INVOICE].map((def) => ({
  ...def, name: `${def.name}_plain`,
  fields: { ...def.fields, approval_status: { ...def.fields.approval_status, options: def.fields.approval_status.options.filter((o) => o.value !== 'recalled') } },
}));

/** Closes on another status, on a value of its own as well, and on the outcome of a second status field. */
const OTHER_STATUS = { ...MEMO.fields.approval_status, name: 'other_status' };
const PAID = { ...MEMO.fields.approval_status, options: [...MEMO.fields.approval_status.options, { label: 'paid', value: 'paid' }] };
const [CLOSES_ON_APPROVED, CLOSES_ON_REJECTED, CLOSES_ON_PAID, CLOSES_ON_ITS_OWN] = [
  ['crm_order', { approval_status: ['approved'] }],
  ['crm_claim', { approval_status: ['rejected'] }],
  ['crm_bill', { approval_status: ['approved', 'rejected', 'paid'], other_status: ['approved', 'rejected'] }],
  ['crm_payment', { approval_status: ['paid'] }],
].map(([name, closedStates]) => ({
  ...MEMO, name: name as string, label: name as string, fields: { ...MEMO.fields, approval_status: PAID, other_status: OTHER_STATUS }, closedStates,
}));
/** Closes on its outcome, and its amount is in the unit of another field. */
const PARCEL = {
  ...INVOICE, name: 'crm_parcel', label: 'Parcel',
  fields: { ...INVOICE.fields, amount: { ...MEMO.fields.amount, unitConfig: { unitMode: 'record', unitField: 'unit' } }, tare: { ...MEMO.fields.amount, name: 'tare', unitConfig: { unitMode: 'record', unitField: 'unit' } }, unit: text('unit'), note: text('note') },
};

const edge = (source: string, target: string, label?: string, type?: string) =>
  ({ id: `${source}_${target}`, source, target, ...(label ? { label } : {}), ...(type ? { type } : {}) });
const step = (id: string, approvalStatusField?: string, more: Record<string, unknown> = {}) => ({
  id, type: 'approval', label: id,
  config: { approvers: [{ type: 'user', value: 'ann' }], behavior: 'first_response', ...(approvalStatusField ? { approvalStatusField } : {}), ...more },
});
const flow = (name: string, nodes: unknown[], edges: unknown[]) => ({
  name, label: name, type: 'autolaunched',
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...nodes, { id: 'end', type: 'end', label: 'End' }], edges,
});
const decided = (id: string) => [edge('start', id), edge(id, 'end', 'approve'), { ...edge(id, 'end', 'reject'), id: `${id}_reject` }];
const REVISE = { id: 'revise', type: 'approval_revise', label: 'Revise' };
const writes = (fields: Record<string, unknown>) => ({
  id: 'write', type: 'update_record', label: 'Write',
  config: { objectName: 'crm_invoice', filter: { id: { dialect: 'cel', source: 'record.id' } }, fields },
});
const addsLine = {
  id: 'add', type: 'create_record', label: 'Add',
  config: { objectName: 'crm_invoice_line', fields: { invoice: { dialect: 'cel', source: 'record.id' }, name: 'added', organization_id: ORG } },
};
const FLOWS = [
  // Flows that write on the record themselves, between two steps or after the last one.
  ...['system', 'user'].flatMap((runAs) => [
    { ...flow(`writes_between_${runAs}`, [step('first', 'approval_status'), writes({ amount: 900 }), step('second', 'approval_status')], [
      edge('start', 'first'), edge('first', 'write', 'approve'), { ...edge('first', 'end', 'reject'), id: 'first_reject' }, edge('write', 'second'),
      edge('second', 'end', 'approve'), { ...edge('second', 'end', 'reject'), id: 'second_reject' },
    ]), runAs },
    { ...flow(`writes_after_${runAs}`, [step('only', 'approval_status'), { id: 'slow', type: 'slow', label: 'Slow' }, writes({ name: 'numbered' })], [
      edge('start', 'only'), edge('only', 'slow', 'approve'), { ...edge('only', 'end', 'reject'), id: 'only_reject' }, edge('slow', 'write'), edge('write', 'end'),
    ]), runAs },
  ]),
  // Flows that add a line to the record as the user, between two steps or after the last one.
  { ...flow('adds_line_between', [step('first', 'approval_status'), addsLine, step('second', 'approval_status')], [
    edge('start', 'first'), edge('first', 'add', 'approve'), { ...edge('first', 'end', 'reject'), id: 'first_reject' }, edge('add', 'second'),
    edge('second', 'end', 'approve'), { ...edge('second', 'end', 'reject'), id: 'second_reject' },
  ]), runAs: 'user' },
  { ...flow('adds_line_after', [step('only', 'approval_status'), addsLine], [
    edge('start', 'only'), edge('only', 'add', 'approve'), { ...edge('only', 'end', 'reject'), id: 'only_reject' }, edge('add', 'end'),
  ]), runAs: 'user' },
  // Its run fails once it was submitted again, before its next request opens.
  flow('fails_on_resubmit', [step('only', 'approval_status'), REVISE, { id: 'stop', type: 'stop', label: 'Stop' }], [
    ...decided('only'), edge('only', 'revise', 'revise'), edge('revise', 'stop', 'resubmit'), edge('stop', 'only', undefined, 'back'),
  ]),
  flow('slow_on_resubmit', [step('only', 'approval_status'), REVISE, { id: 'slow', type: 'slow', label: 'Slow' }], [
    ...decided('only'), edge('only', 'revise', 'revise'), edge('revise', 'slow', 'resubmit'), edge('slow', 'only', undefined, 'back'),
  ]),
  flow('one_step_keep', [step('only', 'approval_status', { restorePriorValues: false })], decided('only')),
  ...[['revisable', true], ['revisable_keep', false]].map(([name, restorePriorValues]) => flow(name as string, [step('only', 'approval_status', { restorePriorValues }), REVISE], [
    ...decided('only'), edge('only', 'revise', 'revise'), edge('revise', 'only', 'resubmit', 'back'),
  ])),
  flow('two_in_a_row', [step('first', 'approval_status'), step('second', 'approval_status')], [
    edge('start', 'first'), edge('first', 'second', 'approve'), { ...edge('first', 'end', 'reject'), id: 'first_reject' },
    edge('second', 'end', 'approve'), { ...edge('second', 'end', 'reject'), id: 'second_reject' },
  ]),
  flow('two_revisable', [step('first', 'approval_status'), step('second', 'approval_status'), REVISE], [
    edge('start', 'first'), edge('first', 'second', 'approve'), { ...edge('first', 'end', 'reject'), id: 'first_reject' },
    edge('second', 'end', 'approve'), { ...edge('second', 'end', 'reject'), id: 'second_reject' },
    edge('second', 'revise', 'revise'), edge('revise', 'second', 'resubmit', 'back'),
  ]),
  flow('two_waiting', [step('first', 'approval_status'), { id: 'hold', type: 'hold', label: 'Hold' }, step('second', 'approval_status'), REVISE], [
    edge('start', 'first'), edge('first', 'hold', 'approve'), { ...edge('first', 'end', 'reject'), id: 'first_reject' }, edge('hold', 'second'),
    edge('second', 'end', 'approve'), { ...edge('second', 'end', 'reject'), id: 'second_reject' },
    edge('second', 'revise', 'revise'), edge('revise', 'second', 'resubmit', 'back'),
  ]),
  // A node runs between its two steps. The second goes on along no edge but `approve`, or along `fault` as well.
  ...[false, true].map((fault) => flow(`slow_between${fault ? '_fault' : ''}`, [
    step('first', 'approval_status'), { id: 'slow', type: 'slow', label: 'Slow' }, step('second', 'approval_status'),
    { id: 'after', type: 'passed', label: 'After' }, { id: 'failed', type: 'passed', label: 'Failed' },
  ], [
    edge('start', 'first'), edge('first', 'slow', 'approve'), { ...edge('first', 'end', 'reject'), id: 'first_reject' }, edge('slow', 'second'),
    edge('second', 'after', 'approve'), { ...edge('second', 'end', 'reject'), id: 'second_reject' }, edge('after', 'end'),
    ...(fault ? [edge('second', 'failed', undefined, 'fault')] : []), edge('failed', 'end'),
  ])),
  // Its second step names nobody who could decide, and passes by itself.
  flow('slow_before_passing', [
    step('first', 'approval_status'), { id: 'slow', type: 'slow', label: 'Slow' },
    step('second', 'approval_status', { approvers: [{ type: 'position', value: 'held_by_nobody' }], onEmptyApprovers: 'auto_approve' }), { id: 'after', type: 'passed', label: 'After' },
  ], [
    edge('start', 'first'), edge('first', 'slow', 'approve'), { ...edge('first', 'end', 'reject'), id: 'first_reject' }, edge('slow', 'second'),
    edge('second', 'after', 'approve'), { ...edge('second', 'end', 'reject'), id: 'second_reject' }, edge('after', 'end'),
  ]),
  flow('calls_slow_between', [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'slow_between' } }, { id: 'after', type: 'passed', label: 'After' }], [
    edge('start', 'call'), edge('call', 'after'), edge('after', 'end'),
  ]),
  { ...flow('batch_slow_between', [
    { id: 'each', type: 'map', label: 'Each', config: { collection: { dialect: 'cel', source: 'items' }, flowName: 'slow_between', itemObject: 'crm_invoice', outputVariable: 'signed' } },
    { id: 'after', type: 'passed', label: 'After' },
  ], [edge('start', 'each'), edge('each', 'after'), edge('after', 'end')]), variables: [{ name: 'items', type: 'list', isInput: true }] },
  flow('one_step_other_field', [step('only', 'other_status')], decided('only')),
  ...[['two_steps', 'approval_status'], ['two_steps_no_field', undefined]].map(([name, field]) => flow(name!, [step('first', field), { id: 'stop', type: 'stop', label: 'Stop' }, step('second', field)], [
    edge('start', 'first'), edge('first', 'stop', 'approve'), { ...edge('first', 'end', 'reject'), id: 'first_reject' }, edge('stop', 'second'),
    edge('second', 'end', 'approve'), { ...edge('second', 'end', 'reject'), id: 'second_reject' },
  ])),
  ...[['one_step', 'approval_status'], ['one_step_no_field', undefined]].map(([name, field]) => flow(name!, [step('only', field)], [
    edge('start', 'only'), edge('only', 'end', 'approve'), { ...edge('only', 'end', 'reject'), id: 'only_reject' },
  ])),
];

let dir: string;
let kernel: ObjectKernel;
let ql: ObjectQL;
let automation: AutomationEngine;
let svc: ApprovalService;
let records = 0;
const notices: any[] = [];
const logged: string[] = [];
/** The app refuses that a request opens. */
let refuseOpening = false;
/** The app refuses that the status field takes this value. */
let refusedStatus: string | undefined;
/** The code its refusal carries. */
let refusedAs: string | undefined;
/** Runs in the node `slow`, on the way to a write of the flow itself. */
let meanwhile: () => Promise<void> = async () => undefined;
/** The nodes of type `passed` that ran, and what each batch collected. */
const passed: string[] = [];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'approval-late-outcome-'));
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
  for (const def of [MEMO, INVOICE, LINE, PLAIN_MEMO, PLAIN_INVOICE, CLOSES_ON_APPROVED, CLOSES_ON_REJECTED, CLOSES_ON_PAID, CLOSES_ON_ITS_OWN, PARCEL, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
    ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
  }
  for (const { def, owner } of DIRECTORY) ql.registry.registerObject(def as any, owner);
  await ql.syncSchemas();
  await ql.insert('sys_organization', { id: ORG, name: 'Default', slug: 'default' }, { context: SYS });
  for (const id of ['owner', 'ann']) {
    await ql.insert('sys_user', { id, email: `${id}@example.test` }, { context: SYS });
    await ql.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: ORG, role: 'member' }, { context: SYS });
  }

  const log = (message: string) => { logged.push(message); };
  const logger: any = { debug() {}, info: log, warn: log, error: log };
  svc = new ApprovalService({ engine: ql as any, logger });
  svc.noteSweepClockScheduled();
  svc.attachMessaging({ emit: async (notice: any) => { notices.push(notice); } } as any);
  svc.attachAutomation(automation as any);
  registerApprovalNode(automation as any, svc, logger);
  (automation as any).registerNodeExecutor({
    type: 'stop', descriptor: { type: 'stop', supportsPause: false },
    async execute() { throw new Error('the node failed'); },
  });
  (automation as any).registerNodeExecutor({
    type: 'slow', descriptor: { type: 'slow', supportsPause: false },
    async execute() { await meanwhile(); return { success: true }; },
  });
  (automation as any).registerNodeExecutor({
    type: 'passed', descriptor: { type: 'passed', supportsPause: false },
    async execute(node: any, variables: Map<string, unknown>) {
      passed.push([node.id, JSON.stringify(variables.get('signed') ?? null)].join(' '));
      return { success: true };
    },
  });
  (automation as any).registerNodeExecutor({
    type: 'hold', descriptor: { type: 'hold', supportsPause: true, resumeAuthority: 'any' },
    async execute() { return { success: true, suspend: true, correlation: 'hold' }; },
  });
  bindApprovalLockHook(ql as any, logger);
  bindDetailRowLockHook(ql as any, logger);
  ql.registerHook('beforeUpdate', async (ctx: any) => {
    if (refuseOpening && ctx.input?.data?.approval_status === 'pending') throw new Error('the app refuses it');
    if (refusedStatus !== undefined && ctx.input?.data?.approval_status === refusedStatus) throw Object.assign(new Error('the app refuses it'), refusedAs && { code: refusedAs });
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

/** Save `amount` on the record, start `name` off that save, and decide the request it opens: approve it, unless told otherwise. */
async function approved(name: string, object: string, id: string, amount: number, decision: 'approve' | 'reject' | null = 'approve'): Promise<void> {
  const previous = await recordOf(object, id);
  await ql.update(object, { id, amount }, { context: SYS });
  await automation.execute(name, { object, record: await recordOf(object, id), previous, userId: 'owner', event: 'update' } as any);
  const request = (await requestsOn(id)).find((r) => r.status === 'pending');
  if (decision) await svc.decide(request.id, { decision, actorId: 'ann', comment: 'read' }, as('ann')).catch(() => undefined);
  // A later request opens at a later instant.
  await new Promise((r) => setTimeout(r, 3));
}

/** Run `fn` and leave the write under test to the case. */
async function withoutDoor(fn: () => Promise<void>): Promise<void> {
  const judge = (svc as any).judgeApprovalAfterDoor;
  (svc as any).judgeApprovalAfterDoor = async () => 'undetermined';
  try { await fn(); } finally { (svc as any).judgeApprovalAfterDoor = judge; }
}

/** Run `fn` and leave the approvals that waited for its end to the reconciler. */
async function withoutWaiting(fn: () => Promise<void>): Promise<void> {
  const judge = (svc as any).judgeWaitingApprovals;
  (svc as any).judgeWaitingApprovals = async () => undefined;
  try { await fn(); } finally { (svc as any).judgeWaitingApprovals = judge; }
}

const DOORS = [
  {
    object: 'crm_invoice',
    abandon: async (id: string) => {
      const past = new Date(Date.now() - 2 * RECONCILER_AGE_BOUND_MS).toISOString();
      for (const r of await requestsOn(id)) {
        if (r.unjudged_since != null) await ql.update('sys_approval_request', { id: r.id, unjudged_since: past }, { context: SYS });
      }
      expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ abandoned: 1 });
    },
  },
  {
    object: 'crm_memo',
    abandon: async (id: string) => {
      const [first] = await requestsOn(id);
      expect(await svc.abandonAtRefusedStep({
        runId: first.flow_run_id, nodeId: 'second', object: 'crm_memo', recordId: id, runStatus: 'failed',
      })).toBe('abandoned');
    },
  },
];

describe.each(DOORS)('a late outcome of an approval on $object', ({ object, abandon }) => {
  /** A record that held 100, with an approval at 500 whose outcome is still to land. */
  async function outcomeDue(): Promise<string> {
    const id = `${object}_${++records}`;
    await ql.insert(object, { id, name: id, amount: 100, organization_id: ORG }, { context: { ...SYS, tenantId: ORG } as any });
    await withoutDoor(() => approved('two_steps', object, id, 500));
    return id;
  }

  it.each([['its values changed', 900], ['its values are the same', 500]])('does not change a record that a newer approval has closed as approved, %s', async (_values, amount) => {
    const id = await outcomeDue();
    await withoutWaiting(() => approved('one_step', object, id, amount));
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount });

    await abandon(id);

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount });
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['approved', 'approved']);
  });

  it('writes its status field, and no value, where the newer approval has none', async () => {
    const id = await outcomeDue();
    await withoutWaiting(() => approved('one_step_no_field', object, id, 500));

    await abandon(id);

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'recalled', amount: 500 });
  });

  it('leaves the status of a newer approval that was rejected, and puts the values back', async () => {
    const id = await outcomeDue();
    await withoutWaiting(() => approved('one_step', object, id, 500, 'reject'));
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'rejected', amount: 500 });

    await abandon(id);

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'rejected', amount: 100 });
  });

  it('puts the record back where there is no newer approval', async () => {
    const id = await outcomeDue();

    await abandon(id);

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'recalled', amount: 100 });
  });
});

const requestOf = async (id: string, status: string) => (await requestsOn(id)).find((r) => r.status === status);
const marks = async (id: string) => (await requestsOn(id)).map((r) => r.unjudged_since != null);
const edit = (object: string, id: string, amount: number) =>
  ql.update(object, { id, amount }, { context: as('owner') }).then(() => 'written', () => 'refused');
const judged = async () => (await svc.reconcileMarkedApprovals()).judged;
const lastLine = async (request: string) =>
  (await ql.find('sys_approval_action', { where: { request_id: request }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS }) as any[]).at(-1)?.comment;
async function record(object: string): Promise<string> {
  const id = `${object}_${++records}`;
  await ql.insert(object, { id, name: id, amount: 100, organization_id: ORG }, { context: { ...SYS, tenantId: ORG } as any });
  return id;
}
const recall = (request: any) => svc.recall(request.id, { actorId: 'owner' }, as('owner'));
const sendBack = (request: any) => svc.sendBack(request.id, { actorId: 'ann' } as any, as('ann'));

/** How a newer approval at 900 ends with no decision. `before` runs while it is open. */
const NO_DECISION: Record<string, (object: string, id: string, before: () => Promise<void>) => Promise<void>> = {
  recalled: async (object, id, before) => {
    await approved('one_step', object, id, 900, null);
    await before();
    await recall(await requestOf(id, 'pending'));
  },
  'recalled after it was sent back': async (object, id, before) => {
    await approved('revisable', object, id, 900, null);
    const request = await requestOf(id, 'pending');
    await sendBack(request);
    await before();
    await recall(request);
  },
  'released by the sweep': async (object, id, before) => {
    await approved('one_step', object, id, 900, null);
    await before();
    const request = await requestOf(id, 'pending');
    await automation.cancelRun(request.flow_run_id, 'an operator').catch(() => undefined);
    await svc.releaseDeadRunRequests();
    expect((await requestsOn(id)).map((r) => r.status)).toContain('recalled');
  },
  'released once an operator cancelled its run, after it was sent back': async (object, id, before) => {
    await approved('revisable', object, id, 900, null);
    const request = await requestOf(id, 'pending');
    await sendBack(request);
    await before();
    await automation.cancelRun(request.flow_run_id, 'an operator');
    await svc.releaseDeadRunRequests();
  },
  'abandoned between two steps': async (object, id, before) => {
    await withoutDoor(() => approved('two_steps', object, id, 900));
    await before();
    const newest = (await requestsOn(id)).at(-1);
    await (svc as any).judgeApprovalAfterDoor(newest, 'the test');
  },
};

describe.each(['crm_invoice', 'crm_invoice_plain'])('a late outcome of an approval on %s that was approved', (object) => {
  async function outcomeStillDue(): Promise<string> {
    const id = await record(object);
    await withoutDoor(() => approved('one_step', object, id, 500));
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'pending' });
    return id;
  }

  it.each(Object.keys(NO_DECISION))('waits for a newer approval that is not over, and lands once that one is %s', async (how) => {
    const id = await outcomeStillDue();

    await NO_DECISION[how](object, id, async () => {
      const before = await recordOf(object, id);
      expect(await (svc as any).judgeApprovalAfterDoor((await requestsOn(id))[0], 'the test')).toBe('in_progress');
      expect(await recordOf(object, id)).toEqual(before);
      expect((await marks(id))[0]).toBe(true);
      expect(await edit(object, id, 950)).toBe('refused');
    });

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    expect(await marks(id)).not.toContain(true);
    expect((await svc.reconcileMarkedApprovals()).scanned).toBe(0);
  });

  it.each(Object.keys(NO_DECISION))('holds the record until it lands, where the reconciler judges it after a newer approval that is %s', async (how) => {
    const id = await outcomeStillDue();
    await withoutWaiting(() => NO_DECISION[how](object, id, async () => undefined));
    expect((await marks(id))[0]).toBe(true);
    expect(await edit(object, id, 950)).toBe('refused');

    expect(await judged()).toEqual({ finished: 1 });

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
  });

  it('lands beside a newer approval that could not open', async () => {
    const id = await outcomeStillDue();
    refuseOpening = true;
    try { await approved('one_step', object, id, 500, null); } finally { refuseOpening = false; }
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['approved', 'cancelled']);

    await svc.reconcileMarkedApprovals();

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    expect(await marks(id)).toEqual([false, false]);
  });

  it('waits for the newest of three, whichever ends first', async () => {
    const id = await outcomeStillDue();
    await approved('revisable', object, id, 900, null);
    const second = await requestOf(id, 'pending');
    await sendBack(second);
    await approved('one_step', object, id, 1300, null);
    await recall(second);
    expect(await recordOf(object, id)).toMatchObject({ amount: 1300 });
    expect(await marks(id)).toEqual([true, false, false]);

    await recall(await requestOf(id, 'pending'));

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
  });

  it.each([['approved', 'approve', 900], ['rejected', 'reject', 500]] as const)('leaves the record to a newer approval that is %s', async (status, decision, amount) => {
    const id = await outcomeStillDue();
    await approved('one_step', object, id, 900, null);
    await svc.reconcileMarkedApprovals();
    const [older, newer] = await requestsOn(id);
    notices.length = 0;

    await svc.decide(newer.id, { decision, actorId: 'ann', comment: 'read' }, as('ann'));

    expect(await recordOf(object, id)).toMatchObject({ approval_status: status, amount });
    expect(await marks(id)).toEqual([false, false]);
    expect(await lastLine(older.id)).toBe(
      `The approval's outcome 'approved' was not written on the record: the request '${newer.id}' of another approval was decided on the record since.`,
    );
    const told = notices.filter((n) => n.topic === 'approval.abandoned' && n.source.id === older.id);
    expect(told.flatMap((n) => n.audience).sort()).toEqual(['ann', 'owner']);
    expect(JSON.stringify(told)).toContain('because another approval was decided on it since');
  });

  it('lands once a step of a newer approval that has no status field is refused', async () => {
    const id = await outcomeStillDue();
    await withoutDoor(() => approved('two_steps_no_field', object, id, 900));
    const newer = (await requestsOn(id)).at(-1);
    expect(await marks(id)).toEqual([true, true]);

    expect(await svc.abandonAtRefusedStep({ runId: newer.flow_run_id, nodeId: 'second', object, recordId: id, runStatus: 'failed' })).toBe('abandoned');

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    expect((await marks(id))[0]).toBe(false);
  });

  it('is written where the newer approval has no status field, and where there is none', async () => {
    for (const newer of ['one_step_no_field', undefined]) {
      const id = await outcomeStillDue();
      if (newer) await approved(newer, object, id, 900, 'reject');

      await svc.reconcileMarkedApprovals();

      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved' });
    }
  });

  describe('beside a change that no approval approved', () => {
    /** The newer approval's own change stays on the record as it is recalled. */
    async function keptChange(amount: number, between?: (id: string) => Promise<void>): Promise<string> {
      const id = await outcomeStillDue();
      await approved('one_step_keep', object, id, amount, null);
      await between?.(id);
      notices.length = 0;
      await recall(await requestOf(id, 'pending'));
      return id;
    }

    it('is not written: the request says why, its submitter and who decided it are told, and the record is open', async () => {
      const id = await keptChange(900);

      const after = await recordOf(object, id);
      expect(after.amount).toBe(900);
      expect(['recalled', 'draft']).toContain(after.approval_status);
      const [older, newer] = await requestsOn(id);
      expect(older.status).toBe('approved');
      expect(await lastLine(older.id)).toBe(
        `The approval's outcome 'approved' was not written on the record: the record changed while the request '${newer.id}' of another approval stood on it, and no approval approved the change.`,
      );
      const told = notices.filter((n) => n.topic === 'approval.abandoned');
      expect(told.flatMap((n) => n.audience).sort()).toEqual(['ann', 'owner']);
      expect(JSON.stringify(told)).toContain('no approval approved the change: Amount.');
      expect(await marks(id)).toEqual([false, false]);
      expect(await edit(object, id, 950)).toBe('written');
    });

    it('is written where the change equals what it approved', async () => {
      const id = await keptChange(500);
      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    });

    it('is not written where the newer approval recorded no prior values', async () => {
      const id = await keptChange(900, async (on) => {
        const newer = (await requestsOn(on)).at(-1);
        await ql.update('sys_approval_request', { id: newer.id, prior_values_json: null }, { context: SYS });
      });
      expect((await recordOf(object, id)).approval_status).not.toBe('approved');
      const [older, newer] = await requestsOn(id);
      expect(await lastLine(older.id)).toBe(
        `The approval's outcome 'approved' was not written on the record: the record changed while the request '${newer.id}' of another approval stood on it, and no approval approved the change.`,
      );
    });

    it('is not written where the newer approval could not open and its save stayed', async () => {
      const id = await outcomeStillDue();
      refuseOpening = true;
      try { await approved('one_step', object, id, 900, null); } finally { refuseOpening = false; }

      await svc.reconcileMarkedApprovals();

      const after = await recordOf(object, id);
      expect(after.amount).toBe(900);
      expect(['recalled', 'draft']).toContain(after.approval_status);
    });

    it('is not written where an approval that opened first was submitted again on the first values since', async () => {
      const id = await record(object);
      await approved('revisable_keep', object, id, 300, null);
      const first = await requestOf(id, 'pending');
      await sendBack(first);
      await withoutDoor(() => approved('one_step', object, id, 500));
      await ql.update(object, { id, amount: 100 }, { context: SYS });
      await svc.resubmit(first.id, { actorId: 'owner' } as any, as('owner'));

      await recall(await requestOf(id, 'pending'));

      const after = await recordOf(object, id);
      expect(after.amount).toBe(100);
      expect(['recalled', 'draft']).toContain(after.approval_status);
      expect(await marks(id)).not.toContain(true);
    });

    it.each([['written', 500], ['not written', 900]])('its flow stopped after its last step: the administrators read that it was %s', async (how, amount) => {
      const id = await outcomeStillDue();
      const [older] = await requestsOn(id);
      const [read, admins] = [automation.getRun, (svc as any).holders.organizationAdministrators];
      (automation as any).getRun = async (run: string, options?: any) => (run === older.flow_run_id ? null : read.call(automation, run, options));
      (svc as any).holders.organizationAdministrators = async () => ({ ids: ['org_admin'] });
      const past = new Date(Date.now() - 2 * RECONCILER_AGE_BOUND_MS).toISOString();
      try {
        await svc.reconcileMarkedApprovals();
        await ql.update('sys_approval_request', { id: older.id, unjudged_since: past }, { context: SYS });
        await approved('one_step_keep', object, id, amount, null);
        await recall(await requestOf(id, 'pending'));
        notices.length = 0;
        logged.length = 0;
        await svc.reconcileMarkedApprovals();
      } finally {
        (automation as any).getRun = read;
        (svc as any).holders.organizationAdministrators = admins;
      }
      expect(await recordOf(object, id)).toMatchObject(how === 'written' ? { approval_status: 'approved', amount } : { amount });
      const told = JSON.stringify(notices.find((n) => n.topic === 'approval.flow_not_continued'));
      expect(told).toContain(how === 'written' ? 'the decision was written' : 'the decision was not written on the record');
      expect(logged.some((l) => l.includes(`its outcome was ${how === 'written' ? 'written, but' : 'not written on the record, but'}`))).toBe(true);
    });

    it('tells a person who both submitted and decided it once, and nobody for a decision no person made', async () => {
      const id = await outcomeStillDue();
      const [older] = await requestsOn(id);
      await ql.update('sys_approval_request', { id: older.id, submitter_id: 'ann' }, { context: SYS });
      const [row] = await ql.find('sys_approval_action', { where: { request_id: older.id, action: 'approve' }, context: SYS }) as any[];
      await ql.insert('sys_approval_action', { ...row, id: `${row.id}_auto`, actor_id: null }, { context: SYS });
      await approved('one_step_keep', object, id, 900, null);
      notices.length = 0;

      await recall(await requestOf(id, 'pending'));

      expect(notices.filter((n) => n.topic === 'approval.abandoned').flatMap((n) => n.audience)).toEqual(['ann']);
    });

    it('is written where a newer approval brought the values it was decided on back', async () => {
      const id = await outcomeStillDue();
      await withoutWaiting(() => approved('one_step_no_field', object, id, 900));
      await approved('one_step_keep', object, id, 500, null);

      await recall(await requestOf(id, 'pending'));

      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    });

    it('is written where a later approval approved the change', async () => {
      const id = await outcomeStillDue();
      await approved('one_step_keep', object, id, 900, null);
      await withoutWaiting(async () => { await recall(await requestOf(id, 'pending')); });
      await approved('one_step_no_field', object, id, 900);

      await svc.reconcileMarkedApprovals();

      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 900 });
    });
  });
});

/** A parcel of 500 gram, and what the tests do with it. */
const parcel = async () => {
  const id = `crm_parcel_${++records}`;
  await ql.insert('crm_parcel', { id, name: id, amount: 500, tare: 20, unit: 'GRM', note: 'before', organization_id: ORG }, { context: { ...SYS, tenantId: ORG } as any });
  const write = (values: Record<string, unknown>) => ql.update('crm_parcel', { id, ...values }, { context: SYS });
  const open = async (flowName: string, values: Record<string, unknown>, since: Record<string, unknown> = {}) => {
    const previous = await recordOf('crm_parcel', id);
    await write(values);
    const saved = await recordOf('crm_parcel', id);
    if (Object.keys(since).length > 0) await write(since);
    await automation.execute(flowName, { object: 'crm_parcel', record: saved, previous, userId: 'owner', event: 'update' } as any);
    await new Promise((r) => setTimeout(r, 3));
    return requestOf(id, 'pending');
  };
  const decide = (request: any, decision: 'approve' | 'reject') => svc.decide(request.id, { decision, actorId: 'ann', comment: 'read' }, as('ann'));
  const resubmit = async (request: any) => {
    await svc.resubmit(request.id, { actorId: 'owner' } as any, as('owner'));
    await new Promise((r) => setTimeout(r, 3));
  };
  return { id, write, open, decide, resubmit };
};

/**
 * [#46056] A rejection waits for a newer approval, whose end puts back what
 * both changed: the unit of the rejected number, and a field first changed in
 * a revise window, go back to values the rejected request's set does not hold.
 */
it('a late rejection is written on the number, the unit and the note its restore put back', async () => {
  const { id, write, open, decide, resubmit } = await parcel();
  // 500 to 600 gram, and the flow writes it as 0.6 kilogram and a note before its request opens.
  const older = await open('revisable', { amount: 600 }, { amount: 0.6, unit: 'KGM', note: 'by the flow' });
  await sendBack(older);
  const newer = await open('revisable', { name: 'renamed' });
  await sendBack(newer);
  await write({ note: 'revised' });
  await resubmit(older);
  await withoutDoor(async () => { await decide(await requestOf(id, 'pending'), 'reject'); });
  await resubmit(newer);
  expect(await recordOf('crm_parcel', id)).toMatchObject({ amount: 0.6, unit: 'KGM', note: 'revised' });

  await recall(await requestOf(id, 'pending'));

  expect(await recordOf('crm_parcel', id)).toMatchObject({ approval_status: 'rejected', amount: 500, unit: 'GRM', note: 'before', name: id });
  expect(await marks(id)).not.toContain(true);
});

it('a late rejection is written on a number its restore put back to a value read in the old unit after the save', async () => {
  const { id, write, open, decide, resubmit } = await parcel();
  // Somebody sets the tare to 30 gram before the request opens; the flow converts the record once it was submitted again.
  const older = await open('slow_on_resubmit', { amount: 600 }, { tare: 30 });
  await sendBack(older);
  const newer = await open('revisable', { name: 'renamed' });
  await sendBack(newer);
  meanwhile = async () => { await write({ amount: 0.6, tare: 0.03, unit: 'KGM' }); };
  try { await resubmit(older); } finally { meanwhile = async () => undefined; }
  await withoutDoor(async () => { await decide(await requestOf(id, 'pending'), 'reject'); });
  await resubmit(newer);

  await recall(await requestOf(id, 'pending'));

  expect(await recordOf('crm_parcel', id)).toMatchObject({ approval_status: 'rejected', amount: 500, tare: 30, unit: 'GRM', name: id });
  expect(await marks(id)).not.toContain(true);
});

it('a late rejection is written on a number put back to a value another approval read in the old unit', async () => {
  const { id, write, open, decide, resubmit } = await parcel();
  const older = await open('slow_between', { amount: 600 });
  let newer: any;
  // Between its steps somebody sets the tare, which an approval reads that is over by then, and the record is converted.
  meanwhile = async () => {
    await write({ tare: 30 });
    await recall(await open('one_step_keep', { note: 'kept' }));
    await write({ amount: 0.6, tare: 0.03, unit: 'KGM' });
    newer = await open('revisable_keep', { name: 'renamed' });
    await sendBack(newer);
  };
  try { await decide(older, 'approve'); } finally { meanwhile = async () => undefined; }
  await withoutDoor(async () => { await decide(await requestOf(id, 'pending'), 'reject'); });
  await resubmit(newer);

  await recall(await requestOf(id, 'pending'));

  expect(await recordOf('crm_parcel', id)).toMatchObject({ approval_status: 'rejected', amount: 500, tare: 30, unit: 'GRM', note: 'kept', name: 'renamed' });
});

describe('a late rejection is not written on half of one state beside half of another', () => {
  it('a number in kilogram beside the unit gram', async () => {
    const { id, write, open, decide, resubmit } = await parcel();
    const older = await open('revisable', { amount: 600 }, { amount: 0.6, unit: 'KGM' });
    await sendBack(older);
    const newer = await open('revisable', { name: 'renamed' });
    await sendBack(newer);
    await resubmit(older);
    await withoutDoor(async () => { await decide(await requestOf(id, 'pending'), 'reject'); });
    await resubmit(newer);
    // Somebody sets the unit alone.
    await write({ unit: 'GRM' });
    await recall(await requestOf(id, 'pending'));
    expect(await recordOf('crm_parcel', id)).toMatchObject({ approval_status: 'recalled', amount: 0.6, unit: 'GRM' });
  });

  it('the number from before the save of a newer approval beside the unit its flow wrote', async () => {
    const { id, write, open, decide } = await parcel();
    const older = await open('one_step', { note: 'saved' });
    await withoutDoor(async () => { await decide(older, 'reject'); });
    const newer = await open('revisable', { amount: 700 }, { amount: 0.7, unit: 'KGM' });
    await write({ amount: 500 });
    await recall(newer);
    expect(await recordOf('crm_parcel', id)).toMatchObject({ approval_status: 'recalled', amount: 500, unit: 'KGM' });
  });
});

/** The marks on the record, and the requests' last change, stood for longer than the reconciler's age bound. */
async function aged(id: string): Promise<void> {
  const past = new Date(Date.now() - 2 * RECONCILER_AGE_BOUND_MS).toISOString();
  for (const r of await requestsOn(id)) {
    await ql.update('sys_approval_request', { id: r.id, updated_at: past, ...(r.unjudged_since != null ? { unjudged_since: past } : {}) }, { context: { ...SYS, preserveAudit: true } as any });
  }
}

describe.each(['crm_invoice', 'crm_invoice_plain'])('an approval on %s that ends with no decision', (object) => {
  const due = async (): Promise<string> => {
    const id = await record(object);
    await withoutDoor(() => approved('one_step', object, id, 500));
    return id;
  };
  /** Close the newest request with `close`, and stop before the record is put back. */
  async function closedOnly(id: string, close: (request: any) => Promise<unknown>): Promise<void> {
    const sync = (svc as any).syncApproverIndex;
    (svc as any).syncApproverIndex = async () => { throw new Error('the process stopped'); };
    try { await close((await requestsOn(id)).at(-1)).catch(() => undefined); } finally { (svc as any).syncApproverIndex = sync; }
    expect((await requestsOn(id)).at(-1).status).toBe('recalled');
  }
  const CLOSES: [string, (request: any) => Promise<unknown>][] = [
    ['a recall', recall],
    ['the release of a dead run', async (request) => {
      await automation.cancelRun(request.flow_run_id, 'an operator').catch(() => undefined);
      await svc.releaseDeadRunRequests();
    }],
  ];

  it.each(CLOSES)('is not over for an older outcome until the record was put back, whoever judges that one (%s)', async (_how, close) => {
    const id = await due();
    await approved('one_step', object, id, 900, null);
    const putBack = (svc as any).restoreAt;
    const between: unknown[] = [];
    (svc as any).restoreAt = async function late(this: unknown, ...args: unknown[]) {
      between.push(await judged(), await marks(id), (await recordOf(object, id)).amount, await edit(object, id, 950));
      return putBack.apply(this, args);
    };
    try { await close((await requestsOn(id)).at(-1)); } finally { (svc as any).restoreAt = putBack; }

    expect(between).toEqual([{ in_progress: 2 }, [true, true], 900, 'refused']);
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    expect(await marks(id)).toEqual([false, false]);
  });

  it.each(CLOSES.flatMap(([how, close]) => [[how, false, close], [how, true, close]] as const))('is put back by the reconciler where the process stopped before it was (%s, an older outcome waits: %s)', async (_how, waits, close) => {
    const id = waits ? await due() : await record(object);
    await approved('one_step', object, id, 900, null);
    await closedOnly(id, close);
    expect((await marks(id)).at(-1)).toBe(true);
    expect(await edit(object, id, 950)).toBe('refused');
    expect(await judged()).toEqual({ in_progress: waits ? 2 : 1 });
    expect((await recordOf(object, id)).amount).toBe(900);

    await aged(id);
    await svc.reconcileMarkedApprovals();

    const after = await recordOf(object, id);
    if (waits) expect(after).toMatchObject({ approval_status: 'approved', amount: 500 });
    else expect(after).toMatchObject({ approval_status: object === 'crm_invoice' ? 'recalled' : 'draft', amount: 100 });
    expect(await marks(id)).not.toContain(true);
    expect((await requestsOn(id)).at(-1).status).toBe('recalled');
    expect(await edit(object, id, 950)).toBe(waits ? 'refused' : 'written');
  });

  it.each(['goes on', 'stops there'])('is not over for an older outcome while it is abandoned between two steps and not put back, where the process %s', async (how) => {
    const id = await due();
    await withoutDoor(() => approved('two_steps', object, id, 900));
    const [older, newer] = await requestsOn(id);
    const putBack = (svc as any).restoreAt;
    const between: unknown[] = [];
    (svc as any).restoreAt = async function late(this: unknown, ...args: unknown[]) {
      (svc as any).restoreAt = putBack;
      between.push(await (svc as any).judgeApproval(older, 'the test'), (await recordOf(object, id)).amount, await edit(object, id, 950));
      if (how === 'stops there') throw new Error('the process stopped');
      return putBack.apply(this, args);
    };
    try { await (svc as any).judgeApprovalAfterDoor(newer, 'the test'); } finally { (svc as any).restoreAt = putBack; }
    expect(between).toEqual(['in_progress', 900, 'refused']);
    if (how === 'stops there') {
      expect(await marks(id)).toEqual([true, true]);
      await svc.reconcileMarkedApprovals();
    }

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    expect(await marks(id)).toEqual([false, false]);
  });

  it('is put back by the reconciler with what its revise window changed', async () => {
    const id = await record(object);
    await approved('revisable', object, id, 500, null);
    await sendBack(await requestOf(id, 'pending'));
    expect(await edit(object, id, 700)).toBe('written');
    await closedOnly(id, recall);

    await aged(id);
    expect(await judged()).toEqual({ ended: 1 });

    expect(await recordOf(object, id)).toMatchObject({ approval_status: object === 'crm_invoice' ? 'recalled' : 'draft', amount: 100 });
    expect(await marks(id)).toEqual([false]);
  });

  it('is over for an older outcome once its values were put back, where the app refuses the status it leaves', async () => {
    const id = await due();
    await withoutDoor(() => approved('two_steps', object, id, 900));
    refusedStatus = object === 'crm_invoice' ? 'recalled' : 'pending';
    try { await (svc as any).judgeApprovalAfterDoor((await requestsOn(id)).at(-1), 'the test'); } finally { refusedStatus = undefined; }
    expect(await marks(id)).toEqual([false, true]);
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });

    // Tried again once the app refuses it no more.
    await svc.reconcileMarkedApprovals();

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    expect(await marks(id)).toEqual([false, false]);
    expect(await edit(object, id, 950)).toBe('refused');
  });

  it('is put back again where the app refused the status it leaves and no other outcome landed', async () => {
    const id = await record(object);
    await withoutDoor(() => approved('two_steps', object, id, 900));
    const [request] = await requestsOn(id);
    const left = object === 'crm_invoice' ? 'recalled' : 'draft';
    refusedStatus = left;
    try { await (svc as any).judgeApprovalAfterDoor(request, 'the test'); } finally { refusedStatus = undefined; }
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'pending', amount: 100 });
    expect(await marks(id)).toEqual([true]);

    await svc.reconcileMarkedApprovals();

    expect(await recordOf(object, id)).toMatchObject({ approval_status: left, amount: 100 });
    expect(await marks(id)).toEqual([false]);
  });

  /** Keep the mark of `request` where it is to be cleared, as where the process stops before it. */
  async function withoutClearing(request: any, fn: () => Promise<unknown>): Promise<void> {
    const clear = (svc as any).clearMarks;
    (svc as any).clearMarks = async function kept(this: unknown, rows: any[]) { return clear.call(this, rows.filter((r) => String(r.id) !== String(request.id))); };
    try { await fn(); } finally { (svc as any).clearMarks = clear; }
  }

  it.each(['approve', 'reject'] as const)('leaves the record to an older outcome (%s) that landed after the process stopped with its put-back made and its mark not cleared', async (decision) => {
    const id = await record(object);
    await withoutDoor(() => approved('one_step', object, id, 500, decision));
    await withoutDoor(() => approved('two_steps', object, id, 900));
    const [older, newer] = await requestsOn(id);
    await withoutClearing(newer, () => (svc as any).judgeApprovalAfterDoor(newer, 'the test'));
    const landed = await recordOf(object, id);
    expect(landed.approval_status).toBe(older.status);
    expect(await marks(id)).toEqual([false, true]);

    await svc.reconcileMarkedApprovals();

    expect(await recordOf(object, id)).toMatchObject({ approval_status: older.status, amount: landed.amount });
    expect(await marks(id)).toEqual([false, false]);
  });

  /** Judge `request`, and stop right after the note that its record is being put back. */
  async function stoppedAtTheNote(request: any): Promise<void> {
    const note = (svc as any).noteAbandoned;
    (svc as any).noteAbandoned = async function stops(this: unknown, row: any, ...args: unknown[]) {
      const answer = await note.call(this, row, ...args);
      const [stored] = await ql.find('sys_approval_request', { where: { id: row.id }, context: SYS }) as any[];
      if (String(stored.payload_json ?? '').includes('put_back_at') || String(stored.node_config_json ?? '').includes('put_back_at')) throw new Error('the process stopped');
      return answer;
    };
    try { await (svc as any).judgeApproval(request, 'the test').catch(() => undefined); } finally { (svc as any).noteAbandoned = note; }
  }

  it('says once that it did not go on, where the process stopped before it said so and an older outcome landed since', async () => {
    const id = await due();
    await withoutDoor(() => approved('two_steps', object, id, 900));
    const [older, newer] = await requestsOn(id);
    await stoppedAtTheNote(newer);
    expect(String(await lastLine(newer.id))).not.toContain('did not go on');
    await (svc as any).judgeApproval(older, 'the test');
    expect((await recordOf(object, id)).approval_status).toBe('approved');
    notices.length = 0;

    await svc.reconcileMarkedApprovals();
    await svc.reconcileMarkedApprovals();

    expect(await lastLine(newer.id)).toContain('did not go on');
    expect(notices.map((n) => n.audience ?? n.recipients)).toEqual([['owner']]);
    expect((await recordOf(object, id)).approval_status).toBe('approved');
  });

  it('leaves the record to an older outcome that landed since, whatever the clocks say', async () => {
    const id = await due();
    await withoutDoor(() => approved('two_steps', object, id, 900));
    const [older, newer] = await requestsOn(id);
    await stoppedAtTheNote(newer);
    await (svc as any).judgeApproval(older, 'the test');
    const landed = await recordOf(object, id);
    const at = async (request: any, column: string, by: number) => ql.update('sys_approval_request', {
      id: request.id, [column]: new Date(new Date(request[column]).getTime() - by).toISOString(),
    }, { context: { ...SYS, preserveAudit: true } as any });
    for (const request of await requestsOn(id)) await at(request, 'created_at', request.id === older.id ? 1_200_000 : 600_000);
    await at((await requestsOn(id))[0], 'updated_at', 5_000);

    await svc.reconcileMarkedApprovals();

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: landed.amount });
    expect(await marks(id)).toEqual([false, false]);
  });

  it('is put back again where the app changed the status since and no other outcome landed', async () => {
    const id = await record(object);
    await withoutDoor(() => approved('two_steps', object, id, 900));
    const [request] = await requestsOn(id);
    await stoppedAtTheNote(request);
    await ql.update(object, { id, approval_status: 'returned' }, { context: SYS });

    await svc.reconcileMarkedApprovals();

    expect(await recordOf(object, id)).toMatchObject({ approval_status: object === 'crm_invoice' ? 'recalled' : 'draft', amount: 100 });
    expect(await marks(id)).toEqual([false]);
  });

  it('leaves the record to an older outcome that landed where the field read that status before', async () => {
    const id = await due();
    await withoutDoor(() => approved('two_steps', object, id, 900));
    // As a step decided before the object closed on the field leaves it.
    await ql.update(object, { id, approval_status: 'approved' }, { context: SYS });
    const [older, newer] = await requestsOn(id);
    await withoutClearing(newer, () => (svc as any).judgeApproval(newer, 'the test'));
    expect(await marks(id)).toEqual([true, true]);
    await (svc as any).judgeApproval(older, 'the test');
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });

    await svc.reconcileMarkedApprovals();

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    expect(await marks(id)).toEqual([false, false]);
  });

  it('is abandoned by two processes at once: an outcome that lands once the first has put it back stands', async () => {
    const id = await due();
    await withoutDoor(() => approved('two_steps', object, id, 900));
    const [, newer] = await requestsOn(id);
    const abandon = (svc as any).abandonApproval;
    let first: unknown;
    (svc as any).abandonApproval = async function second(this: unknown, ...args: unknown[]) {
      (svc as any).abandonApproval = abandon;
      first = await (svc as any).judgeApprovalAfterDoor(newer, 'another process');
      return abandon.apply(this, args);
    };
    try { await (svc as any).judgeApproval(newer, 'the test'); } finally { (svc as any).abandonApproval = abandon; }
    expect(first).toBe('abandoned');

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    await svc.reconcileMarkedApprovals();
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    expect(await marks(id)).toEqual([false, false]);
  });

  it.each(['before it reads the field', 'before it writes the field'])('is abandoned by two processes at once, where the outcome lands in the slower one %s', async (when) => {
    const id = await due();
    await withoutDoor(() => approved('two_steps', object, id, 900));
    const [, newer] = await requestsOn(id);
    const at = when === 'before it reads the field' ? 'leftToOtherApprovals' : 'abandonedSnapshot';
    const step = (svc as any)[at];
    (svc as any)[at] = async function slower(this: unknown, ...args: unknown[]) {
      (svc as any)[at] = step;
      const answer = await step.apply(this, args);
      await (svc as any).judgeApprovalAfterDoor(newer, 'another process');
      return answer;
    };
    try { await (svc as any).judgeApproval(newer, 'the test'); } finally { (svc as any)[at] = step; }

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    await svc.reconcileMarkedApprovals();
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    expect(await marks(id)).toEqual([false, false]);
  });

  it('is abandoned by two processes at once: its request says once what the status was put back to', async () => {
    const id = await due();
    await withoutDoor(() => approved('two_steps', object, id, 900));
    const [, newer] = await requestsOn(id);
    const mirror = (svc as any).mirrorStatusField;
    (svc as any).mirrorStatusField = async function slower(this: unknown, ...args: unknown[]) {
      (svc as any).mirrorStatusField = mirror;
      const answer = await mirror.apply(this, args);
      await (svc as any).judgeApprovalAfterDoor(newer, 'another process');
      return answer;
    };
    try { await (svc as any).judgeApproval(newer, 'the test'); } finally { (svc as any).mirrorStatusField = mirror; }

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    const lines = (await ql.find('sys_approval_action', { where: { request_id: newer.id, action: 'comment' }, context: SYS }) as any[])
      .map((l) => l.comment).filter((c: string) => c.includes('did not go on'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain("'approved'");
  });

  it('is over for an older outcome where the app refuses the status as a conflict', async () => {
    const id = await due();
    await withoutDoor(() => approved('two_steps', object, id, 900));
    const newer = (await requestsOn(id)).at(-1);
    refusedStatus = object === 'crm_invoice' ? 'recalled' : 'pending';
    refusedAs = 'CONCURRENT_UPDATE';
    try { await (svc as any).judgeApprovalAfterDoor(newer, 'the test'); } finally { refusedStatus = refusedAs = undefined; }

    expect(await marks(id)).toEqual([false, true]);
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    expect(await lastLine(newer.id)).toContain('could not be');
  });

  it('is put back by one of two reconcilers: the slower one writes nothing over an outcome that landed since', async () => {
    const id = await due();
    await approved('two_in_a_row', object, id, 900);
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['approved', 'approved', 'pending']);
    await closedOnly(id, recall);
    await aged(id);
    const finish = (svc as any).finishPutBack;
    (svc as any).finishPutBack = async function slower(this: unknown, ...args: unknown[]) {
      (svc as any).finishPutBack = finish;
      await svc.reconcileMarkedApprovals();
      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
      return finish.apply(this, args);
    };
    try { await svc.reconcileMarkedApprovals(); } finally { (svc as any).finishPutBack = finish; }

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    expect(await marks(id)).not.toContain(true);
  });

  /**
   * Run `fn`, and `pause` before its read or write number `at` of the record or
   * of a request, counted from the write that closes a request or takes a mark
   * over. Answers whether it came that far.
   */
  async function pausedAt(at: number, fn: () => Promise<unknown>, pause: () => Promise<void>): Promise<boolean> {
    const [find, update] = [ql.find, ql.update];
    let calls = 0;
    const counted = (own: (...args: any[]) => Promise<any>) => async (...args: any[]) => {
      const [name, data] = args;
      if (name === object || name === 'sys_approval_request') {
        if (calls > 0 || data?.status === 'recalled' || data?.unjudged_since) calls++;
        if (calls === at + 1) {
          Object.assign(ql, { find, update });
          await pause();
        }
      }
      return own.apply(ql, args);
    };
    Object.assign(ql, { find: counted(find), update: counted(update) });
    try { await fn(); } finally { Object.assign(ql, { find, update }); }
    return calls > at;
  }

  // One object is enough here: what the status is put back to is not what this asks.
  it.runIf(object === 'crm_invoice').each([
    ['a recall', 'one_step', recall],
    ['a recall from its revise window', 'revisable', recall],
    ['the release of a dead run', 'one_step', CLOSES[1][1]],
    ['the reconciler', 'one_step', async () => { await svc.reconcileMarkedApprovals(); }],
  ] as const)('writes nothing over an older outcome that landed since, whatever another process does in between (%s)', async (how, name, close) => {
    const ends: string[] = [];
    let landed = 0;
    for (let at = 1; ; at++) {
      const id = await due();
      await approved(name, object, id, 900, null);
      const request = (await requestsOn(id)).at(-1);
      if (name === 'revisable') await sendBack(request);
      if (how === 'the reconciler') {
        await closedOnly(id, recall);
        await aged(id);
      }
      const reached = await pausedAt(at, () => close(request).catch(() => undefined), async () => {
        // Longer than the age bound: another process finishes what this one began.
        await aged(id);
        await svc.reconcileMarkedApprovals();
        if ((await recordOf(object, id)).approval_status === 'approved') landed++;
      });
      if (!reached) break;
      await svc.reconcileMarkedApprovals();
      const { approval_status, amount } = await recordOf(object, id);
      ends.push(`${at} ${approval_status} ${amount} ${(await marks(id)).join()}`);
    }
    expect(landed).toBeGreaterThan(5);
    expect(ends).toEqual(ends.map((_, i) => `${i + 1} approved 500 false,false`));
  }, 90_000);

  it('is no abandoned approval where its record is deleted before it was put back', async () => {
    const id = await record(object);
    await approved('one_step', object, id, 900, null);
    await closedOnly(id, recall);
    await ql.delete(object, { where: { id }, context: SYS } as any);

    await svc.reconcileMarkedApprovals();

    const [request] = await requestsOn(id);
    expect(request).toMatchObject({ status: 'recalled', unjudged_since: null });
    expect(request.node_config_json).not.toContain('__abandoned');
  });

  it.each([true, false])('and whose run failed once it was submitted again: the sweep closes it only where an older outcome waits for it (%s)', async (waits) => {
    const id = waits ? await due() : await record(object);
    await approved('fails_on_resubmit', object, id, 900, null);
    const request = await requestOf(id, 'pending');
    await sendBack(request);
    await svc.resubmit(request.id, { actorId: 'owner' } as any, as('owner')).catch(() => undefined);
    const newest = async () => (await requestsOn(id)).at(-1).status;
    await svc.releaseDeadRunRequests();
    expect(await newest()).toBe('returned');

    await aged(id);
    await svc.releaseDeadRunRequests();

    expect(await newest()).toBe(waits ? 'recalled' : 'returned');
    if (waits) expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
  });
});

describe('a request sent back whose run is gone, while an older outcome waits', () => {
  const object = 'crm_invoice';
  /** An outcome that waits for a newer approval, which was sent back and, unless `window` says so, submitted again. */
  async function waiting(window: boolean, older = true): Promise<{ id: string; run: string }> {
    const id = await record(object);
    if (older) await withoutDoor(() => approved('one_step', object, id, 500));
    await approved(window ? 'revisable' : 'fails_on_resubmit', object, id, 900, null);
    const request = await requestOf(id, 'pending');
    await sendBack(request);
    if (!window) await svc.resubmit(request.id, { actorId: 'owner' } as any, as('owner')).catch(() => undefined);
    return { id, run: request.flow_run_id };
  }
  /** Sweep `times` over, where `run` reads as `reads` says and `pause` is the answer of the suspension store. */
  async function sweeps(id: string, run: string, times: number, reads: unknown, pause: () => boolean = () => false): Promise<string> {
    const [getRun, hasSuspendedRun] = [automation.getRun, automation.hasSuspendedRun];
    (automation as any).getRun = async (one: string, options?: any) => (one === run ? reads : getRun.call(automation, one, options));
    (automation as any).hasSuspendedRun = async (one: string) => (one === run ? pause() : hasSuspendedRun.call(automation, one));
    try {
      for (let i = 0; i < times; i++) await svc.releaseDeadRunRequests();
    } finally { Object.assign(automation as any, { getRun, hasSuspendedRun }); }
    return (await requestsOn(id)).at(-1).status;
  }

  it.each([false, true].flatMap((window) => ([['has no row', null], ['reports paused', { status: 'paused' }]] as const).map(([how, reads]) => [window ? 'before its window opened' : 'after it was submitted again', how, window, reads] as const)))('is closed %s once two sweeps in a row find that its run %s and has no pause', async (_when, _how, window, reads) => {
    const { id, run } = await waiting(window);
    expect(await sweeps(id, run, 2, reads)).toBe('returned');
    await aged(id);

    expect(await sweeps(id, run, 1, reads)).toBe('returned');
    expect(await sweeps(id, run, 1, reads)).toBe('recalled');

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    expect(await marks(id)).toEqual([false, false]);
  });

  it('is closed where its run was cancelled, however many requests were sent back since', async () => {
    const { id, run } = await waiting(true);
    const others = Array.from({ length: 500 }, (_, i) => ({
      id: `areq_later_${i}`, object_name: 'crm_memo', record_id: `later_${i}`, status: 'returned', process_name: 'later', organization_id: ORG,
    }));
    await ql.insert('sys_approval_request', others as any, { context: SYS });
    try { expect(await sweeps(id, run, 1, { status: 'cancelled' })).toBe('recalled'); } finally {
      await ql.delete('sys_approval_request', { where: { process_name: 'later' }, multi: true, context: SYS } as any);
    }

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
  });

  it.each([
    ['requests are marked before the older outcome', 'areq_0', 'crm_memo'],
    ['requests were sent back on records whose outcomes wait', 'areq_0', 'crm_invoice'],
  ])('is closed where its run was cancelled, however many %s', async (_what, prefix, on) => {
    const { id, run } = await waiting(true);
    const long = new Date(Date.now() - 1000 * RECONCILER_AGE_BOUND_MS).toISOString();
    const rows = Array.from({ length: 501 }, (_, i) => ({ process_name: 'later', organization_id: ORG, object_name: on, record_id: `later_${i}` })).flatMap((row, i) => [
      { ...row, id: `${prefix}_sent_back_${i}`, status: 'returned' },
      ...(on === 'crm_memo' || i === 0 ? [{ ...row, id: `${prefix}_marked_${i}`, status: 'approved', unjudged_since: long }] : []),
    ]).map((row) => (on === 'crm_invoice' ? { ...row, record_id: 'later_0' } : row));
    await ql.insert('sys_approval_request', rows as any, { context: SYS });
    try { expect(await sweeps(id, run, 3, { status: 'cancelled' })).toBe('recalled'); } finally {
      await ql.delete('sys_approval_request', { where: { process_name: 'later' }, multi: true, context: SYS } as any);
    }

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
  });

  /** Leave beside the returned request one of a parallel branch, which the engine closed as it opened. */
  async function besideAParallelBranch(id: string): Promise<any> {
    const returned = (await requestsOn(id)).at(-1);
    const { id: _id, created_at: _at, updated_at: _up, ...like } = returned;
    const beside = { ...like, id: `areq_beside_${id}`, flow_node_id: 'beside', status: 'recalled', unjudged_since: null };
    await ql.insert('sys_approval_request', beside, { context: SYS });
    await ql.insert('sys_approval_action', { id: `aact_beside_${id}`, request_id: beside.id, action: 'recall', step_index: 0, actor_id: null, organization_id: ORG } as any, { context: SYS });
    expect((await requestsOn(id)).at(-1).id).toBe(beside.id);
    return returned;
  }

  it('is what an older outcome waits for as long as its revise window is open, whatever its run opened since', async () => {
    const { id, run } = await waiting(true);
    await besideAParallelBranch(id);
    const before = await recordOf(object, id);

    expect(await (svc as any).judgeApprovalAfterDoor((await requestsOn(id))[0], 'the test')).toBe('in_progress');

    expect(await recordOf(object, id)).toEqual(before);
    await sweeps(id, run, 1, { status: 'cancelled' });
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['approved', 'recalled', 'recalled']);
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
  });

  it.each([true, false])('is put back by the reconciler, whatever its run opened since (an older outcome waits: %s)', async (older) => {
    const { id } = await waiting(true, older);
    const returned = await besideAParallelBranch(id);
    const sync = (svc as any).syncApproverIndex;
    (svc as any).syncApproverIndex = async () => { throw new Error('the process stopped'); };
    try { await recall(returned).catch(() => undefined); } finally { (svc as any).syncApproverIndex = sync; }
    expect((await recordOf(object, id)).amount).toBe(900);
    expect(await judged()).toEqual({ in_progress: older ? 2 : 1 });

    await aged(id);
    await svc.reconcileMarkedApprovals();

    expect(await recordOf(object, id)).toMatchObject(older ? { approval_status: 'approved', amount: 500 } : { approval_status: 'recalled', amount: 100 });
    expect(await marks(id)).not.toContain(true);
  });

  it('is closed where the run that carries its approval is gone', async () => {
    const { id, run } = await waiting(false);
    const { id: request } = (await requestsOn(id)).at(-1);
    await ql.update('sys_approval_request', { id: request, root_run_id: 'run_gone' }, { context: SYS });
    await aged(id);
    expect(await sweeps(id, 'run_gone', 1, null)).toBe('returned');
    expect((await automation.getRun(run))?.status).toBe('failed');
    expect(await sweeps(id, 'run_gone', 1, null)).toBe('recalled');
  });

  it.each([
    ['is advancing', { status: 'running' }, (): boolean => false],
    ['still has its pause', { status: 'paused' }, (): boolean => true],
    ['cannot be read', null, (): boolean => { throw new Error('the store cannot be read'); }],
  ] as const)('stays where its run %s', async (_how, reads, pause) => {
    const { id, run } = await waiting(false);
    await aged(id);
    expect(await sweeps(id, run, 3, reads, pause)).toBe('returned');
    await aged(id);
    // One sweep that finds it gone, and one that does not, are not two in a row.
    expect(await sweeps(id, run, 1, null)).toBe('returned');
    expect(await sweeps(id, run, 1, reads, pause)).toBe('returned');
    expect(await sweeps(id, run, 1, null)).toBe('returned');
    expect(await sweeps(id, run, 1, null)).toBe('recalled');
  });

  it('stays for an operator where no older outcome waits for it', async () => {
    const { id, run } = await waiting(false, false);
    await aged(id);
    expect(await sweeps(id, run, 3, null)).toBe('returned');
  });
});

describe('a flow that writes on the record itself', () => {
  const object = 'crm_invoice';
  const start = async (name: string, id: string) =>
    automation.execute(name, { object, record: await recordOf(object, id), userId: 'owner' } as any);
  const approve = async (id: string) => svc.decide((await requestOf(id, 'pending')).id, { decision: 'approve', actorId: 'ann' } as any, as('ann'));
  const due = async (): Promise<string> => {
    const id = await record(object);
    await withoutDoor(() => approved('one_step', object, id, 500));
    return id;
  };

  it.each(['system', 'user'])('writes between its steps beside an older outcome, as the %s, and what it wrote counts as not approved once it is recalled', async (runAs) => {
    const id = await due();
    await start(`writes_between_${runAs}`, id);
    await approve(id);
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'pending', amount: 900 });

    await recall(await requestOf(id, 'pending'));

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'recalled', amount: 900 });
    expect(await lastLine((await requestsOn(id))[0].id)).toContain('no approval approved the change');
    expect(await marks(id)).not.toContain(true);
  });

  it.each(['system', 'user'])('writes after its last step beside an older outcome, as the %s', async (runAs) => {
    const id = await due();
    await start(`writes_after_${runAs}`, id);
    await approve(id);
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', name: 'numbered' });
    expect(await marks(id)).toEqual([false, false]);
  });

  it('passes the hold of an older outcome only while its approval is not over', async () => {
    const id = await due();
    const write = (run: string) => ql.update(object, { id, name: 'late' }, { context: { ...as('owner'), flowRunId: run, flowRootRunId: run } } as any)
      .then(() => 'written', () => 'refused');
    await start('writes_after_user', id);
    const run = (await requestsOn(id))[1].flow_run_id;
    const seen: unknown[] = [];
    meanwhile = async () => { seen.push(await write(run), await write('run_of_nobody')); };
    try { await withoutDoor(async () => { await approve(id); }); } finally { meanwhile = async () => undefined; }
    // Its run ended and its approval was judged; the older outcome is still to be judged.
    await (svc as any).clearMarks([(await requestsOn(id))[1]]);
    seen.push(await marks(id), await write(run));
    expect(seen).toEqual(['written', 'refused', [true, false], 'refused']);
  });

  it.each<[string, (line: string, invoice: string, context: any) => Promise<unknown>]>([
    ['added', (_line, invoice, context) => ql.insert('crm_invoice_line', { name: 'two', invoice, organization_id: ORG }, { context })],
    ['changed', (line, _invoice, context) => ql.update('crm_invoice_line', { id: line, name: 'two' }, { context })],
    ['deleted', (line, _invoice, context) => ql.delete('crm_invoice_line', { where: { id: line }, context })],
  ])('does not pass the hold of an older outcome on a line of the record that is %s', async (_how, write) => {
    const id = await due();
    const line = `${id}_line`;
    await ql.insert('crm_invoice_line', { id: line, name: 'one', invoice: id, organization_id: ORG }, { context: { ...SYS, tenantId: ORG } as any });
    const lines = async () => await ql.find('crm_invoice_line', { where: { invoice: id }, context: SYS });
    const before = await lines();
    await start('writes_after_user', id);
    const newer = (await requestsOn(id))[1];
    const context = { ...as('owner'), tenantId: ORG, flowRunId: newer.flow_run_id, flowRootRunId: newer.flow_run_id };
    const answer = (door: Promise<unknown>) => door.then(() => 'written', (err: any) => err.code);
    const seen: unknown[] = [];
    meanwhile = async () => {
      seen.push(await answer(write(line, id, context)));
      // The record itself is open to it.
      seen.push(await answer(ql.update(object, { id, name: 'two' }, { context } as any)));
    };
    try { await approve(id); } finally { meanwhile = async () => undefined; }
    expect(seen).toEqual(['RECORD_LOCKED', 'written']);
    expect(await lines()).toEqual(before);
  });

  it.each([
    ['between two steps: its approval ends there and the older outcome lands', 'adds_line_between', 0, 'did not go on'],
    ['after its last step: its own outcome is written and the older one gives way', 'adds_line_after', 1, 'was decided on the record since'],
  ] as const)('fails at a step that adds a line as the user beside an older outcome, %s', async (_what, name, written, says) => {
    const id = await due();
    await start(name, id);
    await expect(approve(id)).rejects.toThrow(/RESUME_FAILED/);

    const requests = await requestsOn(id);
    expect((await automation.getRun(requests[1].flow_run_id))?.status).toBe('failed');
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 500 });
    expect(await lastLine(requests[1 - written].id)).toContain(says);
    expect(await ql.find('crm_invoice_line', { where: { invoice: id }, context: SYS })).toEqual([]);
    expect(await marks(id)).toEqual([false, false]);
  });

  it('adds a line as the user where no older outcome waits', async () => {
    const id = await record(object);
    await start('adds_line_between', id);
    await approve(id);
    expect(await ql.find('crm_invoice_line', { where: { invoice: id }, context: SYS })).toMatchObject([{ name: 'added' }]);
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['approved', 'pending']);
  });

  it.each(['recalled', 'abandoned'])('does not pass the hold of an older outcome once its approval is %s', async (how) => {
    const id = await due();
    await start('writes_after_user', id);
    const newer = (await requestsOn(id))[1];
    await withoutWaiting(async () => {
      if (how === 'recalled') await recall(newer);
      else {
        await withoutDoor(async () => { await approve(id); });
        await (svc as any).abandonApproval((await requestsOn(id))[1], [], 'approval_status', 'the test.', { open: false, statusFields: new Map() });
      }
    });
    const write = ql.update(object, { id, name: 'late' }, { context: { ...as('owner'), flowRunId: newer.flow_run_id, flowRootRunId: newer.flow_run_id } } as any);
    await expect(write).rejects.toThrow(/RECORD_LOCKED/);
  });

  it.each(['system', 'user'])('writes its own approval late, as the %s, while a newer one stands on the record: that counts as not approved', async (runAs) => {
    const id = await record(object);
    await ql.update(object, { id, amount: 500 }, { context: SYS });
    await start(`writes_after_${runAs}`, id);
    meanwhile = async () => {
      await start('revisable', id);
      await sendBack((await requestsOn(id)).at(-1));
    };
    try { await approve(id); } finally { meanwhile = async () => undefined; }
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'returned', name: 'numbered' });

    await recall((await requestsOn(id)).at(-1));

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'recalled', amount: 500, name: 'numbered' });
  });
});

describe('an outcome whose object no longer closes on its status field', () => {
  const object = 'crm_invoice';
  /** Run `fn` with the declaration taken off the object. */
  async function withoutClosing(fn: () => Promise<void>): Promise<void> {
    const schema = ql.getSchema(object) as any;
    const closed = schema.closedStates;
    schema.closedStates = undefined;
    try { await fn(); } finally { schema.closedStates = closed; }
  }
  const due = async (): Promise<string> => {
    const id = await record(object);
    await withoutDoor(() => approved('one_step', object, id, 500));
    return id;
  };

  it('stays off the record and is told', async () => {
    const id = await due();
    notices.length = 0;
    await withoutClosing(async () => {
      await svc.reconcileMarkedApprovals();
      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'recalled', amount: 500 });
      expect(await marks(id)).toEqual([false]);
      expect(await lastLine((await requestsOn(id))[0].id)).toBe(
        "The approval's outcome 'approved' was not written on the record: its object no longer closes on 'approval_status', so nothing held the record until the outcome.",
      );
      const [{ id: request }] = await requestsOn(id);
      expect(notices.filter((n) => n.topic === 'approval.abandoned' && n.source.id === request).flatMap((n) => n.audience).sort()).toEqual(['ann', 'owner']);
    });
  });

  it.each([['a newer approval', 'returned'], ['an edit', 'draft']])('leaves the field to %s that wrote it', async (who, status) => {
    const id = await due();
    await withoutClosing(async () => {
      if (who === 'an edit') await ql.update(object, { id, approval_status: 'draft' }, { context: SYS });
      else {
        await approved('revisable', object, id, 900, null);
        await sendBack(await requestOf(id, 'pending'));
      }
      await svc.reconcileMarkedApprovals();
      expect(await recordOf(object, id)).toMatchObject({ approval_status: status });
      expect(await lastLine((await requestsOn(id))[0].id)).toContain('no longer closes on');
    });
  });

  it('is not told where it was written as it was decided', async () => {
    const id = await record('crm_memo');
    notices.length = 0;
    await approved('one_step', 'crm_memo', id, 500);
    expect(await recordOf('crm_memo', id)).toMatchObject({ approval_status: 'approved' });
    expect(notices.filter((n) => n.topic === 'approval.abandoned')).toEqual([]);
  });
});

describe('who is told which field stopped an outcome', () => {
  it('only a person who may read it', async () => {
    const object = 'crm_invoice';
    const id = await record(object);
    await withoutDoor(() => approved('one_step', object, id, 500));
    await approved('one_step_keep', object, id, 900, null);
    notices.length = 0;
    const readable: Record<string, string[]> = { owner: ['id', 'name'], ann: ['id', 'name', 'amount'] };
    svc.attachFieldVisibility({
      getReadableFields: async (_object, context: any) => readable[context.userId],
      getQueryableFields: async (_object, context: any) => readable[context.userId],
    });
    try { await recall(await requestOf(id, 'pending')); } finally { svc.attachFieldVisibility(undefined); }
    const told = Object.fromEntries(notices.filter((n) => n.topic === 'approval.abandoned').map((n) => [n.audience.join(), JSON.stringify(n.payload)]));
    expect(Object.keys(told).sort()).toEqual(['ann', 'owner']);
    expect(told.ann).toContain('Amount');
    expect(told.owner).not.toContain('Amount');
    expect(told.owner).toContain('may hold a change that was not approved');
  });
});

describe.each(['crm_invoice', 'crm_invoice_plain'])('an approval on %s abandoned beside a newer one', (object) => {
  it('leaves the record to it, and says so', async () => {
    const id = await record(object);
    await withoutDoor(() => approved('two_steps', object, id, 500));
    await approved('one_step', object, id, 900, null);
    const before = await recordOf(object, id);
    const [older, newer] = await requestsOn(id);
    notices.length = 0;

    await (svc as any).judgeApprovalAfterDoor(older, 'the test');

    expect(await recordOf(object, id)).toEqual(before);
    expect(await marks(id)).toEqual([false, false]);
    const told = JSON.stringify(notices.find((n) => n.topic === 'approval.abandoned'));
    expect(told).toContain('its status was left to that one');
    expect(told).not.toContain('Submit it again');

    await svc.decide(newer.id, { decision: 'approve', actorId: 'ann' }, as('ann'));
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 900 });
    expect(await edit(object, id, 950)).toBe('refused');
  });

  it.each([['before', true], ['after', false]])('leaves nothing on the record where the newer one is recalled %s it is judged', async (_when, recalledFirst) => {
    const id = await record(object);
    await withoutDoor(() => approved('two_steps', object, id, 500));
    await approved('one_step', object, id, 900, null);
    if (!recalledFirst) await (svc as any).judgeApprovalAfterDoor((await requestsOn(id))[0], 'the test');

    await recall(await requestOf(id, 'pending'));

    const after = await recordOf(object, id);
    expect(after.amount).toBe(100);
    expect(after.approval_status).toBe(object === 'crm_invoice' ? 'recalled' : 'draft');
    expect(await marks(id)).toEqual([false, false]);
  });
});

describe.each(['crm_memo', 'crm_memo_plain'])('on %s, which closes on nothing', (object) => {
  const abandonedValue = object === 'crm_memo' ? 'recalled' : 'draft';

  it.each([['the newer one', true], ['the older one', false]])('two approvals recalled, %s first: the status does not stay with either', async (_which, newerFirst) => {
    const id = await record(object);
    await approved('revisable', object, id, 500, null);
    const older = await requestOf(id, 'pending');
    await sendBack(older);
    await approved('one_step', object, id, 900, null);
    const newer = await requestOf(id, 'pending');

    for (const request of newerFirst ? [newer, older] : [older, newer]) await recall(request);

    expect(await recordOf(object, id)).toMatchObject({ approval_status: abandonedValue, amount: 100 });
  });

  it.each(([['approve', 'approved'], ['reject', 'rejected']] as const).flatMap(([decision, status]) => [[status, decision, true], [status, decision, false]] as const))('an approval that was %s between two others keeps its status once both are recalled (%s, the older first: %s)', async (status, decision, olderFirst) => {
    const id = await record(object);
    await approved('revisable', object, id, 500, null);
    const older = await requestOf(id, 'pending');
    await sendBack(older);
    await approved('one_step', object, id, 900, decision);
    await approved('one_step', object, id, 1300, null);
    const newer = await requestOf(id, 'pending');

    for (const request of olderFirst ? [older, newer] : [newer, older]) await recall(request);

    expect((await recordOf(object, id)).approval_status).toBe(object === 'crm_memo' ? 'recalled' : status);
  });

  it('the newest of three is recalled after the oldest: the status is the one of the approval still sent back', async () => {
    const id = await record(object);
    const sentBack: any[] = [];
    for (const amount of [500, 900]) {
      await approved('revisable', object, id, amount, null);
      sentBack.push(await requestOf(id, 'pending'));
      await sendBack(sentBack.at(-1));
    }
    await approved('one_step', object, id, 1300, null);
    await recall(sentBack[0]);

    await recall(await requestOf(id, 'pending'));

    expect((await recordOf(object, id)).approval_status).toBe(object === 'crm_memo' ? 'recalled' : 'returned');
  });

  it('a step refused after a newer approval was recalled: the approved status of its first step does not stay', async () => {
    const id = await record(object);
    await approved('two_steps', object, id, 500);
    await approved('one_step', object, id, 900, null);
    await recall(await requestOf(id, 'pending'));
    const [older] = await requestsOn(id);

    expect(await svc.abandonAtRefusedStep({ runId: older.flow_run_id, nodeId: 'second', object, recordId: id, runStatus: 'failed' })).toBe('abandoned');

    expect(await recordOf(object, id)).toMatchObject({ approval_status: abandonedValue, amount: 100 });
  });

  it('an approval is approved while a newer one is sent back, and that one is then recalled', async () => {
    const id = await record(object);
    await approved('two_waiting', object, id, 500);
    const [first] = await requestsOn(id);
    await approved('revisable', object, id, 900, null);
    const newer = await requestOf(id, 'pending');
    await sendBack(newer);
    await automation.resume(first.flow_run_id, {} as any);
    const second = await requestOf(id, 'pending');
    await svc.decide(second.id, { decision: 'approve', actorId: 'ann' }, as('ann'));
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 900 });

    await recall(newer);

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 900 });
  });

  it('a newer approval recalled after an older one was approved: the values are the approved ones', async () => {
    const id = await record(object);
    await approved('one_step', object, id, 500);
    await approved('one_step', object, id, 900, null);

    await recall(await requestOf(id, 'pending'));

    // The field shows the newest request, or what it held as that one was submitted.
    expect(await recordOf(object, id)).toMatchObject({ approval_status: object === 'crm_memo' ? 'recalled' : 'approved', amount: 500 });
  });

  it.each([['open', null, 'the record', 900], ['approved', 'approve', 'its status', 900]] as const)('a step refused beside a newer approval that is %s: its line says what was left to that one', async (_state, decision, what, amount) => {
    const id = await record(object);
    await approved('two_steps', object, id, 500);
    await approved('one_step', object, id, 900, decision);
    const [older] = await requestsOn(id);

    await svc.abandonAtRefusedStep({ runId: older.flow_run_id, nodeId: 'second', object, recordId: id, runStatus: 'failed' });

    expect(await recordOf(object, id)).toMatchObject({ approval_status: decision ? 'approved' : 'pending', amount });
    expect(await lastLine(older.id)).toContain(`the approval was abandoned and ${what} left to the approval opened on it since`);
  });
});

describe('an approval does not open a further request once a newer approval was decided on the record', () => {
  const object = 'crm_invoice';
  const DECISIONS = [['approve', 'approved'], ['reject', 'rejected']] as const;
  let administrators: unknown;
  beforeAll(() => {
    administrators = (svc as any).holders.organizationAdministrators;
    (svc as any).holders.organizationAdministrators = async () => ({ ids: ['boss'] });
  });
  afterAll(() => { (svc as any).holders.organizationAdministrators = administrators; });
  const resubmit = (request: any) => svc.resubmit(request.id, { actorId: 'owner' } as any, as('owner'));
  const approve = async (id: string) => svc.decide((await requestOf(id, 'pending')).id, { decision: 'approve', actorId: 'ann' }, as('ann'));
  /** The next `times` reads of the status of a record of `on` fail. Answers how to end that earlier. */
  function failReads(on: string, times = Number.POSITIVE_INFINITY): () => void {
    const engine = (svc as any).engine;
    const find = engine.find;
    const restore = () => { engine.find = find; };
    engine.find = async (name: string, query: any) => {
      if (name !== on || !query?.fields?.includes('approval_status')) return find.call(engine, name, query);
      if (--times <= 0) restore();
      throw new Error('the store did not answer');
    };
    return restore;
  }
  /** Run `fn`, and leave what it stops to the reconciler: the first `count` approvals on the record are judged by no door. */
  async function withoutDoorOf<T>(fn: () => Promise<T>, count = 1): Promise<T> {
    const judge = (svc as any).judgeApproval;
    (svc as any).judgeApproval = async (request: any, ...rest: unknown[]) =>
      ((await requestsOn(String(request.record_id))).slice(0, count).some((r) => String(r.id) === String(request.id)) ? 'undetermined' : judge.call(svc, request, ...rest));
    try { return await fn(); } finally { (svc as any).judgeApproval = judge; }
  }
  async function unreadable<T>(on: string, act: () => Promise<T>): Promise<T> {
    const restore = failReads(on);
    try { return await act(); } finally { restore(); }
  }
  /** What `act` is refused with. */
  const refusalOf = async (act: Promise<unknown>) => act.then(() => undefined, (err) => err);
  const statuses = async (id: string) => (await requestsOn(id)).map((r) => r.status);
  const linesOf = async (request: string) =>
    (await ql.find('sys_approval_action', { where: { request_id: request }, context: SYS }) as any[]).map((a) => String(a.comment ?? ''));
  /** The put-backs on the timeline of `request`. */
  const putBacks = async (request: string) => ql.find('sys_approval_action', { where: { request_id: request, action: 'restore' }, context: SYS }) as Promise<any[]>;
  const toldOf = (request: string) => notices.filter((n) => n.dedupKey === `approval-abandoned-${request}`);
  const runStatus = async (runId: string) => (await automation.getRun(runId))?.status;
  /** An approval sent back at 500, and a newer one at 900 decided since. */
  async function sentBackBeside(on: string, decision: 'approve' | 'reject' | null, newer = 'one_step'): Promise<{ id: string; older: any }> {
    const id = await record(on);
    await approved('revisable', on, id, 500, null);
    await sendBack(await requestOf(id, 'pending'));
    await approved(newer, on, id, 900, decision);
    return { id, older: (await requestsOn(id))[0] };
  }
  /** An approval whose second step is reached once `between` ran. */
  async function betweenSteps(on: string, id: string, between: () => Promise<void>, name = 'slow_between'): Promise<any> {
    await approved(name, on, id, 500, null);
    const first = await requestOf(id, 'pending');
    // A later request opens at a later instant.
    meanwhile = async () => { meanwhile = async () => undefined; await new Promise((r) => setTimeout(r, 3)); await between(); };
    try {
      await svc.decide(first.id, { decision: 'approve', actorId: 'ann' }, as('ann'));
    } finally { meanwhile = async () => undefined; }
    return (await requestsOn(id))[0];
  }

  describe('a resubmission', () => {
    it.each(DECISIONS)('is refused where the newer approval was decided with %s, and writes nothing', async (decision, status) => {
      const { id, older } = await sentBackBeside(object, decision);
      const before = await recordOf(object, id);
      expect(before.approval_status).toBe(status);

      const refusal = await refusalOf(resubmit(older));

      expect(refusal?.message).toMatch(/^INVALID_STATE: a newer approval was decided on /);
      expect(refusal.userMessage).toBe('A newer approval was decided on this record, so this request cannot be submitted again. You can recall it.');
      expect(await recordOf(object, id)).toEqual(before);
      expect(await statuses(id)).toEqual(['returned', status]);
      expect((await requestsOn(id))[0]).toEqual(older);
    });

    // What no approval approved goes back where the last approval that is open ends (ADR-0019 R8), as beside any newer approval.
    it.each([['approve', 'approved', 900], ['reject', 'rejected', 100]] as const)('that was refused leaves a request that can be recalled, and the status stays with the newer approval: %s', async (decision, status, values) => {
      const { id, older } = await sentBackBeside(object, decision);
      await refusalOf(resubmit(older));

      await recall(older);

      expect(await recordOf(object, id)).toMatchObject({ approval_status: status, amount: values });
      expect(await statuses(id)).toEqual(['recalled', status]);
      expect(await marks(id)).not.toContain(true);
      expect(await edit(object, id, 1300)).toBe('refused');
      expect(await runStatus(older.flow_run_id)).toBe('cancelled');
    });

    it.each([
      ['closes on no value', 'crm_memo', 'approve'],
      ['closes on `approved` alone and the newer approval was rejected', 'crm_order', 'reject'],
      ['closes on `rejected` alone and the newer approval was approved', 'crm_claim', 'approve'],
      ['closes on neither decision and the newer approval was approved', 'crm_payment', 'approve'],
      ['closes on neither decision and the newer approval was rejected', 'crm_payment', 'reject'],
    ] as const)('is taken where the object %s', async (_what, on, decision) => {
      const { id, older } = await sentBackBeside(on, decision);

      await resubmit(older);

      expect(await statuses(id)).toEqual(['returned', decision === 'approve' ? 'approved' : 'rejected', 'pending']);
      expect(await recordOf(on, id)).toMatchObject({ approval_status: 'pending' });
    });

    it('is refused where the object closes on `rejected` alone and the newer approval was rejected, and the request can be recalled', async () => {
      const { id, older } = await sentBackBeside('crm_claim', 'reject');
      const before = await recordOf('crm_claim', id);

      expect((await refusalOf(resubmit(older)))?.message).toMatch(/^INVALID_STATE: a newer approval was decided on /);

      expect(await recordOf('crm_claim', id)).toEqual(before);
      expect(await statuses(id)).toEqual(['returned', 'rejected']);
      await recall(older);
      expect(await recordOf('crm_claim', id)).toMatchObject({ approval_status: 'rejected', amount: 100 });
      expect(await statuses(id)).toEqual(['recalled', 'rejected']);
    });

    it('is taken where the object closes on `rejected` alone and the record was moved to an open value since', async () => {
      const { id, older } = await sentBackBeside('crm_claim', 'reject');
      await ql.update('crm_claim', { id, approval_status: 'draft' }, { context: SYS });

      expect(await refusalOf(resubmit(older))).toBeUndefined();
      expect((await recordOf('crm_claim', id)).approval_status).toBe('pending');
    });

    it('is taken where the object closes on neither decision, on a record that reads a closed value', async () => {
      const { id, older } = await sentBackBeside('crm_payment', 'approve');
      await ql.update('crm_payment', { id, approval_status: 'paid' }, { context: SYS });

      expect(await refusalOf(resubmit(older))).toBeUndefined();
    });

    it.each([['approved', 'draft', 'open'], ['paid', 'paid', 'closed']] as const)('beside an approval that was approved goes by what the field reads now (%s to %s: %s)', async (_from, value, state) => {
      const { id, older } = await sentBackBeside('crm_bill', 'approve');
      await ql.update('crm_bill', { id, approval_status: value }, { context: SYS });

      const refusal = await refusalOf(resubmit(older));

      expect(refusal === undefined).toBe(state === 'open');
      expect((await recordOf('crm_bill', id)).approval_status).toBe(state === 'open' ? 'pending' : 'paid');
    });

    it('is taken beside a newer approval that was recalled, on a record that reads a closed value', async () => {
      const { id, older } = await sentBackBeside('crm_bill', null);
      await recall(await requestOf(id, 'pending'));
      await ql.update('crm_bill', { id, approval_status: 'paid' }, { context: SYS });

      expect(await refusalOf(resubmit(older))).toBeUndefined();
    });

    it('is taken beside a newer approval that stopped between two steps', async () => {
      const { id, older } = await sentBackBeside('crm_bill', 'approve', 'two_steps');
      expect(await lastLine((await requestsOn(id))[1].id)).toContain('The approval did not go on');
      await ql.update('crm_bill', { id, approval_status: 'paid' }, { context: SYS });

      expect(await refusalOf(resubmit(older))).toBeUndefined();
    });

    it('is taken beside a newer approval that ended in a decision the object does not close on', async () => {
      const { id, older } = await sentBackBeside('crm_order', 'reject');
      await ql.update('crm_order', { id, approval_status: 'approved' }, { context: SYS });

      expect(await refusalOf(resubmit(older))).toBeUndefined();
    });

    it('is taken beside a newer approval on another status field', async () => {
      const { id, older } = await sentBackBeside('crm_bill', 'approve', 'one_step_other_field');
      await ql.update('crm_bill', { id, approval_status: 'paid' }, { context: SYS });

      expect(await refusalOf(resubmit(older))).toBeUndefined();
    });

    it('of a newer approval is taken beside one that started earlier and was decided on a later request', async () => {
      const id = await record('crm_bill');
      await approved('revisable', 'crm_bill', id, 500, null);
      const earlier = await requestOf(id, 'pending');
      await sendBack(earlier);
      await approved('revisable', 'crm_bill', id, 900, null);
      const newer = await requestOf(id, 'pending');
      await sendBack(newer);
      await resubmit(earlier);
      await approve(id);
      for (const r of await requestsOn(id)) if (r.unjudged_since != null) await ql.update('sys_approval_request', { id: r.id, unjudged_since: null }, { context: SYS });
      await ql.update('crm_bill', { id, approval_status: 'approved' }, { context: SYS });

      expect(await refusalOf(resubmit(newer))).toBeUndefined();
    });

    it('is taken where its own approval alone was decided on the record', async () => {
      const id = await record('crm_bill');
      await approved('two_revisable', 'crm_bill', id, 500);
      const second = await requestOf(id, 'pending');
      await sendBack(second);
      await ql.update('crm_bill', { id, approval_status: 'paid' }, { context: SYS });

      expect(await refusalOf(resubmit(second))).toBeUndefined();
    });

    it('is refused where what stands beside it cannot be read, and is taken once it can', async () => {
      const id = await record('crm_bill');
      await approved('revisable', 'crm_bill', id, 500, null);
      await sendBack(await requestOf(id, 'pending'));
      const [older] = await requestsOn(id);

      const refusal = await unreadable('crm_bill', () => refusalOf(resubmit(older)));

      expect(refusal?.message).toContain('the store did not answer');
      expect((await requestsOn(id))[0]).toEqual(older);
      expect(await refusalOf(resubmit(older))).toBeUndefined();
    });

    it('that failed is not made again once a newer approval was decided', async () => {
      const id = await record(object);
      await approved('fails_on_resubmit', object, id, 500, null);
      await sendBack(await requestOf(id, 'pending'));
      const [older] = await requestsOn(id);
      expect((await refusalOf(resubmit(older)))?.message).toContain('stranded');
      await approved('one_step', object, id, 900);
      await automation.restoreConsumedSuspension(older.flow_run_id);

      const refusal = await refusalOf(svc.continueRestoredRun(older.id));

      expect(refusal?.message).toMatch(/^INVALID_STATE: a newer approval was decided on /);
      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 900 });
      expect(await statuses(id)).toEqual(['returned', 'approved']);
    });

    it.each([['approve', 'approved', 900], ['reject', 'rejected', 100]] as const)('that was taken before the newer approval was decided (%s) opens no request, and its request is closed', async (decision, status, values) => {
      const id = await record(object);
      await approved('slow_on_resubmit', object, id, 500, null);
      await sendBack(await requestOf(id, 'pending'));
      const [older] = await requestsOn(id);
      meanwhile = async () => { meanwhile = async () => undefined; await approved('one_step', object, id, 900, decision); };

      const answer = await resubmit(older);

      expect(answer.request.status).toBe('recalled');
      expect(await recordOf(object, id)).toMatchObject({ approval_status: status, amount: values });
      expect(await statuses(id)).toEqual(['recalled', status]);
      expect((await linesOf(older.id)).filter((line) => line.includes('a newer approval was decided on the record'))).toHaveLength(1);
      expect(toldOf(older.id)).toHaveLength(1);
      expect(await runStatus(older.flow_run_id)).toBe('cancelled');
      expect(await marks(id)).not.toContain(true);
    });
  });

  describe('a later step', () => {
    const newerDecided = (id: string, decision: 'approve' | 'reject' = 'approve', on = object) => () => approved('one_step', on, id, 900, decision);

    // What no approval approved goes back, as where any approval ends without approving (ADR-0019 R1, R8).
    it.each([['approve', 'approved', 900], ['reject', 'rejected', 100]] as const)('opens no request where the newer approval was decided with %s: the run is cancelled, and its request says why', async (decision, status, values) => {
      const id = await record(object);
      passed.length = 0;

      const first = await betweenSteps(object, id, newerDecided(id, decision));

      expect(await recordOf(object, id)).toMatchObject({ approval_status: status, amount: values });
      expect(await putBacks(first.id)).toHaveLength(decision === 'reject' ? 1 : 0);
      expect(await statuses(id)).toEqual(['approved', status]);
      expect(await runStatus(first.flow_run_id)).toBe('cancelled');
      const lines = (await linesOf(first.id)).filter((line) => line.includes('a newer approval was decided on the record'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('The status of the record was left as it is. What the flow already did stays done.');
      expect(toldOf(first.id)).toHaveLength(1);
      expect([...toldOf(first.id)[0].audience].sort()).toEqual(['boss', 'owner']);
      expect(await marks(id)).not.toContain(true);
      expect(passed).toEqual([]);

      expect(await judged()).toEqual({});
      expect(toldOf(first.id)).toHaveLength(1);
      expect(await putBacks(first.id)).toHaveLength(decision === 'reject' ? 1 : 0);
    });

    it.each([[false, 'completed', ['after null']], [true, 'cancelled', []]] as const)('that would pass by itself is a step: beside a newer approval (%s) its run is %s', async (beside, status, after) => {
      const id = await record(object);
      passed.length = 0;

      const first = await betweenSteps(object, id, beside ? newerDecided(id) : async () => undefined, 'slow_before_passing');

      expect(await runStatus(first.flow_run_id)).toBe(status);
      expect(passed).toEqual(after);
      expect(await statuses(id)).toEqual(beside ? ['approved', 'approved'] : ['approved']);
    });

    it('leaves the values to another approval that is still open, and they go back where that one ends', async () => {
      const id = await record(object);

      const first = await betweenSteps(object, id, async () => { await newerDecided(id, 'reject')(); await approved('one_step_no_field', object, id, 1200, null); });

      expect(await runStatus(first.flow_run_id)).toBe('cancelled');
      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'rejected', amount: 1200 });
      await svc.decide((await requestOf(id, 'pending')).id, { decision: 'reject', actorId: 'ann', comment: 'no' }, as('ann'));
      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'rejected', amount: 100 });
    });

    it('leaves the values to an approval that opened after the stop and before the put-back, and they go back where that one ends', async () => {
      const id = await record(object);
      await withoutDoorOf(() => betweenSteps(object, id, newerDecided(id, 'reject')));
      await approved('one_step_no_field', object, id, 1200, null);

      expect(await judged()).toEqual({ abandoned: 1 });

      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'rejected', amount: 1200 });
      await svc.decide((await requestOf(id, 'pending')).id, { decision: 'reject', actorId: 'ann', comment: 'no' }, as('ann'));
      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'rejected', amount: 100 });
    });

    it('keeps a value that somebody else has written since', async () => {
      const id = await record(object);

      const first = await betweenSteps(object, id, async () => { await newerDecided(id, 'reject')(); await ql.update(object, { id, amount: 700 }, { context: SYS }); });

      expect(await runStatus(first.flow_run_id)).toBe('cancelled');
      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'rejected', amount: 700 });
      expect(await marks(id)).not.toContain(true);
    });

    it('puts the values back once, where the process stopped after that', async () => {
      const id = await record(object);
      const first = await withoutDoorOf(() => betweenSteps(object, id, newerDecided(id, 'reject')));
      const { runs } = svc as any;
      const cancel = runs.cancelRunsOfVoidedRequest;
      runs.cancelRunsOfVoidedRequest = async () => { throw new Error('the process stopped'); };
      try { await svc.reconcileMarkedApprovals(); } finally { runs.cancelRunsOfVoidedRequest = cancel; }
      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'rejected', amount: 100 });
      expect(await marks(id)).toEqual([true, false]);
      await ql.update(object, { id, amount: 500 }, { context: SYS });

      expect(await judged()).toEqual({ abandoned: 1 });

      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'rejected', amount: 500 });
      expect(await putBacks(first.id)).toHaveLength(1);
      expect(await runStatus(first.flow_run_id)).toBe('cancelled');
    });

    it('is put back before an older outcome on another status field is judged', async () => {
      const id = await record('crm_bill');
      await withoutDoor(() => approved('one_step_other_field', 'crm_bill', id, 300));
      await withoutDoorOf(() => betweenSteps('crm_bill', id, newerDecided(id, 'reject', 'crm_bill')), 2);
      const [oldest, stopped] = await requestsOn(id);
      expect(await recordOf('crm_bill', id)).toMatchObject({ approval_status: 'rejected', other_status: 'pending', amount: 500 });

      expect(await (svc as any).judgeApproval(oldest, 'a door')).toBe('in_progress');
      await (svc as any).judgeApprovalAfterDoor(stopped, 'a door');

      expect(await recordOf('crm_bill', id)).toMatchObject({ approval_status: 'rejected', other_status: 'approved', amount: 300 });
    });

    it('that is refused does not go on along a `fault` edge', async () => {
      const id = await record(object);
      passed.length = 0;

      const first = await betweenSteps(object, id, newerDecided(id), 'slow_between_fault');

      expect(passed).toEqual([]);
      expect(await runStatus(first.flow_run_id)).toBe('cancelled');
      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 900 });
    });

    it.each([
      ['the object closes on no value', 'crm_memo', 'approve'],
      ['the object closes on `approved` alone and the newer approval was rejected', 'crm_order', 'reject'],
      ['the object closes on `rejected` alone and the newer approval was approved', 'crm_claim', 'approve'],
      ['the object closes on neither decision and the newer approval was approved', 'crm_payment', 'approve'],
      ['the object closes on neither decision and the newer approval was rejected', 'crm_payment', 'reject'],
    ] as const)('opens its request where %s', async (_what, on, decision) => {
      const id = await record(on);

      await betweenSteps(on, id, newerDecided(id, decision, on));

      expect((await statuses(id)).at(-1)).toBe('pending');
      expect((await recordOf(on, id)).approval_status).toBe('pending');
    });

    it('opens no request where the object closes on `rejected` alone and the newer approval was rejected', async () => {
      const id = await record('crm_claim');

      const first = await betweenSteps('crm_claim', id, newerDecided(id, 'reject', 'crm_claim'));

      expect(await statuses(id)).toEqual(['approved', 'rejected']);
      expect(await runStatus(first.flow_run_id)).toBe('cancelled');
      expect(await recordOf('crm_claim', id)).toMatchObject({ approval_status: 'rejected', amount: 100 });
      expect((await linesOf(first.id)).filter((line) => line.includes('a newer approval was decided on the record'))).toHaveLength(1);
      expect(toldOf(first.id)).toHaveLength(1);
      expect(await marks(id)).not.toContain(true);
    });

    it('opens its request where the object closes on `rejected` alone and the record was moved to an open value since', async () => {
      const id = await record('crm_claim');

      await betweenSteps('crm_claim', id, async () => {
        await newerDecided(id, 'reject', 'crm_claim')();
        await ql.update('crm_claim', { id, approval_status: 'draft' }, { context: SYS });
      });

      expect(await statuses(id)).toEqual(['approved', 'rejected', 'pending']);
      expect((await recordOf('crm_claim', id)).approval_status).toBe('pending');
    });

    it('is stopped by the reconciler where no door follows it, once', async () => {
      const id = await record(object);
      const first = await withoutDoorOf(() => betweenSteps(object, id, newerDecided(id)));
      expect(await statuses(id)).toEqual(['approved', 'approved']);
      expect(await runStatus(first.flow_run_id)).toBe('paused');
      expect(await marks(id)).toEqual([true, false]);
      await Promise.all([judged(), judged()]);

      expect(await runStatus(first.flow_run_id)).toBe('cancelled');
      expect(await marks(id)).toEqual([false, false]);
      expect((await linesOf(first.id)).filter((line) => line.includes('a newer approval was decided on the record'))).toHaveLength(1);
      expect(new Set(toldOf(first.id).map((n) => n.dedupKey)).size).toBe(1);
      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 900 });
    });

    it.each([
      ['within the age bound', 0, 'in_progress'], ['past it', 2 * RECONCILER_AGE_BOUND_MS, 'abandoned'],
      ['within the age bound, on a request with an older note', 0, 'in_progress'],
    ] as const)('whose run never came to its pause is judged %s (%s ms): %s', async (when, later, answer) => {
      const id = await record(object);
      const first = await withoutDoorOf(() => betweenSteps(object, id, newerDecided(id)));
      if (when.endsWith('older note')) {
        const snapshot = JSON.parse(first.node_config_json);
        snapshot.__abandoned.at = new Date(Date.now() - 2 * RECONCILER_AGE_BOUND_MS).toISOString();
        await ql.update('sys_approval_request', { id: first.id, node_config_json: JSON.stringify(snapshot) }, { context: SYS });
      }
      const [suspensionOf, getRun, clock] = [automation.suspensionOf, automation.getRun, (svc as any).clock];
      (automation as any).suspensionOf = async (run: string) => (run === first.flow_run_id ? undefined : suspensionOf.call(automation, run));
      (automation as any).getRun = async (run: string, options?: any) => (run === first.flow_run_id ? { status: 'running' } : getRun.call(automation, run, options));
      (svc as any).clock = { now: () => new Date(Date.now() + later) };
      try {
        expect(await judged()).toEqual({ [answer]: 1 });
      } finally { Object.assign(automation as any, { suspensionOf, getRun }); (svc as any).clock = clock; }

      expect(await marks(id)).toEqual([answer === 'in_progress', false]);
      if (answer === 'in_progress') expect(await judged()).toEqual({ abandoned: 1 });
      expect(await runStatus(first.flow_run_id)).toBe('cancelled');
      expect(toldOf(first.id)).toHaveLength(1);
    });

    it('of a record that was deleted since still ends its run', async () => {
      const id = await record(object);
      const first = await withoutDoorOf(() => betweenSteps(object, id, newerDecided(id)));
      await ql.delete(object, { where: { id }, context: SYS } as any);

      await svc.reconcileMarkedApprovals();

      expect(await putBacks(first.id)).toEqual([]);
      expect(notices.filter((n) => n.dedupKey === `approval-restore-refused-${first.id}`)).toEqual([]);
      expect(toldOf(first.id)).toHaveLength(1);
      expect(await runStatus(first.flow_run_id)).toBe('cancelled');
      expect(await marks(id)).toEqual([false, false]);
    });

    it('in a `subflow` cancels the run that waits on it as well', async () => {
      const id = await record(object);
      passed.length = 0;

      const first = await betweenSteps(object, id, newerDecided(id), 'calls_slow_between');

      expect(first.root_run_id).not.toBe(first.flow_run_id);
      expect(await runStatus(first.flow_run_id)).toBe('cancelled');
      expect(await runStatus(first.root_run_id)).toBe('cancelled');
      expect(passed).toEqual([]);
      expect(await marks(id)).not.toContain(true);
    });

    it('of an item of a batch leaves the item cancelled, and the batch goes on', async () => {
      const [one, two] = [await record(object), await record(object)];
      passed.length = 0;
      const batch = await automation.execute('batch_slow_between', {
        userId: 'owner', params: { items: [await recordOf(object, one), await recordOf(object, two)] },
      } as any) as any;
      meanwhile = async () => { meanwhile = async () => undefined; await new Promise((r) => setTimeout(r, 3)); await newerDecided(one)(); };
      await approve(one);

      const [item] = await requestsOn(one);
      expect(await runStatus(item.flow_run_id)).toBe('cancelled');
      expect(await statuses(one)).toEqual(['approved', 'approved']);
      expect(await statuses(two)).toEqual(['pending']);
      await approve(two);
      await approve(two);
      expect(await runStatus(batch.runId)).toBe('completed');
      const after = passed.filter((line) => line.startsWith('after ['));
      expect(after).toHaveLength(1);
      expect(after[0]).toContain(`"$status":"cancelled","$itemRunId":"${item.flow_run_id}"`);
    });

    it('of an item of a batch that a delegated decision moved there wakes the batch bounded as that delegation', async () => {
      const [one, two] = [await record(object), await record(object)];
      await automation.execute('batch_slow_between', {
        userId: 'ann', params: { items: [await recordOf(object, one), await recordOf(object, two)] },
      } as any);
      meanwhile = async () => { meanwhile = async () => undefined; await new Promise((r) => setTimeout(r, 3)); await newerDecided(one)(); };
      const resume = automation.resume;
      const wakes: any[] = [];
      (automation as any).resume = async (run: string, signal: any) => {
        if (String(signal?.correlation ?? '').startsWith('map:')) wakes.push(signal);
        return resume.call(automation, run, signal);
      };
      const agent = { ...as('ann'), principalKind: 'agent', onBehalfOf: { userId: 'ann' }, performedBy: { clientId: 'client' }, permissions: ['scope_ceiling'] };
      try {
        await svc.decide((await requestOf(one, 'pending')).id, { decision: 'approve', actorId: 'ann' }, agent);
      } finally { (automation as any).resume = resume; }

      expect(wakes).toHaveLength(1);
      expect(wakes[0]).toMatchObject({ resumedBy: 'ann', onBehalfOf: { userId: 'ann' }, performedBy: { clientId: 'client' }, permissions: ['scope_ceiling'] });
      expect(await statuses(two)).toEqual(['pending']);
    });

    it.each([['the door of the decision, with its session', 'decider'], ['the reconciler, with none', undefined]] as const)(
      'of an item of a batch wakes the batch from %s, in nobody\'s language', async (_from, session) => {
        const [one, two] = [await record(object), await record(object)];
        await automation.execute('batch_slow_between', {
          userId: 'ann', params: { items: [await recordOf(object, one), await recordOf(object, two)] },
        } as any);
        meanwhile = async () => { meanwhile = async () => undefined; await new Promise((r) => setTimeout(r, 3)); await newerDecided(one)(); };
        const request = await requestOf(one, 'pending');
        const caller = { ...as('ann'), [Symbol.for('objectstack.core.admittedSession')]: { sessionId: 'decider', userId: 'ann' }, locale: 'zh-CN' };
        const decided = async () => { await svc.decide(request.id, { decision: 'approve', actorId: 'ann' }, caller); };
        const resume = vi.spyOn(automation, 'resume');
        try {
          if (session) await decided();
          else { await withoutDoorOf(decided); await svc.reconcileMarkedApprovals(); }
          const wakes = resume.mock.calls.filter(([, signal]) => String(signal?.correlation ?? '').startsWith('map:'));
          expect(wakes.map(([, signal]) => [admittedSessionOf(signal)?.sessionId, signal?.locale])).toEqual([[session, undefined]]);
        } finally { resume.mockRestore(); }
        expect(JSON.stringify(await requestsOn(one))).not.toContain('decider');
        expect(await statuses(two)).toEqual(['pending']);
      });

    it('opens no request where what stands beside it cannot be read, and the flow does not go on', async () => {
      const id = await record(object);
      passed.length = 0;
      let restore = () => undefined as void;

      const refusal = await refusalOf(betweenSteps(object, id, async () => { await newerDecided(id)(); restore = failReads(object); }, 'slow_between_fault').finally(() => restore()));

      expect(refusal?.message).toContain('the store did not answer');
      const [first] = await requestsOn(id);
      expect(await statuses(id)).toEqual(['approved', 'approved']);
      expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount: 900 });
      expect(await runStatus(first.flow_run_id)).toBe('failed');
      expect(passed).toEqual([]);
    });

    it('opens its request where one read fails and the next one answers', async () => {
      const id = await record(object);

      await betweenSteps(object, id, async () => { failReads(object, 1); });

      expect(await statuses(id)).toEqual(['approved', 'pending']);
    });
  });

  it('a first request opens on a record that a decided approval has closed', async () => {
    const id = await record(object);
    await approved('one_step', object, id, 500);

    await approved('one_step', object, id, 900, null);

    expect(await statuses(id)).toEqual(['approved', 'pending']);
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'pending' });
  });
});
