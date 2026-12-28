// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40798, ruling 7626593042] Two processes of one deployment: two kernels,
 * each with its own ObjectQL, automation engine and approvals service, over
 * ONE database and ONE cluster KV (a driver whose state both processes see).
 * The first process resumes a run; the second judges the approval twice
 * inside that passage. Before #40798 the second read the run as gone, and its
 * second judgement ended the hold between the two steps early. The first
 * process now keeps a shared mark for the run it resumes, so the second reads
 * it as running and cannot tell, and nothing is placed. With the in-process
 * cluster driver nothing is shared, as before.
 *
 * Real kernels, real ObjectQL, real automation engines, real approval node,
 * driver-sql on one better-sqlite3 file.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RESUME_OPERATOR_ADMISSION } from '@objectstack/spec/contracts';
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
/** Declares closed states, on another field than the approval's: its approval holds nothing back. */
const ticket = { name: 'crm_ticket', label: 'Ticket', fields, closedStates: { stage: ['done'] } };

const step = (id: string, approver: string) => ({
  id, type: 'approval', label: id,
  config: { approvers: [{ type: 'user', value: approver }], approvalStatusField: 'approval_status' },
});
const mark = (id: string) => ({ id, type: 'mark', label: id });
const START = { id: 'start', type: 'start', label: 'Start' };
const END = { id: 'end', type: 'end', label: 'End' };
const edge = (source: string, target: string, label?: string) => ({ id: `${source}_${target}_${label ?? ''}`, source, target, ...(label ? { label } : {}) });
/** The signal of an operator, who may continue a timed wait before its time. */
const OPERATOR = { [RESUME_OPERATOR_ADMISSION]: async () => true };
const WAIT = { id: 'hold', type: 'wait', label: 'Hold', waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } };
const WAIT_BETWEEN = {
  name: 'wait_between', label: 'wait_between', type: 'autolaunched',
  nodes: [START, step('first', 'approver'), WAIT, mark('probe'), step('second', 'approver2'), END],
  edges: [edge('start', 'first'), edge('first', 'hold', 'approve'), edge('first', 'end', 'reject'), edge('hold', 'probe'), edge('probe', 'second'),
    edge('second', 'end', 'approve'), edge('second', 'end', 'reject')],
};

/** A cluster KV both processes reach (the contract `IKV`: versions, TTL in seconds, `ifVersion`). */
function sharedKV() {
  const rows = new Map<string, { value: unknown; version: bigint; expiresAt?: number }>();
  const live = (key: string) => {
    const e = rows.get(key);
    if (e?.expiresAt !== undefined && Date.now() >= e.expiresAt) { rows.delete(key); return undefined; }
    return e;
  };
  const mismatch = (key: string) => Object.assign(new Error(`version mismatch on ${key}`), { name: 'VersionMismatchError' });
  const kv = {
    keys: () => [...rows.keys()].filter((k) => live(k)),
    async get(key: string) { const e = live(key); return e && { key, value: e.value, version: e.version, expiresAt: e.expiresAt }; },
    async set(key: string, value: unknown, opts: { ttl?: number; ifVersion?: bigint } = {}) {
      const current = live(key)?.version ?? 0n;
      if (opts.ifVersion !== undefined && opts.ifVersion !== current) throw mismatch(key);
      const e = { value, version: current + 1n, ...(opts.ttl ? { expiresAt: Date.now() + opts.ttl * 1000 } : {}) };
      rows.set(key, e);
      return { key, ...e };
    },
    async delete(key: string, opts: { ifVersion?: bigint } = {}) {
      const e = live(key);
      if (!e) return false;
      if (opts.ifVersion !== undefined && opts.ifVersion !== e.version) throw mismatch(key);
      rows.delete(key);
      return true;
    },
    async cas(key: string, expected: bigint, next: unknown, opts: { ttl?: number } = {}) {
      try { return await kv.set(key, next, { ...opts, ifVersion: expected }); } catch { return undefined; }
    },
    async close() {},
  };
  return kv;
}

const quiet = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

interface Process { kernel: ObjectKernel; ql: ObjectQL; automation: AutomationEngine; svc: ApprovalService }

describe('[#40798] a run one process is resuming, judged twice by the reconciler of another', () => {
  let dir: string;
  let kv: ReturnType<typeof sharedKV>;
  let during: Map<string, () => Promise<void>>;
  let processes: Process[];

  /** One process: its own kernel over the shared database file, with a cluster service of `driver` over the shared KV. */
  const boot = async (driverName: string, sync: boolean): Promise<Process> => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use({
      name: 'test.cluster', type: 'standard' as const, version: '1.0.0',
      async init(ctx: any) { ctx.registerService('cluster', { driver: driverName, nodeId: `node_${processes.length}`, kv }); },
      async start() {},
    } as never);
    await kernel.use(new AutomationServicePlugin());
    await kernel.bootstrap();
    const ql = kernel.getService<ObjectQL>('objectql');
    const automation = kernel.getService<AutomationEngine>('automation');
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'shared.db') }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    for (const def of [ticket, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation, SysApprovalToken]) {
      ql.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    for (const o of authzObjects) ql.registry.registerObject(o.def as any, o.owner);
    ql.registry.registerObject({ name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: text('name'), slug: text('slug') } } as any, '@objectstack/plugin-auth');
    if (sync) await ql.syncSchemas();
    const svc = new ApprovalService({ engine: ql, logger: quiet as any });
    svc.noteSweepClockScheduled();
    svc.attachMessaging({ emit: async () => {} } as any);
    svc.attachAutomation(automation as any);
    registerApprovalNode(automation as any, svc, quiet as any);
    (automation as any).registerNodeExecutor({
      type: 'mark', descriptor: { type: 'mark', supportsPause: false },
      async execute(node: any) { await during.get(node.id)?.(); return { success: true }; },
    });
    automation.registerFlow(WAIT_BETWEEN.name, WAIT_BETWEEN as any);
    const proc = { kernel, ql, automation, svc };
    processes.push(proc);
    return proc;
  };

  /** Both processes, the first one seeding the shared database. */
  const deployment = async (driverName: string) => {
    const first = await boot(driverName, true);
    await first.ql.insert('sys_organization', { id: ORG, name: 'Default Organization', slug: 'default' }, { context: SYS });
    for (const id of ['owner', 'approver', 'approver2']) {
      await first.ql.insert('sys_user', { id, email: `${id}@example.test` }, { context: SYS });
      await first.ql.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: ORG, role: 'member' }, { context: SYS });
    }
    const second = await boot(driverName, true);
    return { first, second };
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'os-40798-'));
    kv = sharedKV();
    during = new Map();
    processes = [];
  });

  afterEach(async () => {
    for (const p of processes) { try { await p.kernel.shutdown(); } catch { /* noop */ } }
    rmSync(dir, { recursive: true, force: true });
  });

  const requestsOn = async (p: Process, id: string) =>
    (await p.ql.find('sys_approval_request', { where: { record_id: id }, orderBy: [{ field: 'created_at', order: 'asc' }], context: SYS })) as any[];
  const marks = async (p: Process, id: string) => (await requestsOn(p, id)).map((r) => r.unjudged_since != null);
  const age = async (p: Process, id: string) => {
    const past = new Date(Date.now() - 2 * RECONCILER_AGE_BOUND_MS).toISOString();
    for (const r of await requestsOn(p, id)) if (r.unjudged_since != null) await p.ql.update('sys_approval_request', { id: r.id, unjudged_since: past }, { context: SYS });
  };
  /** Start the ticket's approval in `p`, approve its first step there, and age the marks past the bound. */
  const parkedPastTheBound = async (p: Process, id: string) => {
    await p.ql.insert('crm_ticket', { id, name: id, organization_id: ORG }, { context: { isSystem: true, tenantId: ORG } });
    const record = (await p.ql.find('crm_ticket', { where: { id }, context: SYS }))[0];
    await p.automation.execute('wait_between', { object: 'crm_ticket', record, userId: 'owner' } as any);
    const pending = (await requestsOn(p, id)).find((r) => r.status === 'pending');
    await p.svc.decide(String(pending.id), { decision: 'approve', actorId: 'approver' } as any, { userId: 'approver', positions: [], permissions: [] } as any);
    await age(p, id);
    return String((await requestsOn(p, id))[0].record_run_id);
  };
  /** Inside the first process's passage, the second reads the run and judges, twice. */
  const judgedTwiceInside = (other: Process, runId: string, id: string, inside: unknown[], between?: () => Promise<void>) => {
    during.set('probe', async () => {
      for (let i = 0; i < 2; i++) {
        if (i === 1) await between?.();
        const readAs = [
          (await other.automation.getRun(runId))?.status ?? null,
          await other.automation.getRun(runId, { strict: true }).then((r) => r?.status ?? null, (e: Error) => `threw: ${e.message}`),
        ];
        inside.push({ readAs, judged: (await other.svc.reconcileMarkedApprovals()).judged, marks: await marks(other, id) });
      }
    });
  };

  it('the other process reads the resuming run as running on both judgements, cannot tell, and leaves the mark', async () => {
    const { first, second } = await deployment('test-shared');
    const runId = await parkedPastTheBound(first, 't_shared');
    expect((await second.svc.reconcileMarkedApprovals()).judged, 'parked at the wait: in progress from the other process').toEqual({ in_progress: 1 });

    const inside: unknown[] = [];
    judgedTwiceInside(second, runId, 't_shared', inside);
    await first.automation.resume(runId, OPERATOR);
    expect(inside).toEqual([
      { readAs: ['running', 'running'], judged: { undetermined: 1 }, marks: [true] },
      { readAs: ['running', 'running'], judged: { undetermined: 1 }, marks: [true] },
    ]);
    expect((await requestsOn(first, 't_shared')).map((r) => [r.flow_node_id, r.status]), 'the run went on to its second step').toEqual([['first', 'approved'], ['second', 'pending']]);
    expect(kv.keys(), 'the mark is withdrawn once the run parks again').toEqual([]);
    expect((await second.automation.getRun(runId))?.status, 'parked again: the other process reads the pause row').toBe('paused');
  });

  it('a mark nobody renews any more lapses: the other process reads the stored rows again and places the run as before', async () => {
    const { first, second } = await deployment('test-shared');
    const runId = await parkedPastTheBound(first, 't_lapsed');
    const inside: unknown[] = [];
    // Between the two judgements the mark lapses, as it does when the
    // resuming process dies: from then on only the stored rows speak.
    judgedTwiceInside(second, runId, 't_lapsed', inside, async () => { for (const k of kv.keys()) await kv.delete(k); });
    await first.automation.resume(runId, OPERATOR);
    expect(inside).toEqual([
      { readAs: ['running', 'running'], judged: { undetermined: 1 }, marks: [true] },
      { readAs: [null, null], judged: { undetermined: 1 }, marks: [true] },
    ]);
  });

  it('with the in-process cluster driver nothing is shared: the second judgement places the run, as before', async () => {
    const { first, second } = await deployment('memory');
    const runId = await parkedPastTheBound(first, 't_memory');
    const inside: unknown[] = [];
    judgedTwiceInside(second, runId, 't_memory', inside);
    await first.automation.resume(runId, OPERATOR);
    expect(inside).toEqual([
      { readAs: [null, null], judged: { undetermined: 1 }, marks: [true] },
      { readAs: [null, null], judged: { ended: 1 }, marks: [false] },
    ]);
    expect(kv.keys()).toEqual([]);
  });
});
