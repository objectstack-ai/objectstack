// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5 "the hold", Execution item 8, #37767 piece 5] On an object that
 * declares `closedStates`, a document is held for the whole of every approval:
 * through each passage, from a step's decision until the next request opens
 * or the approval is over, as well as while a request is pending.
 *
 * The pending lock reads the requests that carry the mark (`unjudged_since`)
 * beside the pending ones, and holds the record and its `master_detail` lines
 * as a pending request under a locking node does, whatever the node's
 * `lockRecord`. It passes a system context, a write that carries only the
 * mirror field, the revise window of a returned request, the record's own
 * delete, and a write that carries a run of the approval, known by its root
 * run (`flowRootRunId`, which the automation engine stamps on every write of
 * a run beside `flowRunId`).
 *
 * Each passage is observed from inside it: a `mark` node between two steps
 * (or after the last) runs the write under test while the passage lasts,
 * either as a caller or as its own run, the way a data node writes
 * (`resolveRunDataContext`).
 *
 * Real kernel, real ObjectQL engine, real automation engine, real approval
 * node, the plugin's own lock hooks, driver-sql on better-sqlite3 `:memory:`.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, resolveRunDataContext, type AutomationEngine } from '@objectstack/service-automation';
import { ApprovalService } from './approval-service.js';
import { registerApprovalNode } from './approval-node.js';
import { bindApprovalLockHook, bindDetailRowLockHook, bindRecordDeleteCancelHook } from './lifecycle-hooks.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { SysApprovalToken } from './sys-approval-token.object.js';

const ORG = 'org_default';
const SYS = { isSystem: true } as const;
const asPerson = (userId: string) => ({ userId, tenantId: ORG, positions: [], permissions: [] }) as any;

const text = (name: string) => ({ name, type: 'text' as const });
const PLATFORM_GLOBAL = { enabled: false };
const authzObjects = [
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_user', label: 'User', tenancy: PLATFORM_GLOBAL, fields: { id: { ...text('id'), primaryKey: true }, email: text('email') } } },
  { owner: '@objectstack/plugin-auth', def: { name: 'sys_member', label: 'Member', tenancy: PLATFORM_GLOBAL, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), organization_id: text('organization_id'), role: text('role') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_position', label: 'User Position', tenancy: PLATFORM_GLOBAL, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), position: text('position'), organization_id: text('organization_id') } } },
  { owner: '@objectstack/plugin-security', def: { name: 'sys_user_permission_set', label: 'User Permission Set', tenancy: PLATFORM_GLOBAL, fields: { id: { ...text('id'), primaryKey: true }, user_id: text('user_id'), permission_set: text('permission_set'), organization_id: text('organization_id') } } },
] as const;

const statusField = {
  name: 'approval_status', type: 'select' as const, defaultValue: 'draft',
  options: ['draft', 'pending', 'returned', 'approved', 'rejected', 'recalled'].map((value) => ({ label: value, value })),
};
const fields = { name: text('name'), approval_status: statusField, stage: text('stage') };
/** Closes on its approval's outcome, both ways. */
const invoice = { name: 'crm_invoice', label: 'Invoice', fields, closedStates: { approval_status: ['approved', 'rejected'] } };
/** Closes only on a value of its own, on another field than the approval's. */
const ticket = { name: 'crm_ticket', label: 'Ticket', fields, closedStates: { stage: ['done'] } };
/** Declares no closed state: the control, held as on `main`. */
const memo = { name: 'crm_memo', label: 'Memo', fields };
/** Declares no closed state when its approval opens; the test declares one afterwards. */
const late = { name: 'crm_late', label: 'Late', fields };
const lateClosing = { ...late, closedStates: { stage: ['done'] } };
/** A line of the invoice. */
const invoiceLine = {
  name: 'crm_invoice_line', label: 'Invoice Line',
  fields: { name: text('name'), invoice: { name: 'invoice', type: 'master_detail' as const, reference: 'crm_invoice' } },
};
/** A product whose delete cascades into the invoice's bundle lines. */
const product = { name: 'crm_product', label: 'Product', fields: { name: text('name') } };
const bundleLine = {
  name: 'crm_bundle_line', label: 'Bundle Line',
  fields: {
    name: text('name'),
    invoice: { name: 'invoice', type: 'master_detail' as const, reference: 'crm_invoice' },
    product: { name: 'product', type: 'lookup' as const, reference: 'crm_product', deleteBehavior: 'cascade' as const },
  },
};

const step = (id: string, approver: string, extra: Record<string, unknown> = {}) => ({
  id, type: 'approval', label: id,
  config: { approvers: [{ type: 'user', value: approver }], approvalStatusField: 'approval_status', ...extra },
});
const probe = { id: 'probe', type: 'mark', label: 'Probe' };
const START = { id: 'start', type: 'start', label: 'Start' };
const END = { id: 'end', type: 'end', label: 'End' };
const edge = (source: string, target: string, label?: string, type?: string) =>
  ({ id: `${source}_${target}_${label ?? type ?? ''}`, source, target, ...(label ? { label } : {}), ...(type ? { type } : {}) });
const flow = (name: string, nodes: unknown[], edges: unknown[]) =>
  ({ name, label: name, type: 'autolaunched', nodes: [START, ...nodes, END], edges });
const decided = (a: string, b: string) => [edge(a, b, 'approve'), edge(a, 'end', 'reject')];

const FLOWS = [
  // A probe between the two steps.
  flow('two_probe', [step('first', 'approver'), probe, step('second', 'approver2')],
    [edge('start', 'first'), ...decided('first', 'probe'), edge('probe', 'second'), ...decided('second', 'end')]),
  // The same, under a node that leaves the record open while its request is pending.
  flow('unlocked_probe', [step('first', 'approver', { lockRecord: false }), probe, step('second', 'approver2')],
    [edge('start', 'first'), ...decided('first', 'probe'), edge('probe', 'second'), ...decided('second', 'end')]),
  // A probe after the only step.
  flow('only_probe', [step('only', 'approver'), probe],
    [edge('start', 'only'), ...decided('only', 'probe'), edge('probe', 'end')]),
  // Two levels of runs: the root delegates to a middle run, which delegates the
  // first step and then probes, as the middle run, after the child's decision.
  flow('child_one_step', [step('only', 'approver')], [edge('start', 'only'), edge('only', 'end', 'approve'), edge('only', 'end', 'reject')]),
  flow('mid_probe', [{ id: 'inner', type: 'subflow', label: 'Inner', config: { flowName: 'child_one_step' } }, probe],
    [edge('start', 'inner'), edge('inner', 'probe'), edge('probe', 'end')]),
  flow('root_mid_probe', [{ id: 'mid', type: 'subflow', label: 'Middle', config: { flowName: 'mid_probe' } }, step('second', 'approver2')],
    [edge('start', 'mid'), edge('mid', 'second'), ...decided('second', 'end')]),
  // Two steps, the second of which can be sent back for revision.
  flow('two_revise', [step('first', 'approver'), step('second', 'approver2'), { id: 'revise', type: APPROVAL_REVISE_NODE_TYPE, label: 'Revise' }],
    [edge('start', 'first'), ...decided('first', 'second'), edge('second', 'end', 'approve'), edge('second', 'end', 'reject'),
      edge('second', 'revise', 'revise'), { id: 'back', source: 'revise', target: 'second', label: 'resubmit', type: 'back' }]),
  flow('two_step', [step('first', 'approver'), step('second', 'approver2')],
    [edge('start', 'first'), ...decided('first', 'second'), ...decided('second', 'end')]),
];

describe('[ADR-0162 D5, item 8] the hold: a document is held through every passage of its approval', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  /** What runs while the `probe` node executes: inside the passage that reached it, with the run's context. */
  let during: ((context: any) => Promise<void>) | undefined;

  afterEach(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  beforeEach(async () => {
    during = undefined;
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    automation = kernel.getService<AutomationEngine>('automation');

    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    for (const def of [invoice, ticket, memo, late, invoiceLine, product, bundleLine,
      SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
      ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    for (const o of authzObjects) ql.registry.registerObject(o.def as any, o.owner);
    ql.registry.registerObject(
      { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: text('name'), slug: text('slug') } } as any,
      '@objectstack/plugin-auth',
    );
    await ql.syncSchemas();
    await ql.insert('sys_organization', { id: ORG, name: 'Default Organization', slug: 'default' }, { context: SYS });
    for (const id of ['owner', 'approver', 'approver2']) {
      await ql.insert('sys_user', { id, email: `${id}@example.test` }, { context: SYS });
      await ql.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: ORG, role: 'member' }, { context: SYS });
    }
    const quiet = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
    svc = new ApprovalService({ engine: ql, logger: quiet as any });
    svc.noteSweepClockScheduled();
    svc.attachMessaging({ emit: async () => {} } as any);
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, quiet as any);
    bindApprovalLockHook(ql as any, quiet as any);
    bindDetailRowLockHook(ql as any, quiet as any);
    bindRecordDeleteCancelHook(ql as any, svc, quiet as any);
    (automation as any).registerNodeExecutor({
      type: 'mark',
      descriptor: { type: 'mark', supportsPause: false },
      async execute(node: any, _variables: any, context: any) {
        if (node.id === 'probe') await during?.(context);
        return { success: true };
      },
    });
    for (const f of FLOWS) automation.registerFlow(f.name, f as any);
  });

  const read = async (object: string, id: string) => (await ql.find(object, { where: { id }, context: SYS }))[0];
  const requestsOn = async (id: string) =>
    (await ql.find('sys_approval_request', { where: { record_id: id }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS })) as any[];
  const marks = async (id: string) => (await requestsOn(id)).map((r) => r.unjudged_since != null);
  const seed = (object: string, id: string) =>
    ql.insert(object, { id, name: id, organization_id: ORG }, { context: { isSystem: true, tenantId: ORG } });
  const start = async (name: string, object: string, id: string) => {
    await seed(object, id);
    return automation.execute(name, { object, record: await read(object, id), userId: 'owner' } as any) as Promise<any>;
  };
  const decide = async (id: string, decision: 'approve' | 'reject', who: string) =>
    svc.decide(String((await requestsOn(id)).find((r) => r.status === 'pending').id), { decision, actorId: who, ...(decision === 'reject' ? { comment: 'no' } : {}) } as any, asPerson(who));
  const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: v as T, code: undefined as string | undefined }), (e: any) => ({ ok: undefined, code: String(e?.code ?? e?.message ?? e) }));
  /** A caller's edit of the record: no run behind it. */
  const callerEdit = (object: string, id: string, stage = 'edited by a caller') =>
    settle(ql.update(object, { id, stage }, { context: asPerson('owner') }));
  /** A write by the run whose node is executing, as a data node makes it. */
  const runEdit = (context: any, object: string, id: string, stage = 'edited by the run') =>
    settle(ql.update(object, { id, stage }, { context: resolveRunDataContext(context) as any }));
  /** Run `fn` with no door judging: the shape a process that died after the door's own action leaves. */
  const withoutDoor = async <T>(fn: () => Promise<T>): Promise<T> => {
    const judge = (svc as any).judgeApprovalAfterDoor;
    (svc as any).judgeApprovalAfterDoor = async () => 'undetermined';
    try { return await fn(); } finally { (svc as any).judgeApprovalAfterDoor = judge; }
  };

  describe('a caller is held through the passage', () => {
    it('between two steps: a caller\'s edit is refused, the run\'s own write lands, and the field reads pending', async () => {
      await start('two_probe', 'crm_invoice', 'i_between');
      const seen: unknown[] = [];
      during = async (context) => {
        seen.push(['caller', (await callerEdit('crm_invoice', 'i_between')).code]);
        seen.push(['run', (await runEdit(context, 'crm_invoice', 'i_between')).code]);
        seen.push(['field', (await read('crm_invoice', 'i_between')).approval_status]);
        seen.push(['marks', await marks('i_between')]);
      };
      await decide('i_between', 'approve', 'approver');
      expect(seen).toEqual([['caller', 'RECORD_LOCKED'], ['run', undefined], ['field', 'pending'], ['marks', [true]]]);
      expect((await read('crm_invoice', 'i_between')).stage).toBe('edited by the run');
      expect((await requestsOn('i_between')).map((r) => r.status), 'the approval went on').toEqual(['approved', 'pending']);
    });

    it('after the last decision, until the approval is over: a caller\'s edit is refused', async () => {
      await start('only_probe', 'crm_invoice', 'i_after');
      let caller: string | undefined = 'not reached';
      during = async () => { caller = (await callerEdit('crm_invoice', 'i_after')).code; };
      await decide('i_after', 'approve', 'approver');
      expect(caller).toBe('RECORD_LOCKED');
      expect((await read('crm_invoice', 'i_after')).approval_status, 'the outcome, once the approval is over').toBe('approved');
      expect(await marks('i_after')).toEqual([false]);
    });

    it('an approval whose field the object does not close on, on an object that closes only on a value of its own: held too', async () => {
      await start('two_probe', 'crm_ticket', 't_between');
      const seen: unknown[] = [];
      during = async () => {
        seen.push((await callerEdit('crm_ticket', 't_between')).code);
        seen.push((await read('crm_ticket', 't_between')).approval_status);
      };
      await decide('t_between', 'approve', 'approver');
      expect(seen, 'held, and its outcome written at once').toEqual(['RECORD_LOCKED', 'approved']);
    });

    it('CONTROL: an object that declares no closed state is not held between two steps, as on main', async () => {
      await start('two_probe', 'crm_memo', 'm_between');
      let caller: string | undefined = 'not reached';
      during = async () => { caller = (await callerEdit('crm_memo', 'm_between')).code; };
      await decide('m_between', 'approve', 'approver');
      expect(caller).toBeUndefined();
      expect((await read('crm_memo', 'm_between')).stage).toBe('edited by a caller');
    });

    it('a write that carries only the mirror field passes, as it does while a request is pending', async () => {
      await start('two_probe', 'crm_ticket', 't_mirror');
      // A writer that stamps no `updated_by`: the only shape whose write
      // carries the mirror field alone (a person's write carries `updated_by`
      // as well, and is refused in both states).
      const unattributed = { tenantId: ORG, positions: [], permissions: [] } as any;
      const mirrorWrite = (ctx: any, value: string) =>
        settle(ql.update('crm_ticket', { id: 't_mirror', approval_status: value }, { context: ctx }));
      const pending = [(await mirrorWrite(unattributed, 'pending')).code, (await mirrorWrite(asPerson('owner'), 'pending')).code];
      let passage: unknown[] = [];
      during = async () => { passage = [(await mirrorWrite(unattributed, 'pending')).code, (await mirrorWrite(asPerson('owner'), 'pending')).code]; };
      await decide('t_mirror', 'approve', 'approver');
      expect(pending).toEqual([undefined, 'RECORD_LOCKED']);
      expect(passage).toEqual(pending);
    });

    it('a node that declares lockRecord: false: a caller\'s edit lands while its request is pending, and is refused after its decision', async () => {
      await start('unlocked_probe', 'crm_invoice', 'i_unlocked');
      expect((await callerEdit('crm_invoice', 'i_unlocked', 'while pending')).code).toBeUndefined();
      let caller: string | undefined = 'not reached';
      during = async () => { caller = (await callerEdit('crm_invoice', 'i_unlocked')).code; };
      await decide('i_unlocked', 'approve', 'approver');
      expect(caller).toBe('RECORD_LOCKED');
    });

    it('a line of the record: a caller\'s line write is refused in the passage, and the run\'s lands', async () => {
      await start('two_probe', 'crm_invoice', 'i_lines');
      const seen: unknown[] = [];
      during = async (context) => {
        seen.push((await settle(ql.insert('crm_invoice_line', { id: 'l_caller', name: 'x', invoice: 'i_lines', organization_id: ORG }, { context: asPerson('owner') }))).code);
        seen.push((await settle(ql.insert('crm_invoice_line', { id: 'l_run', name: 'y', invoice: 'i_lines', organization_id: ORG }, { context: resolveRunDataContext(context) as any }))).code);
      };
      await decide('i_lines', 'approve', 'approver');
      expect(seen).toEqual(['RECORD_LOCKED', undefined]);
      expect((await ql.find('crm_invoice_line', { where: { invoice: 'i_lines' }, context: SYS })).map((l: any) => l.id)).toEqual(['l_run']);
    });
  });

  describe('the approval\'s own runs pass, known by their root run', () => {
    it('a node of a middle run, after the step its child decided: its write lands, and a caller\'s is refused', async () => {
      await start('root_mid_probe', 'crm_invoice', 'i_mid');
      const seen: unknown[] = [];
      let runs: { run?: string; root?: string } = {};
      during = async (context) => {
        const data = resolveRunDataContext(context) as any;
        runs = { run: data.flowRunId, root: data.flowRootRunId };
        seen.push(['run', (await runEdit(context, 'crm_invoice', 'i_mid')).code]);
        seen.push(['caller', (await callerEdit('crm_invoice', 'i_mid')).code]);
        // The same run's write without the root run it carries: the run is
        // none the request names, so only the root run lets it through.
        seen.push(['run without its root', (await settle(ql.update('crm_invoice', { id: 'i_mid', stage: 'x' }, { context: { ...data, flowRootRunId: undefined } }))).code]);
      };
      await decide('i_mid', 'approve', 'approver');
      const [first] = await requestsOn('i_mid');
      expect(runs.root, 'the write carries the root run the request records').toBe(String(first.root_run_id));
      expect([first.flow_run_id, first.root_run_id, first.record_run_id].map(String), 'the middle run is none the request names').not.toContain(runs.run);
      expect(seen).toEqual([['run', undefined], ['caller', 'RECORD_LOCKED'], ['run without its root', 'RECORD_LOCKED']]);
      expect((await requestsOn('i_mid')).map((r) => r.status), 'the approval went on to its second step').toEqual(['approved', 'pending']);
    });

    it('a hook\'s write-back carries the run where the hook writes through its own api, and is refused where it writes outside it', async () => {
      await start('two_probe', 'crm_invoice', 'i_hook');
      ql.registerHook('afterUpdate', async (ctx: any) => {
        const stage = ctx?.input?.data?.stage;
        if (stage === 'through the api') await ctx.api.object('crm_invoice').update({ id: 'i_hook', name: 'written back' });
        if (stage === 'outside the run') await ql.update('crm_invoice', { id: 'i_hook', name: 'written back' }, { context: asPerson('owner') });
      }, { object: 'crm_invoice', packageId: 'hold-test-hook' } as any);
      const seen: unknown[] = [];
      during = async (context) => {
        seen.push((await runEdit(context, 'crm_invoice', 'i_hook', 'outside the run')).code);
        seen.push((await runEdit(context, 'crm_invoice', 'i_hook', 'through the api')).code);
      };
      await decide('i_hook', 'approve', 'approver');
      expect(seen).toEqual(['RECORD_LOCKED', undefined]);
      expect((await read('crm_invoice', 'i_hook')).name).toBe('written back');
    });

    it('a cascade into a line: a caller\'s delete of the other master is refused, and the run\'s lands', async () => {
      await start('two_probe', 'crm_invoice', 'i_cascade');
      for (const id of ['p_caller', 'p_run']) await ql.insert('crm_product', { id, name: id, organization_id: ORG }, { context: SYS });
      for (const p of ['p_caller', 'p_run']) {
        await ql.insert('crm_bundle_line', { id: `b_${p}`, name: p, invoice: 'i_cascade', product: p, organization_id: ORG }, { context: SYS });
      }
      const seen: unknown[] = [];
      during = async (context) => {
        seen.push((await settle(ql.delete('crm_product', { where: { id: 'p_caller' }, context: asPerson('owner') } as any))).code);
        seen.push((await settle(ql.delete('crm_product', { where: { id: 'p_run' }, context: resolveRunDataContext(context) } as any))).code);
      };
      await decide('i_cascade', 'approve', 'approver');
      expect(seen).toEqual(['RECORD_LOCKED', undefined]);
      expect((await ql.find('crm_bundle_line', { where: { invoice: 'i_cascade' }, context: SYS })).map((l: any) => l.id)).toEqual(['b_p_caller']);
    });
  });

  describe('what the hold keeps of the pending lock', () => {
    it('the revise window that follows an earlier step\'s decision is open to every caller who may edit, a mark left behind included', async () => {
      await start('two_revise', 'crm_invoice', 'i_revise');
      await decide('i_revise', 'approve', 'approver');
      const [first, second] = await requestsOn('i_revise');
      await svc.sendBack(String(second.id), { actorId: 'approver2' } as any, asPerson('approver2'));
      expect((await requestsOn('i_revise')).map((r) => r.status)).toEqual(['approved', 'returned']);
      // A mark the opening of the second request did not clear.
      await ql.update('sys_approval_request', { id: first.id, unjudged_since: new Date().toISOString() }, { context: SYS });
      expect((await callerEdit('crm_invoice', 'i_revise')).code).toBeUndefined();
    });

    it('a caller\'s delete in a passage lands and ends the approval: marked abandoned, its marks cleared, nothing written', async () => {
      await start('only_probe', 'crm_invoice', 'i_delete');
      let deleted: string | undefined = 'not reached';
      during = async () => { deleted = (await settle(ql.delete('crm_invoice', { where: { id: 'i_delete' }, context: asPerson('owner') } as any))).code; };
      await settle(decide('i_delete', 'approve', 'approver'));
      expect(deleted).toBeUndefined();
      expect(await read('crm_invoice', 'i_delete')).toBeUndefined();
      const [only] = await requestsOn('i_delete');
      expect(only.status).toBe('approved');
      expect(only.unjudged_since).toBeNull();
      expect(JSON.parse(only.node_config_json).__abandoned?.reason).toBe('the record was deleted.');
      expect((await svc.reconcileMarkedApprovals()).scanned, 'the reconciler has nothing to try again').toBe(0);
    });

    it('the approvals-family read answers for a pending request only, as published: not locked in a passage', async () => {
      await start('two_probe', 'crm_invoice', 'i_read');
      let answer: unknown;
      during = async () => { answer = await svc.getRecordLock('crm_invoice', 'i_read', asPerson('owner')); };
      await decide('i_read', 'approve', 'approver');
      expect(answer).toEqual({ locked: false });
      expect(await svc.getRecordLock('crm_invoice', 'i_read', asPerson('owner')), 'its next request pending').toEqual({ locked: true, lockSource: 'record' });
    });

    it('an approval that opened before the object declared closedStates is not held', async () => {
      await start('two_probe', 'crm_late', 'x_late');
      ql.registry.registerObject(lateClosing as any, 'approvals-test', 'approvals-test');
      let caller: string | undefined = 'not reached';
      during = async () => { caller = (await callerEdit('crm_late', 'x_late')).code; };
      await decide('x_late', 'approve', 'approver');
      expect(await marks('x_late')).toEqual([false, false]);
      expect(caller).toBeUndefined();
    });

    it('a process that dies in a passage leaves the document held, and the reconciler ends the hold', async () => {
      await start('two_step', 'crm_ticket', 't_died');
      await decide('t_died', 'approve', 'approver');
      await withoutDoor(() => decide('t_died', 'approve', 'approver2'));
      expect(await marks('t_died')).toEqual([false, true]);
      expect((await callerEdit('crm_ticket', 't_died')).code, 'held while nobody judged the approval').toBe('RECORD_LOCKED');

      expect((await svc.reconcileMarkedApprovals()).judged).toEqual({ finished: 1 });
      expect(await marks('t_died')).toEqual([false, false]);
      expect((await callerEdit('crm_ticket', 't_died')).code, 'the hold ended with the judgement').toBeUndefined();
    });
  });
});
