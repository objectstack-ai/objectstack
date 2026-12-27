// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * App automation is held from the decision of an approval until its outcome.
 *
 * On an object that declares `closedStates`, from an approver's decision until
 * the outcome of the approval is on the record, a write to the record or to one
 * of its `master_detail` lines by app automation outside that approval is
 * refused at the write: a flow that runs as the system, a hook or an action
 * body that is elevated, a scheduled job. The approval's own runs pass, and so
 * do the platform's own system writes. The hold ends with the outcome write
 * itself, so what that write sets off is not refused.
 *
 * Each passage is observed from inside it: the node `slow` of the approval's
 * flow runs the write under test while the outcome is still to land.
 *
 * The real kernel, engine, automation service, approval nodes and lock hooks,
 * over driver-sql on better-sqlite3 `:memory:`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appAuthoredSystemContext, ObjectKernel } from '@objectstack/core';
import { bindHooksToEngine, ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import { RECYCLE_BIN_ENTRY_FIELDS } from '@objectstack/spec/data';
import { ApprovalService } from './approval-service.js';
import { runsBehind } from './app-automation-hold.js';
import { registerApprovalNode } from './approval-node.js';
import { bindApprovalLockHook, bindDetailRowLockHook } from './lifecycle-hooks.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { SysApprovalToken } from './sys-approval-token.object.js';

const ORG = 'org_default';
const APP = 'com.example.invoices';
const SYS = { isSystem: true, tenantId: ORG } as const;
const as = (userId: string, more: Record<string, unknown> = {}) => ({ userId, tenantId: ORG, positions: [], permissions: [], ...more }) as any;
const text = (name: string) => ({ name, type: 'text' as const });

const NOT_TENANTED = { enabled: false };
const DIRECTORY = [
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_user', label: 'User', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, email: text('email') } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_member', label: 'Member', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), organization_id: text('organization_id'), role: text('role') } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: text('name'), slug: text('slug') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_position', label: 'User Position', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), position: text('position'), organization_id: text('organization_id') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_permission_set', label: 'User Permission Set', tenancy: NOT_TENANTED, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), permission_set: text('permission_set'), organization_id: text('organization_id') } } },
] as const;

const number = (name: string) => ({ name, label: name, type: 'number' as const });
const sumOf = (name: string, object: string, field: string) =>
  ({ name, label: name, type: 'summary' as const, summaryOperations: { object, field, function: 'sum' } });
const status = {
  name: 'approval_status', type: 'select' as const, defaultValue: 'draft',
  options: ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'].map((value) => ({ label: value, value })),
};
const invoiceFields = {
  name: text('name'), note: text('note'), approval_status: status, second_status: { ...status, name: 'second_status' }, review_status: { ...status, name: 'review_status' },
  total: sumOf('total', 'crm_line', 'price'), hours: sumOf('hours', 'crm_timesheet', 'hours'),
  customer: { name: 'customer', type: 'lookup' as const, reference: 'crm_customer' },
};
/** Closes on the outcome of an approval on its first or its second status field, not on its third. */
const INVOICE = { name: 'crm_invoice', label: 'Invoice', fields: invoiceFields, closedStates: { approval_status: ['approved', 'rejected'], second_status: ['approved', 'rejected'] } };
/** Declares no closed state. */
const MEMO = { name: 'crm_memo', label: 'Memo', fields: { name: text('name'), note: text('note'), approval_status: status } };
/** Closes on a field that no approval writes. */
const ORDER = {
  name: 'crm_order', label: 'Order', closedStates: { state: ['paid'] },
  fields: { ...MEMO.fields, state: { name: 'state', type: 'select' as const, defaultValue: 'open', options: ['open', 'paid'].map((value) => ({ label: value, value })) } },
};
const LINE = {
  name: 'crm_line', label: 'Line',
  fields: {
    name: text('name'), price: number('price'),
    invoice: { name: 'invoice', type: 'master_detail' as const, reference: 'crm_invoice', required: true },
  },
};
/** A line that goes with its product. */
const PART = { name: 'crm_part', label: 'Part', fields: { ...LINE.fields, product: { name: 'product', type: 'lookup' as const, reference: 'crm_product', deleteBehavior: 'cascade' as const } } };
/** An invoice names one, whose delete clears the link. */
const CUSTOMER = { name: 'crm_customer', label: 'Customer', fields: { name: text('name') } };
const PRODUCT = { name: 'crm_product', label: 'Product', fields: { name: text('name') } };
const BIN = { name: 'sys_recycle_bin', label: 'Recycle Bin Entry', managedBy: 'engine-owned', fields: { ...RECYCLE_BIN_ENTRY_FIELDS } };
/** A record of its own that the invoice only sums. */
const TIMESHEET = {
  name: 'crm_timesheet', label: 'Timesheet',
  fields: { name: text('name'), hours: number('hours'), invoice: { name: 'invoice', type: 'lookup' as const, reference: 'crm_invoice' } },
};
/** What an app hook in these cases is bound to. */
const SIGNAL = { name: 'crm_signal', label: 'Signal', fields: { name: text('name') } };

const edge = (source: string, target: string, label?: string) =>
  ({ id: `${source}_${target}_${label ?? ''}`, source, target, ...(label ? { label } : {}) });
const step = (id: string) => ({
  id, type: 'approval', label: id,
  config: { approvers: [{ type: 'user', value: 'ann' }], behavior: 'first_response', approvalStatusField: 'approval_status' },
});
const noStatus = (id: string) => ({ ...step(id), config: { ...step(id).config, approvalStatusField: undefined } });
const on = (approvalStatusField: string, id: string) => ({ ...step(id), config: { ...step(id).config, approvalStatusField } });
const slow = { id: 'slow', type: 'slow', label: 'Slow' };
const flow = (name: string, nodes: unknown[], edges: unknown[], more: Record<string, unknown> = {}) => ({
  name, label: name, type: 'autolaunched',
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...nodes, { id: 'end', type: 'end', label: 'End' }], edges, ...more,
});
const ID = { dialect: 'cel', source: 'record.id' };
const recordWrite = (id: string) =>
  ({ id, type: 'update_record', label: id, config: { objectName: 'crm_invoice', filter: { id: ID }, fields: { note: 'by the flow' } } });
const lineWrite = (id: string) =>
  ({ id, type: 'create_record', label: id, config: { objectName: 'crm_line', fields: { invoice: ID, name: 'added', price: 999, organization_id: ORG } } });
const FLOWS = [
  // One step, and a node that is still running when its outcome is due.
  flow('approval', [step('only'), slow], [edge('start', 'only'), edge('only', 'slow', 'approve'), edge('only', 'slow', 'reject'), edge('slow', 'end')]),
  // One step on the second status field, and two steps on the third.
  flow('on_second_status', [on('second_status', 'only')], [edge('start', 'only'), edge('only', 'end', 'approve'), edge('only', 'end', 'reject')]),
  flow('reviewed_twice', [on('review_status', 'first'), on('review_status', 'second')], [
    edge('start', 'first'), edge('first', 'second', 'approve'), edge('first', 'end', 'reject'), edge('second', 'end', 'approve'), edge('second', 'end', 'reject'),
  ]),
  // Two steps, with the same node between them.
  flow('two_steps', [step('first'), slow, step('second')], [
    edge('start', 'first'), edge('first', 'slow', 'approve'), edge('first', 'end', 'reject'), edge('slow', 'second'), edge('second', 'end', 'approve'), edge('second', 'end', 'reject'),
  ]),
  // An approval that writes on its own document as the system, after its step.
  flow('writes_own', [step('only'), recordWrite('record'), lineWrite('line')], [
    edge('start', 'only'), edge('only', 'record', 'approve'), edge('only', 'end', 'reject'), edge('record', 'line'), edge('line', 'end'),
  ], { runAs: 'system' }),
  // The same, once the run was paused again after its step and resumed.
  flow('writes_own_after_a_pause', [step('only'), { id: 'pause', type: 'pause', label: 'Pause' }, recordWrite('record'), lineWrite('line')], [
    edge('start', 'only'), edge('only', 'pause', 'approve'), edge('only', 'end', 'reject'), edge('pause', 'record'), edge('record', 'line'), edge('line', 'end'),
  ], { runAs: 'system' }),
  // An approval that writes no status, and waits on a timer between its steps before it writes its order.
  flow('waits_between_steps', [
    noStatus('first'), { id: 'wait', type: 'wait', label: 'Wait', waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } },
    { id: 'write', type: 'update_record', label: 'write', config: { objectName: 'crm_order', filter: { id: ID }, fields: { note: 'by the flow' } } }, noStatus('second'),
  ], [
    edge('start', 'first'), edge('first', 'wait', 'approve'), edge('first', 'end', 'reject'), edge('wait', 'write'), edge('write', 'second'),
    edge('second', 'end', 'approve'), edge('second', 'end', 'reject'),
  ], { runAs: 'system' }),
  // Flows that run as the system, with no approval of their own.
  flow('system_record', [recordWrite('write')], [edge('start', 'write'), edge('write', 'end')], { runAs: 'system' }),
  flow('system_line', [lineWrite('write')], [edge('start', 'write'), edge('write', 'end')], { runAs: 'system' }),
  // Newer approvals that write before, or after, their first step.
  flow('newer_writes_first', [lineWrite('write'), step('only')], [edge('start', 'write'), edge('write', 'only'), edge('only', 'end', 'approve'), edge('only', 'end', 'reject')], { runAs: 'system' }),
  flow('newer_writes_record', [step('only'), recordWrite('write'), step('last')], [
    edge('start', 'only'), edge('only', 'write', 'approve'), edge('only', 'end', 'reject'), edge('write', 'last'), edge('last', 'end', 'approve'), edge('last', 'end', 'reject'),
  ], { runAs: 'system' }),
  flow('newer_writes_line', [step('only'), lineWrite('write'), step('last')], [
    edge('start', 'only'), edge('only', 'write', 'approve'), edge('only', 'end', 'reject'), edge('write', 'last'), edge('last', 'end', 'approve'), edge('last', 'end', 'reject'),
  ], { runAs: 'system' }),
];

let kernel: ObjectKernel;
let ql: ObjectQL;
let automation: AutomationEngine;
let svc: ApprovalService;
let records = 0;
/** What was told. */
const notices: any[] = [];
/** The timers that are armed, by job name. */
const timers = new Map<string, () => Promise<unknown>>();
/** Runs in the node `slow`, while the outcome is still to land. */
let meanwhile: () => Promise<void> = async () => undefined;
/** What the app's hook on `crm_signal` and on the invoice does. */
let onSignal: (ctx: any) => Promise<void> = async () => undefined;
let beforeInvoice: (ctx: any) => Promise<void> = async () => undefined;
let afterInvoice: (ctx: any) => Promise<void> = async () => undefined;
/** What the app's action does. */
let onAction: (ctx: any) => Promise<unknown> = async () => undefined;

beforeAll(async () => {
  kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use({
    name: 'test.jobs', version: '1.0.0',
    init(ctx: any) {
      ctx.registerService('job', {
        schedule: async (name: string, _at: unknown, handler: () => Promise<unknown>) => { timers.set(name, handler); },
        cancel: async (name: string) => { timers.delete(name); },
      });
    },
  } as any);
  await kernel.use(new AutomationServicePlugin());
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');
  automation = kernel.getService<AutomationEngine>('automation');
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  ql.registerDriver(driver, true);
  for (const def of [INVOICE, MEMO, ORDER, CUSTOMER, PRODUCT, LINE, PART, TIMESHEET, SIGNAL, BIN, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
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
  svc = new ApprovalService({ engine: ql as any, logger });
  svc.noteSweepClockScheduled();
  svc.attachMessaging({ emit: async (notice: any) => { notices.push(notice); } } as any);
  svc.attachAutomation(automation as any);
  // Who the administrators are is pinned elsewhere (`admin-rescue-named-slate.integration.test.ts`).
  (svc as any).holders.organizationAdministrators = async () => ({ ids: ['boss'] });
  registerApprovalNode(automation as any, svc, logger);
  (automation as any).registerNodeExecutor({
    type: 'slow', descriptor: { type: 'slow', supportsPause: false },
    async execute() { await meanwhile(); return { success: true }; },
  });
  (automation as any).registerNodeExecutor({
    type: 'pause', descriptor: { type: 'pause', supportsPause: true, resumeAuthority: 'any' },
    async execute() { return { success: true, suspend: true, correlation: 'pause' }; },
  });
  bindApprovalLockHook(ql as any, logger);
  bindDetailRowLockHook(ql as any, logger);
  bindHooksToEngine(ql, [
    { name: 'signal_inherits', object: 'crm_signal', events: ['afterInsert'], handler: async (ctx: any) => onSignal(ctx) },
    { name: 'invoice_before', object: 'crm_invoice', events: ['beforeUpdate'], handler: async (ctx: any) => beforeInvoice(ctx) },
    { name: 'invoice_after', object: 'crm_invoice', events: ['afterUpdate'], handler: async (ctx: any) => afterInvoice(ctx) },
    { name: 'signal_system', object: 'crm_timesheet', events: ['afterInsert'], runAs: 'system', handler: async (ctx: any) => onSignal(ctx) },
  ] as any, { packageId: APP });
  ql.registerAction('crm_signal', 'touch', async (ctx: any) => onAction(ctx));
  for (const f of FLOWS) automation.registerFlow(f.name, f as any);
}, 60_000);

afterAll(async () => { await kernel?.shutdown(); });

beforeEach(() => {
  meanwhile = onSignal = beforeInvoice = afterInvoice = async () => undefined;
  onAction = async () => undefined;
});

const recordOf = async (id: string, object = 'crm_invoice') => (await ql.find(object, { where: { id }, context: SYS }) as any[])[0];
const linesOf = async (id: string) =>
  Object.fromEntries((await ql.find('crm_line', { where: { invoice: id }, context: SYS }) as any[]).map((l) => [l.name, l.price]).sort());
const requestsOn = async (id: string) =>
  await ql.find('sys_approval_request', { where: { record_id: id }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS }) as any[];
const decide = async (id: string, decision: 'approve' | 'reject' = 'approve') => {
  const pending = (await requestsOn(id)).filter((r) => r.status === 'pending');
  await svc.decide(pending[pending.length - 1].id, { decision, actorId: 'ann', comment: 'read' } as any, as('ann'));
};
const start = async (name: string, id: string, object = 'crm_invoice') =>
  await automation.execute(name, { object, record: await recordOf(id, object), userId: 'owner' } as any) as any;

/** An invoice with two lines, `one` at 10 and `two` at 20. */
async function newInvoice(): Promise<string> {
  const id = `invoice_${++records}`;
  await ql.insert('crm_invoice', { id, name: id, note: 'as sent', organization_id: ORG }, { context: SYS });
  await ql.insert('crm_line', { id: `${id}_one`, name: 'one', price: 10, invoice: id, organization_id: ORG }, { context: SYS });
  await ql.insert('crm_line', { id: `${id}_zero`, name: 'zero', price: 5, invoice: id, organization_id: ORG }, { context: SYS });
  await ql.delete('crm_line', { where: { id: `${id}_zero` }, context: SYS });
  await ql.insert('crm_line', { id: `${id}_two`, name: 'two', price: 20, invoice: id, organization_id: ORG }, { context: SYS });
  return id;
}

/** Send a new invoice for approval, decide on it, and run `write` before its outcome lands. Answers what `write` answered. */
async function whileDue<T>(write: (id: string) => Promise<T>, decision: 'approve' | 'reject' = 'approve'): Promise<{ id: string; answer: T; due: string }> {
  const id = await newInvoice();
  await start('approval', id);
  let answer!: T;
  let due = '';
  meanwhile = async () => {
    meanwhile = async () => undefined;
    due = (await recordOf(id)).approval_status;
    answer = await write(id);
  };
  await decide(id, decision);
  return { id, answer, due };
}

/** `LANDED`, or the code and sentence of the refusal. */
const settle = async (write: Promise<unknown>): Promise<{ code: string; message?: string }> => {
  try {
    const answer: any = await write;
    return answer?.success === false ? { code: String(answer.error).includes('locked') || String(answer.error).includes('taken effect') ? 'RECORD_LOCKED' : String(answer.error) } : { code: 'LANDED' };
  } catch (err: any) {
    return { code: String(err?.code ?? err), message: String(err?.userMessage ?? err?.message) };
  }
};

type Api = { object(name: string): any; transaction(work: (api: Api) => Promise<unknown>): Promise<unknown> };
/** Every write of the record or its lines, through an app body's own `ctx.api`. */
const WRITES: Record<string, (api: Api, id: string) => Promise<unknown>> = {
  'an update of the record': (api, id) => api.object('crm_invoice').update({ id, note: 'changed' }),
  'an update of the record by a filter': (api, id) => api.object('crm_invoice').update({ note: 'changed' }, { where: { name: id }, multi: true }),
  'the status field of the record': (api, id) => api.object('crm_invoice').update({ id, approval_status: 'draft' }),
  'a new line': (api, id) => api.object('crm_line').insert({ name: 'three', price: 999, invoice: id, organization_id: ORG }),
  'new lines at once': (api, id) => api.object('crm_line').insert(['three', 'four'].map((name) => ({ name, price: 999, invoice: id, organization_id: ORG }))),
  'an update of a line': (api, id) => api.object('crm_line').update({ id: `${id}_one`, price: 999 }),
  'an update of the lines by a filter': (api, id) => api.object('crm_line').update({ price: 999 }, { where: { invoice: id }, multi: true }),
  'updates of the lines, each its own, in one call': (api, id) => api.object('crm_line').updateEach([{ where: { id: `${id}_one` }, data: { price: 999 } }]),
  'a new line in a transaction': (api, id) => api.transaction((trx) => WRITES['a new line']!(trx, id)),
  'a delete of a line': (api, id) => api.object('crm_line').delete({ where: { id: `${id}_two` } }),
};

/** Fire the app's hook on `object` under `context`, and answer what `body` met in it. */
async function inHook(object: 'crm_signal' | 'crm_timesheet', context: unknown, body: (ctx: any) => Promise<unknown>) {
  let met!: { code: string; message?: string };
  onSignal = async (ctx) => { met = await settle(body(ctx)); };
  await ql.insert(object, { name: 'go', organization_id: ORG }, { context } as any);
  return met;
}
/** Run the app's action as `owner`, and answer what `body` met in it. */
async function inAction(body: (ctx: any) => Promise<unknown>, more: Record<string, unknown> = {}) {
  let met!: { code: string; message?: string };
  onAction = async (ctx) => { met = await settle(body(ctx)); };
  await ql.createContext(as('owner', more)).object('crm_signal').execute('touch', {});
  return met;
}

/** The forms app automation takes when it writes as the system, each by its own way in. */
const FORMS: Record<string, (write: (api: Api) => Promise<unknown>) => Promise<{ code: string; message?: string }>> = {
  "a hook that runs as the system": (write) => inHook('crm_timesheet', as('owner'), (ctx) => write(ctx.api)),
  'a hook set off by a system write': (write) => inHook('crm_signal', SYS, (ctx) => write(ctx.api)),
  "a hook's own elevation": (write) => inHook('crm_signal', as('owner'), (ctx) => write(ctx.api.sudo())),
  'an action body': (write) => inAction((ctx) => write(ctx.api)),
  'a scheduled job': (write) => settle(write(ql.createContext(appAuthoredSystemContext('job', { tenantId: ORG }) as any))),
};

describe('from the decision until the outcome is on the record, app automation outside the approval is refused', () => {
  describe.each(Object.entries(FORMS))('%s', (_form, run) => {
    it.each(Object.entries(WRITES))('%s', async (_what, write) => {
      const { id, answer, due } = await whileDue((invoice) => run((api) => write(api, invoice)));

      expect(answer.code).toBe('RECORD_LOCKED');
      expect(due, 'the outcome was still to land').toBe('pending');
      expect(await recordOf(id)).toMatchObject({ approval_status: 'approved', note: 'as sent', total: 30 });
      expect(await linesOf(id)).toEqual({ one: 10, two: 20 });
    });
  });

  it.each([['the record', 'system_record'], ['a line', 'system_line']])('a flow that runs as the system, on %s', async (_what, name) => {
    const { id, answer } = await whileDue((invoice) => settle(start(name, invoice)));

    expect(answer.code).toBe('RECORD_LOCKED');
    expect(await recordOf(id)).toMatchObject({ approval_status: 'approved', note: 'as sent', total: 30 });
    expect(await linesOf(id)).toEqual({ one: 10, two: 20 });
  });

  it('where the decision was a rejection as well', async () => {
    const { id, answer } = await whileDue((invoice) => settle(start('system_line', invoice)), 'reject');

    expect(answer.code).toBe('RECORD_LOCKED');
    expect(await recordOf(id)).toMatchObject({ approval_status: 'rejected', total: 30 });
  });

  it('between two steps of an approval as well, until the next request opens', async () => {
    const id = await newInvoice();
    await start('two_steps', id);
    let between!: { code: string };
    meanwhile = async () => { between = await settle(start('system_record', id)); };
    await decide(id);

    expect(between.code).toBe('RECORD_LOCKED');
    expect((await settle(start('system_record', id))).code, 'a request is open again').toBe('LANDED');
  });

  it('a line that moves into the document or out of it', async () => {
    const other = await newInvoice();
    const { id, answer } = await whileDue(async (invoice) => [
      await FORMS['a scheduled job'](async (api) => api.object('crm_line').update({ id: `${other}_one`, invoice })),
      await FORMS['a scheduled job'](async (api) => api.object('crm_line').update({ id: `${invoice}_one`, invoice: other })),
    ]);

    expect(answer.map((a) => a.code)).toEqual(['RECORD_LOCKED', 'RECORD_LOCKED']);
    expect(await linesOf(id)).toEqual({ one: 10, two: 20 });
  });
});

describe('the approval\'s own runs write their document', () => {
  it('a flow that runs as the system, once the decision resumed the run its step had paused', async () => {
    const id = await newInvoice();
    await start('writes_own', id);
    await decide(id);

    expect(await recordOf(id)).toMatchObject({ approval_status: 'approved', note: 'by the flow', total: 1029 });
    expect(await linesOf(id)).toEqual({ added: 999, one: 10, two: 20 });
  });

  // A run that pauses after its last step has its outcome written there.
  it('and after a further pause, when it is resumed', async () => {
    const id = await newInvoice();
    const run = await start('writes_own_after_a_pause', id);
    await decide(id);
    expect(await recordOf(id)).toMatchObject({ approval_status: 'approved', note: 'as sent' });

    await automation.resume(run.runId, {} as any);

    expect(await recordOf(id)).toMatchObject({ approval_status: 'approved', note: 'by the flow', total: 1029 });
  });

  it('and so does an app hook that their write sets off', async () => {
    const id = await newInvoice();
    afterInvoice = async (ctx) => {
      if (ctx.input.data.note === 'by the flow') await ctx.api.object('crm_line').update({ id: `${id}_one`, price: 11 });
    };
    await start('writes_own', id);
    await decide(id);

    expect(await linesOf(id)).toEqual({ added: 999, one: 11, two: 20 });
  });
});

describe('the hold ends with the write of the outcome', () => {
  it.each([['before', 'approve'], ['after', 'approve'], ['before', 'reject'], ['after', 'reject']] as const)('an app hook that it sets off %s it is stored, on %s, is not refused', async (when, decision) => {
    const id = await newInvoice();
    const outcome = decision === 'approve' ? 'approved' : 'rejected';
    const met: unknown[] = [];
    const hook = async (ctx: any) => {
      if (ctx.input.data.approval_status !== outcome) return;
      met.push((await settle(ctx.api.object('crm_line').insert({ name: 'by the hook', price: 1, invoice: id, organization_id: ORG }))).code);
      met.push((await settle(ctx.api.object('crm_invoice').update({ id, note: 'by the hook' }))).code);
    };
    if (when === 'before') beforeInvoice = hook; else afterInvoice = hook;
    await start('approval', id);
    await decide(id, decision);

    expect(met).toEqual(['LANDED', 'LANDED']);
    expect(await recordOf(id)).toMatchObject({ approval_status: outcome, note: 'by the hook', total: 31 });
  });

  it('nor is a flow that it starts, while the marks of the approval still stand', async () => {
    const id = await newInvoice();
    const met: unknown[] = [];
    afterInvoice = async (ctx) => {
      if (ctx.input.data.approval_status !== 'approved') return;
      met.push((await requestsOn(id)).map((r) => r.unjudged_since != null), (await settle(start('system_line', id))).code);
    };
    await start('approval', id);
    await decide(id);

    expect(met).toEqual([[true], 'LANDED']);
    expect(await linesOf(id)).toMatchObject({ added: 999 });
  });

  it('and app automation writes the document again after it', async () => {
    const { id } = await whileDue(async () => undefined);
    expect((await settle(start('system_record', id))).code).toBe('LANDED');
    expect((await inAction((ctx) => ctx.api.object('crm_line').update({ id: `${id}_one`, price: 12 }))).code).toBe('LANDED');
  });
});

describe('what the hold leaves as it was', () => {
  it('app automation while a request is open', async () => {
    const id = await newInvoice();
    await start('approval', id);
    for (const [form, run] of Object.entries(FORMS)) {
      expect([form, (await run((api) => WRITES['an update of the record']!(api, id))).code]).toEqual([form, 'LANDED']);
      expect([form, (await run((api) => WRITES['an update of a line']!(api, id))).code]).toEqual([form, 'LANDED']);
    }
  });

  it('the platform\'s own system writes', async () => {
    const platform = ql.createContext(SYS as any);
    const { answer } = await whileDue(async (id) => [
      (await settle(platform.object('crm_invoice').update({ id, note: 'by the platform' }))).code,
      (await settle(platform.object('crm_line').update({ id: `${id}_one`, price: 11 }))).code,
    ]);
    expect(answer).toEqual(['LANDED', 'LANDED']);
  });

  it('an object that declares no closed state', async () => {
    const id = `memo_${++records}`;
    await ql.insert('crm_memo', { id, name: id, note: 'as sent', organization_id: ORG }, { context: SYS });
    await start('approval', id, 'crm_memo');
    let met = '';
    meanwhile = async () => { met = (await FORMS['a scheduled job']!((api) => api.object('crm_memo').update({ id, note: 'changed' }))).code; };
    await decide(id);
    expect(met).toBe('LANDED');
  });

  it('a total over records that are only looked up: the record written stays, and so does its total', async () => {
    const { id, answer } = await whileDue((invoice) => FORMS['a scheduled job']!((api) =>
      api.object('crm_timesheet').insert({ name: 'week 1', hours: 7, invoice, organization_id: ORG })));
    expect(answer.code).toBe('LANDED');
    expect(await recordOf(id)).toMatchObject({ approval_status: 'approved', hours: 7, total: 30 });
  });

  it('a caller, who is refused with the sentence of the record lock', async () => {
    const { answer } = await whileDue((id) => settle(ql.createContext(as('owner')).object('crm_invoice').update({ id, note: 'changed' })));
    expect(answer).toEqual({ code: 'RECORD_LOCKED', message: 'This Invoice is locked while an approval is in progress, and cannot be edited until that approval is complete' });
  });
});

describe('what a person reads whose button ran the automation', () => {
  it.each([
    ['en', "The outcome of the approval of this Invoice has not taken effect yet, so it cannot be changed now. Try again after the approval's outcome has taken effect."],
    ['zh-CN', '这条Invoice的审批结果尚未生效，现在不能修改。请在审批结果生效后重试。'],
  ])('says to try again once the outcome has taken effect, in %s', async (locale, sentence) => {
    const { answer } = await whileDue(async (id) => [
      await inAction((ctx) => ctx.api.object('crm_invoice').update({ id, note: 'changed' }), { locale }),
      await inAction((ctx) => ctx.api.object('crm_line').update({ id: `${id}_one`, price: 11 }), { locale }),
    ]);
    expect(answer).toEqual([{ code: 'RECORD_LOCKED', message: sentence }, { code: 'RECORD_LOCKED', message: sentence }]);
  });
});

describe('a newer approval on the document, while the outcome of an older one is due', () => {
  it('is held before its first request opens, and its run fails there', async () => {
    const { id, answer } = await whileDue((invoice) => settle(start('newer_writes_first', invoice)));
    expect(answer.code).toBe('RECORD_LOCKED');
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['approved']);
    expect(await linesOf(id)).toEqual({ one: 10, two: 20 });
  });

  it.each([
    ['writes the record between its steps, and the older outcome waits for it', 'newer_writes_record', 'by the flow', ['approved', 'approved', 'pending']],
    ['is refused a line between its steps', 'newer_writes_line', 'as sent', ['approved', 'approved']],
  ])('%s', async (_what, name, note, statuses) => {
    const { id } = await whileDue(async (invoice) => {
      await start(name, invoice);
      await decide(invoice).catch(() => undefined);
    });
    expect((await recordOf(id)).note).toBe(note);
    expect(await linesOf(id)).toEqual({ one: 10, two: 20 });
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(statuses);
  });

  it('opens with an app hook that writes the record back, and the hook is refused a line', async () => {
    const met: unknown[] = [];
    const { id } = await whileDue(async (invoice) => {
      afterInvoice = async (ctx) => {
        if (ctx.input.data.approval_status !== 'pending') return;
        met.push((await settle(ctx.api.object('crm_invoice').update({ id: invoice, note: 'sent again' }))).code);
        met.push((await settle(ctx.api.object('crm_line').update({ id: `${invoice}_one`, price: 11 }))).code);
      };
      await start('approval', invoice);
    });
    expect(met).toEqual(['LANDED', 'RECORD_LOCKED']);
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['approved', 'pending']);
  });

  /** Withdraw the newer approval of `invoice` while `hook` stands on the write that puts the status back. */
  const withdraw = async (invoice: string, hook: (ctx: any) => Promise<unknown>) => {
    await start('approval', invoice);
    afterInvoice = async (ctx) => { if (ctx.input.data.approval_status === 'recalled') await hook(ctx); };
    const newer = (await requestsOn(invoice))[1];
    return await svc.recall(newer.id, { actorId: 'owner' } as any, as('owner'));
  };

  it('is withdrawn: an app hook on the write that puts the status back writes the record, and is refused a line', async () => {
    let met: unknown[] = [];
    const { id } = await whileDue((invoice) => withdraw(invoice, async (ctx) => {
      afterInvoice = async () => undefined;
      met = [
        (await settle(ctx.api.object('crm_invoice').update({ id: invoice, note: 'withdrawn' }))).code,
        (await settle(ctx.api.object('crm_line').update({ id: `${invoice}_one`, price: 11 }))).code,
      ];
    }));
    expect(met).toEqual(['LANDED', 'RECORD_LOCKED']);
    expect(await recordOf(id)).toMatchObject({ note: 'withdrawn', total: 30 });
  });

  it('is withdrawn all the same where that hook fails on the refusal, and the older outcome lands', async () => {
    const { id, answer } = await whileDue((invoice) => withdraw(invoice, (ctx) => ctx.api.object('crm_line').update({ id: `${invoice}_one`, price: 11 })));
    const told = await ql.find('sys_approval_action', { where: { request_id: answer.request.id, action: 'comment' }, context: SYS }) as any[];
    expect([answer.request.status, told.map((a) => a.comment)]).toEqual(['recalled', [expect.stringContaining("The approval status 'recalled' could not be written to the record: RECORD_LOCKED")]]);
    expect((await requestsOn(id)).map((q) => [q.status, q.unjudged_since ?? null])).toEqual([['approved', null], ['recalled', null]]);
    expect(await recordOf(id)).toMatchObject({ approval_status: 'approved', total: 30 });
  });

  it.each(['before', 'after'])('lands its own outcome, and an app hook that this sets off %s it is stored writes a line', async (when) => {
    const { id } = await whileDue(async (invoice) => {
      const hook = async (ctx: any) => { if (ctx.input.data.approval_status === 'approved') await ctx.api.object('crm_line').update({ id: `${invoice}_one`, price: 11 }); };
      if (when === 'before') beforeInvoice = hook; else afterInvoice = hook;
      await start('approval', invoice);
      await decide(invoice);
    });
    expect((await requestsOn(id)).map((q) => [q.status, q.unjudged_since ?? null])).toEqual([['approved', null], ['approved', null]]);
    expect(await recordOf(id)).toMatchObject({ approval_status: 'approved', total: 31 });
  });
});

describe('a newer approval that writes another status field, while the outcome of an older one is due', () => {
  it.each([['approve', 'approved'], ['reject', 'rejected']] as const)('on %s: an app hook that its outcome sets off writes a line only once the older outcome is on the record', async (decision, outcome) => {
    const met: unknown[] = [];
    let landedOn: unknown;
    const { id } = await whileDue(async (invoice) => {
      beforeInvoice = async (ctx) => {
        if (ctx.input.data.approval_status === 'approved') landedOn = await linesOf(invoice);
        if (ctx.input.data.second_status !== outcome) return;
        const line = ctx.api.object('crm_line').update({ id: `${invoice}_one`, price: 11 });
        met.push([(await recordOf(invoice)).approval_status, (await settle(line)).code]);
        await line;
      };
      await start('on_second_status', invoice);
      await decide(invoice, decision);
    });
    await svc.reconcileMarkedApprovals();

    expect(met).toEqual([['pending', 'RECORD_LOCKED'], ['approved', 'LANDED']]);
    expect(landedOn).toEqual({ one: 10, two: 20 });
    expect(await recordOf(id)).toMatchObject({ approval_status: 'approved', second_status: outcome, total: 31 });
    expect((await requestsOn(id)).map((q) => q.unjudged_since ?? null)).toEqual([null, null]);
  });

  /** Decide an approval on each of the two fields while `hook` stands on the outcome of either, sweep, and take the hook away. */
  const bothDecided = async (hook: (ctx: any, invoice: string) => Promise<unknown>) => {
    const { id } = await whileDue(async (invoice) => {
      beforeInvoice = async (ctx) => { await hook(ctx, invoice); };
      await start('on_second_status', invoice);
      await decide(invoice);
    });
    await svc.reconcileMarkedApprovals();
    const read = async () => {
      const { approval_status, second_status, total } = await recordOf(id);
      return { approval_status, second_status, total, due: (await requestsOn(id)).map((q) => q.unjudged_since != null) };
    };
    const kept = await read();
    beforeInvoice = async () => undefined;
    await svc.reconcileMarkedApprovals();
    return { id, kept, after: await read() };
  };

  it('and a hook that writes a line on either outcome keeps both off the record until it is changed, and the administrators are told of each', async () => {
    notices.length = 0;
    const { id, kept, after } = await bothDecided(async (ctx, invoice) => {
      if (ctx.input.data.approval_status === 'approved' || ctx.input.data.second_status === 'approved') await ctx.api.object('crm_line').update({ id: `${invoice}_one`, price: 11 });
    });
    expect(kept).toEqual({ approval_status: 'pending', second_status: 'pending', total: 30, due: [true, true] });
    const told = notices.filter((n) => n.topic === 'approval.status_mirror_refused');
    expect(new Set(told.map((n) => n.source.id))).toEqual(new Set((await requestsOn(id)).map((q) => q.id)));
    expect(told.map((n) => n.audience)).toEqual(told.map(() => ['boss']));
    expect(after).toEqual({ approval_status: 'approved', second_status: 'approved', total: 30, due: [false, false] });
  });

  it('and a rule of the app that refuses its outcome does not keep the older one waiting', async () => {
    const { kept, after } = await bothDecided(async (ctx) => {
      if (ctx.input.data.second_status === 'approved') throw new Error('The second status is not open yet.');
    });
    expect(kept).toEqual({ approval_status: 'approved', second_status: 'pending', total: 30, due: [false, true] });
    expect(after).toEqual({ approval_status: 'approved', second_status: 'approved', total: 30, due: [false, false] });
  });

  it.each(['before', 'after'])('an app hook that a step\'s decision sets off %s it is stored writes the record, and is refused a line', async (when) => {
    let met: unknown[] = [];
    const { id } = await whileDue(async (invoice) => {
      const hook = async (ctx: any) => {
        if (ctx.input.data.review_status !== 'approved') return;
        met = [
          (await settle(ctx.api.object('crm_invoice').update({ id: invoice, note: 'reviewed' }))).code,
          (await settle(ctx.api.object('crm_line').update({ id: `${invoice}_one`, price: 11 }))).code,
        ];
      };
      if (when === 'before') beforeInvoice = hook; else afterInvoice = hook;
      await start('reviewed_twice', invoice);
      await decide(invoice);
    });
    expect(met).toEqual(['LANDED', 'RECORD_LOCKED']);
    expect((await requestsOn(id)).map((q) => q.status)).toEqual(['approved', 'approved', 'pending']);
    expect(await linesOf(id)).toEqual({ one: 10, two: 20 });
  });

  it('is newer where it opened later, not in the same instant', () => {
    const on = (id: string, created_at: string) => ({ id, created_at, object_name: 'crm_invoice', record_id: 'one', root_run_id: id, flow_run_id: id, node_config_json: '{"approvalStatusField":"approval_status"}' });
    const older = on('older', '2026-01-01T10:00:00.000Z');
    const setOffBy = (created_at: string) => ({ setOffBy: { request: on('other', created_at), writes: 'outcome' as const } });
    expect(runsBehind(older, setOffBy('2026-01-01T10:00:00.001Z'), {}, false)).toBe('passes');
    expect(runsBehind(older, setOffBy('2026-01-01T10:00:00.000Z'), {}, false)).toEqual({ run: 'other', root: 'other' });
  });
});

describe('what reaches the document by way of another record', () => {
  const byAJob = FORMS['a scheduled job']!;

  it('a delete that would clear a link of the record, or take a line with it, is refused whole', async () => {
    const { id, answer } = await whileDue(async (invoice) => {
      const platform = ql.createContext(SYS as any);
      for (const object of ['crm_customer', 'crm_product']) await platform.object(object).insert({ id: `${object}_of_${invoice}`, name: 'one', organization_id: ORG });
      await platform.object('crm_invoice').update({ id: invoice, customer: `crm_customer_of_${invoice}` });
      await platform.object('crm_part').insert({ id: `part_of_${invoice}`, name: 'part', invoice, product: `crm_product_of_${invoice}`, organization_id: ORG });
      return [
        (await byAJob((api) => api.object('crm_customer').delete({ where: { id: `crm_customer_of_${invoice}` } }))).code,
        (await byAJob((api) => api.object('crm_product').delete({ where: { id: `crm_product_of_${invoice}` } }))).code,
      ];
    });
    expect(answer).toEqual(['RECORD_LOCKED', 'RECORD_LOCKED']);
    expect(await recordOf(id)).toMatchObject({ customer: `crm_customer_of_${id}` });
    expect(await ql.find('crm_part', { where: { invoice: id }, context: SYS })).toHaveLength(1);
  });

  it('the delete of the document itself lands, with its lines, and ends the approval', async () => {
    const { id, answer } = await whileDue((invoice) => byAJob((api) => api.object('crm_invoice').delete({ where: { id: invoice } })));
    expect(answer.code).toBe('LANDED');
    expect([await recordOf(id), await linesOf(id)]).toEqual([undefined, {}]);
  });

  it('a line that comes back from the recycle bin is refused', async () => {
    const { id, answer } = await whileDue(async (invoice) => {
      const [entry] = await ql.find('sys_recycle_bin', { where: { record_id: `${invoice}_zero` }, context: SYS }) as any[];
      return await settle(ql.restore(entry.id, { context: appAuthoredSystemContext('job', { tenantId: ORG }) } as any));
    });
    expect(answer.code).toBe('RECORD_LOCKED');
    expect(await linesOf(id)).toEqual({ one: 10, two: 20 });
  });

  it('a write is a roll-up of the engine\'s where it carries roll-up fields only', async () => {
    const recompute = Symbol.for('objectstack.objectql.summaryRecomputeWrite');
    const { id, answer } = await whileDue((invoice) => byAJob((api) => api.object('crm_invoice').update({ id: invoice, note: 'changed' }, { [recompute]: true })));
    expect(answer.code).toBe('RECORD_LOCKED');
    expect((await recordOf(id)).note).toBe('as sent');
  });
});

describe('an object that closes on another field than its approval writes', () => {
  const newOrder = async () => {
    const id = `order_${++records}`;
    await ql.insert('crm_order', { id, name: id, note: 'as sent', organization_id: ORG }, { context: SYS });
    return id;
  };
  const write = (id: string) => FORMS['a scheduled job']!((api) => api.object('crm_order').update({ id, note: 'by the job' }));

  it('has each decision on the record as it is made, so app automation writes', async () => {
    const id = await newOrder();
    await start('approval', id, 'crm_order');
    let met: unknown[] = [];
    meanwhile = async () => { met = [(await recordOf(id, 'crm_order')).approval_status, (await write(id)).code]; };
    await decide(id);
    expect(met).toEqual(['approved', 'LANDED']);
  });

  it('and is held through a wait where the approval writes no status, but for the approval\'s own run that its timer resumes', async () => {
    const id = await newOrder();
    const run = await start('waits_between_steps', id, 'crm_order');
    await decide(id);
    expect((await write(id)).code).toBe('RECORD_LOCKED');

    const [timer] = [...timers.keys()].filter((name) => name.includes(run.runId));
    await timers.get(timer!)!();

    expect(await recordOf(id, 'crm_order')).toMatchObject({ note: 'by the flow' });
    expect((await requestsOn(id)).map((q) => q.status)).toEqual(['approved', 'pending']);
  });
});
