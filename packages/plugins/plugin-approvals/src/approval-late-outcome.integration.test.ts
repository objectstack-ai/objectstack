// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A late outcome of an approval does not change a record that a newer approval
 * has closed (ADR-0019 R2, R8).
 *
 * The real kernel, engine, automation service and approval nodes, over a file
 * SQLite.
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
    name: text('name'), amount: { name: 'amount', type: 'number' as const },
    approval_status: {
      name: 'approval_status', type: 'select' as const, defaultValue: 'draft',
      options: ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'].map((value) => ({ label: value, value })),
    },
  },
};
/** Closes on its approval's outcome. */
const INVOICE = { ...MEMO, name: 'crm_invoice', label: 'Invoice', closedStates: { approval_status: ['approved', 'rejected'] } };

const edge = (source: string, target: string, label?: string, type?: string) =>
  ({ id: `${source}_${target}`, source, target, ...(label ? { label } : {}), ...(type ? { type } : {}) });
const step = (id: string, approvalStatusField?: string) => ({
  id, type: 'approval', label: id,
  config: { approvers: [{ type: 'user', value: 'ann' }], behavior: 'first_response', ...(approvalStatusField ? { approvalStatusField } : {}) },
});
const flow = (name: string, nodes: unknown[], edges: unknown[]) => ({
  name, label: name, type: 'autolaunched',
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...nodes, { id: 'end', type: 'end', label: 'End' }], edges,
});
const FLOWS = [
  flow('two_steps', [step('first', 'approval_status'), { id: 'stop', type: 'stop', label: 'Stop' }, step('second', 'approval_status')], [
    edge('start', 'first'), edge('first', 'stop', 'approve'), { ...edge('first', 'end', 'reject'), id: 'first_reject' }, edge('stop', 'second'),
    edge('second', 'end', 'approve'), { ...edge('second', 'end', 'reject'), id: 'second_reject' },
  ]),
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
  svc = new ApprovalService({ engine: ql as any, logger });
  svc.noteSweepClockScheduled();
  svc.attachMessaging({ emit: async () => {} } as any);
  svc.attachAutomation(automation as any);
  registerApprovalNode(automation as any, svc, logger);
  (automation as any).registerNodeExecutor({
    type: 'stop', descriptor: { type: 'stop', supportsPause: false },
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
    await approved('one_step', object, id, amount);
    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount });

    await abandon(id);

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'approved', amount });
    expect((await requestsOn(id)).map((r) => r.status)).toEqual(['approved', 'approved']);
  });

  it('writes its status field, and no value, where the newer approval has none', async () => {
    const id = await outcomeDue();
    await approved('one_step_no_field', object, id, 500);

    await abandon(id);

    expect(await recordOf(object, id)).toMatchObject({ approval_status: 'recalled', amount: 500 });
  });

  it('leaves the status of a newer approval that was rejected, and puts the values back', async () => {
    const id = await outcomeDue();
    await approved('one_step', object, id, 500, 'reject');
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

describe('a late outcome of an approval that was approved', () => {
  async function outcomeStillDue(): Promise<string> {
    const id = `late_${++records}`;
    await ql.insert('crm_invoice', { id, name: id, amount: 100, organization_id: ORG }, { context: { ...SYS, tenantId: ORG } as any });
    await withoutDoor(() => approved('one_step', 'crm_invoice', id, 500));
    expect(await recordOf('crm_invoice', id)).toMatchObject({ approval_status: 'pending' });
    return id;
  }

  it.each([['pending', null], ['rejected', 'reject' as const]])('does not change the record of a newer approval that is %s', async (status, decision) => {
    const id = await outcomeStillDue();
    await approved('one_step', 'crm_invoice', id, 900, decision);
    const before = await recordOf('crm_invoice', id);
    expect(before).toMatchObject({ approval_status: status });

    expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });

    expect(await recordOf('crm_invoice', id)).toEqual(before);
    expect((await svc.reconcileMarkedApprovals()).scanned).toBe(0);
  });

  it('is written where the newer approval has no status field, and where there is none', async () => {
    for (const newer of ['one_step_no_field', undefined]) {
      const id = await outcomeStillDue();
      if (newer) await approved(newer, 'crm_invoice', id, 900, 'reject');

      await svc.reconcileMarkedApprovals();

      expect(await recordOf('crm_invoice', id)).toMatchObject({ approval_status: 'approved' });
    }
  });
});
