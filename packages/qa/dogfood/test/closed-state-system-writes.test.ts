// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5, D7] Two writes the platform makes on its own, measured against
 * a record in a closed state: the approval status mirror and the assignment
 * rules. Each was listed as a system write with no test of it.
 *
 *  - The approval status mirror writes `pending` when an approval opens on a
 *    record and `approved` when it is decided. On a record already closed by
 *    another field, both writes land: they are system writes, which the lock
 *    does not bind (D5). The caller's own write of the same record, between
 *    and after, is refused `409 RECORD_LOCKED` with the closed-state sentence.
 *  - The assignment rules write no stored record at all: the engine evaluates
 *    them on a row it is inserting, before the write, and an update never
 *    evaluates a rule (`assignment-rules.ts`). A row inserted already in its
 *    closed state by a caller is routed to its owner and lands; nothing about
 *    the rule writes the record afterwards, and the caller's later write of
 *    it is refused.
 *
 * Real kernel, real ObjectQL engine with the closed-state lock, real
 * automation engine and approval node, driver-sql on better-sqlite3
 * `:memory:`. The approval's record lock (`lockRecord`) is off, so the one
 * lock a caller meets is the closed-state one.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import {
  ApprovalService,
  registerApprovalNode,
  SysApprovalRequest,
  SysApprovalAction,
  SysApprovalApprover,
  SysApprovalDelegation,
} from '@objectstack/plugin-approvals';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';

const ORG = 'org_default';
const SYS = { isSystem: true } as const;
const asPerson = (userId: string) => ({ userId, tenantId: ORG, positions: [], permissions: [] }) as any;

const text = (name: string) => ({ name, type: 'text' as const });
const PLATFORM_GLOBAL = { enabled: false };
const platformObjects = [
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_user', label: 'User', tenancy: PLATFORM_GLOBAL, fields: { id: { ...text('id'), primaryKey: true }, email: text('email'), banned: { name: 'banned', type: 'boolean' as const } } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_member', label: 'Member', tenancy: PLATFORM_GLOBAL, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), organization_id: text('organization_id'), role: text('role') } } },
] as const;

const INVOICE = 'dg_csw_invoice';
const TICKET = 'dg_csw_ticket';

/** Closed by its own `status`; the approval mirrors onto another field. */
const invoice = {
  name: INVOICE,
  label: 'Invoice',
  fields: {
    name: text('name'),
    note: text('note'),
    status: { name: 'status', type: 'select' as const, options: [{ label: 'Draft', value: 'draft' }, { label: 'Settled', value: 'settled' }] },
    approval_status: { name: 'approval_status', type: 'select' as const, options: ['draft', 'pending', 'approved', 'rejected'].map((value) => ({ label: value, value })) },
  },
  closedStates: { status: ['settled'] },
};
const ticket = {
  name: TICKET,
  label: 'Ticket',
  fields: {
    name: text('name'),
    note: text('note'),
    status: { name: 'status', type: 'select' as const, options: [{ label: 'Open', value: 'open' }, { label: 'Done', value: 'done' }] },
  },
  closedStates: { status: ['done'] },
};

const review = {
  name: 'csw_review', label: 'Review', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'user', value: 'approver' }], lockRecord: false, approvalStatusField: 'approval_status' } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'review' },
    { id: 'e2', source: 'review', target: 'end', label: 'approve' },
    { id: 'e3', source: 'review', target: 'end', label: 'reject' },
  ],
};

const en = BUILTIN_OPERATION_MESSAGES.en;
const fill = (template: string, params: Record<string, string>) =>
  template.replace(/\{\{(\w+)\}\}/g, (m, k: string) => params[k] ?? m);

describe('[ADR-0162 D5, D7] the platform\'s own writes on a record in a closed state', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;

  afterEach(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  beforeEach(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    automation = kernel.getService<AutomationEngine>('automation');

    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    for (const def of [invoice, ticket, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation]) {
      ql.registry.registerObject(def as any, 'closed-state-system-writes', 'closed-state-system-writes');
    }
    for (const o of platformObjects) ql.registry.registerObject(o.def as any, o.owner);
    ql.registry.registerObject(
      { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: text('name'), slug: text('slug') } } as any,
      '@objectstack/plugin-auth',
    );
    (ql as any).registerApp({
      id: 'com.objectstack.dogfood.closed-state-system-writes', name: 'closed_state_system_writes', queues: [],
      assignmentRules: [{ name: 'ticket_owner', object: TICKET, active: true, entries: [{ name: 'all', assignTo: { type: 'user', value: 'lead' } }] }],
    });
    await ql.syncSchemas();
    await ql.insert('sys_organization', { id: ORG, name: 'Default Organization', slug: 'default' }, { context: SYS });
    for (const id of ['owner', 'approver', 'lead']) {
      await ql.insert('sys_user', { id, email: `${id}@example.test`, banned: false }, { context: SYS });
      await ql.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: ORG, role: 'member' }, { context: SYS });
    }

    const quiet = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
    svc = new ApprovalService({ engine: ql, logger: quiet as any, messaging: { emit: async () => {} } as any });
    // The host runs the plugin's sweeps, as one with a `job` service does: an
    // approval on an object that declares `closedStates` does not open on a
    // host that runs none (ADR-0162 item 7), which is not what this file pins.
    svc.noteSweepClockScheduled();
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, quiet as any);
    automation.registerFlow(review.name, review as any);
  });

  const read = async (object: string, id: string) => (await ql.find(object, { where: { id }, context: SYS }))[0] as any;
  const pendingRequest = async (id: string) =>
    (await ql.find('sys_approval_request', { where: { record_id: id, status: 'pending' }, context: SYS }) as any[]).map((r) => String(r.id));
  /**
   * The caller's own write, refused by the closed-state lock with its sentence.
   * This kernel registers no `security` service, so there is no field-level
   * security and the sentence names the record's title.
   */
  async function expectCallerRefused(object: string, id: string, label: string, title: string): Promise<void> {
    let caught: any;
    try {
      await ql.update(object, { id, note: 'edited by hand' }, { context: asPerson('owner') });
    } catch (err) {
      caught = err;
    }
    expect(caught, 'the caller\'s write is refused').toBeDefined();
    expect(caught.code).toBe('RECORD_LOCKED');
    expect(caught.status ?? caught.statusCode).toBe(409);
    expect(caught.userMessage).toBe(fill(en.record_closed, { object: label, title }));
    expect((await read(object, id)).note ?? null, 'nothing of the refused write landed').toBeNull();
  }

  it('the approval status mirror\'s `pending` and `approved` land on a record closed by another field; the caller\'s write is refused between and after', async () => {
    await ql.insert(INVOICE, { id: 'inv1', name: 'Northwind March', status: 'settled', approval_status: 'draft', organization_id: ORG }, { context: { ...SYS, tenantId: ORG } });

    const run = (await automation.execute(review.name, { object: INVOICE, record: await read(INVOICE, 'inv1'), userId: 'owner' } as any)) as any;
    expect(run.status, JSON.stringify(run)).toBe('paused');
    const opened = await read(INVOICE, 'inv1');
    expect(opened.approval_status, 'the mirror\'s `pending` landed on the closed record').toBe('pending');
    expect(opened.status).toBe('settled');
    await expectCallerRefused(INVOICE, 'inv1', 'Invoice', 'Northwind March');

    const [request] = await pendingRequest('inv1');
    expect(request).toBeTruthy();
    await svc.decide(request, { decision: 'approve', actorId: 'approver' } as any, asPerson('approver'));
    const decided = await read(INVOICE, 'inv1');
    expect(decided.approval_status, 'the mirror\'s `approved` landed on the closed record').toBe('approved');
    expect(decided.status).toBe('settled');
    await expectCallerRefused(INVOICE, 'inv1', 'Invoice', 'Northwind March');
  });

  it('an assignment rule routes a row a caller inserts already closed, and the insert lands; the rule never writes it again, and the caller\'s write is refused', async () => {
    const row = (await ql.insert(TICKET, { id: 't1', name: 'Quarter close', status: 'done', organization_id: ORG }, { context: asPerson('owner') })) as any;
    expect(row.owner_id, 'the rule routed the row it was inserting').toBe('lead');
    expect((await read(TICKET, 't1')).owner_id).toBe('lead');
    await expectCallerRefused(TICKET, 't1', 'Ticket', 'Quarter close');
    expect((await read(TICKET, 't1')).owner_id, 'an update evaluates no rule').toBe('lead');
  });
});
