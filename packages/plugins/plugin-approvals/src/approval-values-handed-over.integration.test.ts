// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An approval that ends without approving, beside another one on its record
 * that opened since: the values from before the first of them come back when
 * none of them approves, in whatever order they end.
 *
 * The real kernel, engine, automation service, approval nodes and record lock,
 * over a file SQLite. An approval of `two_steps` fails between its steps.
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
    name: text('name'), amount: { name: 'amount', type: 'number' as const }, note: text('note'),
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
const step = (id: string, approvalStatusField?: string) => ({
  id, type: 'approval', label: id,
  config: { approvers: [{ type: 'user', value: 'ann' }], behavior: 'first_response', maxRevisions: 3, ...(approvalStatusField ? { approvalStatusField } : {}) },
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
  ...[['one_step', 'approval_status'], ['one_step_no_field', undefined]].map(([name, field]) => flow(name!, [step('only', field), { id: 'revise', type: 'approval_revise', label: 'Revise' }], [
    edge('start', 'only'), edge('only', 'end', 'approve'), { ...edge('only', 'end', 'reject'), id: 'only_reject' },
    edge('only', 'revise', 'revise'), edge('revise', 'only', 'resubmit', 'back'),
  ])),
];

let dir: string;
let kernel: ObjectKernel;
let ql: ObjectQL;
let automation: AutomationEngine;
let svc: ApprovalService;
let records = 0;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'approval-abandoned-newer-'));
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
  await ql.insert(object, { id, name: id, amount: 100, note: 'old', organization_id: ORG }, { context: { ...SYS, tenantId: ORG } as any });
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

describe('an approval that leaves the values to one that is still open', () => {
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
