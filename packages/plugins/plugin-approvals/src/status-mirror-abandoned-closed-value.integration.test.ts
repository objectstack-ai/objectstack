// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5, Execution item 7, "The mirror"] An abandoned approval never
 * writes a closed value — ruling record 7201405662, 「平台堵住：撤回不恢复关闭值」.
 *
 * On every transition that abandons a request, where the object's
 * `closedStates` lists any value for the mirror field, the mirror:
 *  - writes `recalled` where the field declares it and the object does not
 *    close on it;
 *  - otherwise goes down the order: the value held at submit, the field's
 *    declared default, empty — passing over a closed value at each step, and
 *    on a required field an empty value at submit for the default;
 *  - leaves alone a closed value the approval did not write, judged by one
 *    probe of the request table on the request's root run and record; where
 *    it cannot tell (no root run, or a request with none opened since the
 *    approval's run started), it goes down the order.
 *
 * The writers that abandon a request are counted by transition (N20): the
 * submitter's recall of a pending request, the submitter's recall in the
 * revise window, the override arm of `recall` taken by an administrator and
 * by a system context, and the dead-run sweep. Each test records the value
 * the field keeps.
 *
 * Driven on the real data engine (ObjectQL, its validator, SQLite through
 * `SqlDriver`, the plugin's own objects synced) and the real automation
 * engine with the approval node, the `request-root-run` harness. "Another
 * writer" is a system write of the record while the request is pending.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationEngine, InMemorySuspendedRunStore, installBuiltinNodes } from '@objectstack/service-automation';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { registerApprovalNode } from './approval-node.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { readsBatchItems } from './batch-items.testkit.js';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;
const ADMIN = { userId: 'u_root', posture: 'PLATFORM_ADMIN', positions: [], permissions: [] } as any;
const SUBMITTER = 'u_sub';
const ORG = 'org_default';
const silentBase = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
const silent: any = { ...silentBase, child() { return silent; } };

/** Records every level, so a line the mirror owes (N21) is measurable. */
function recordingLogger() {
  const lines: Array<{ level: string; msg: string; meta?: any }> = [];
  const mk = (level: string) => (msg: unknown, ...rest: unknown[]) => {
    lines.push({ level, msg: String(msg), meta: rest.find((r) => r && typeof r === 'object') });
  };
  const self: any = { lines, info: mk('info'), warn: mk('warn'), error: mk('error'), debug: mk('debug'), child() { return self; } };
  return self;
}

const STATUSES = ['draft', 'pending', 'approved', 'rejected', 'returned'];
const option = (value: string) => ({ label: value, value });
const text = (name: string) => ({ name, label: name, type: 'text' as const });

/** An object whose `approval_status` select is shaped by `field`, closing on `closed` (none: no `closedStates`). */
function doc(name: string, field: Record<string, unknown>, closed?: string[], values: string[] = STATUSES) {
  return {
    name, label: name,
    fields: {
      id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
      name: text('name'),
      approval_status: { name: 'approval_status', label: 'Status', type: 'select' as const, options: values.map(option), ...field },
    },
    ...(closed ? { closedStates: { approval_status: closed } } : {}),
  };
}

const OBJECTS = [
  doc('doc_main', { defaultValue: 'draft' }, ['approved']),
  doc('doc_open_recalled', { defaultValue: 'draft' }, ['approved'], [...STATUSES, 'recalled']),
  doc('doc_closed_recalled', { defaultValue: 'draft' }, ['approved', 'recalled'], [...STATUSES, 'recalled']),
  doc('doc_default_closed', { defaultValue: 'approved' }, ['approved']),
  doc('doc_no_default', {}, ['approved']),
  doc('doc_required', { defaultValue: 'draft', required: true }, ['approved']),
  doc('doc_own_values', { defaultValue: 'draft' }, ['paid'], [...STATUSES, 'paid']),
  doc('doc_paid', { defaultValue: 'draft' }, ['approved', 'paid'], [...STATUSES, 'paid']),
  doc('doc_control', { defaultValue: 'draft' }),
  // A field that cannot show `pending`: an approval not judged at its opening,
  // where an earlier step's outcome stays on the field while a later step waits.
  doc('doc_no_pending', { defaultValue: 'draft' }, ['approved'], STATUSES.filter((v) => v !== 'pending')),
  // A field that holds a list of statuses, with a list as its default.
  doc('doc_list_closing', { multiple: true, defaultValue: ['draft'] }, ['approved']),
  doc('doc_list', { multiple: true, defaultValue: ['draft'] }, undefined, STATUSES.filter((v) => v !== 'pending')),
  // N17: an empty put-back on each kind of required field, no default.
  doc('doc_req_editable', { required: true }, ['approved']),
  doc('doc_req_readonly', { required: true, readonly: true }, ['approved']),
  doc('doc_req_system', { required: true, system: true }, ['approved']),
  doc('doc_req_when_shown', { required: true, visibleWhen: 'has(record.name) && record.name != null' }, ['approved']),
];

const step = (id: string, approver: string) => ({
  id, type: 'approval', label: id,
  config: { approvers: [{ type: 'user', value: approver }], approvalStatusField: 'approval_status' },
});
/** One step with a revise window (ADR-0044). */
const ONE = {
  name: 'one', label: 'One step', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    step('review', 'u_mgr'),
    { id: 'wait_revision', type: APPROVAL_REVISE_NODE_TYPE, label: 'Awaiting revision' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'review' },
    { id: 'e2', source: 'review', target: 'end', label: 'approve' },
    { id: 'e3', source: 'review', target: 'end', label: 'reject' },
    { id: 'e4', source: 'review', target: 'wait_revision', label: 'revise' },
    { id: 'e5', source: 'wait_revision', target: 'review', label: 'resubmit', type: 'back' },
  ],
};
const chain = (name: string, nodes: any[]) => ({
  name, label: name, type: 'autolaunched',
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...nodes, { id: 'end', type: 'end', label: 'End' }],
  edges: [
    { id: 'cstart', source: 'start', target: nodes[0].id },
    ...nodes.flatMap((n, i) => {
      const next = nodes[i + 1]?.id ?? 'end';
      return n.type === 'approval'
        ? [{ id: `c${i}a`, source: n.id, target: next, label: 'approve' }, { id: `c${i}r`, source: n.id, target: 'end', label: 'reject' }]
        : [{ id: `c${i}`, source: n.id, target: next }];
    }),
  ],
});
/** Two steps in one run. */
const TWO = chain('two', [step('first', 'u_mgr'), step('second', 'u_exec')]);
/** The earlier step in a `subflow` child, the abandoned one in the parent. */
const CHILD_FIRST_BODY = chain('child_first_body', [step('first', 'u_mgr')]);
const CHILD_FIRST = chain('child_first', [{ id: 'sub', type: 'subflow', label: 'First, in a child', config: { flowName: 'child_first_body' } }, step('second', 'u_exec')]);
/** The earlier step in the parent, the abandoned one in a `subflow` child. */
const PARENT_FIRST_BODY = chain('parent_first_body', [step('second', 'u_exec')]);
const PARENT_FIRST = chain('parent_first', [step('first', 'u_mgr'), { id: 'sub', type: 'subflow', label: 'Second, in a child', config: { flowName: 'parent_first_body' } }]);
/** A batch with no record of its own: each item is a `doc_main` record, approved in its own `one` run. */
const BATCH = {
  name: 'batch', label: 'Batch', type: 'autolaunched',
  variables: [{ name: 'items', type: 'list', isInput: true }],
  nodes: [
    { id: 'bstart', type: 'start', label: 'Start' },
    { id: 'each', type: 'map', label: 'Each document', config: { collection: { dialect: 'cel', source: 'items' }, flowName: 'one', itemObject: 'doc_main' } },
    { id: 'bend', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'b1', source: 'bstart', target: 'each' }, { id: 'b2', source: 'each', target: 'bend' }],
};

async function packageObjects(): Promise<any[]> {
  let manifest: any;
  const ctx: any = {
    getService: (name: string) => {
      if (name === 'manifest') return { register: (m: any) => { manifest = m; } };
      throw new Error(`no service '${name}'`);
    },
    logger: silent,
  };
  await new ApprovalsServicePlugin().init(ctx);
  return manifest.objects;
}

describe('ADR-0162 D5 — an abandoned approval never writes a closed value on its status mirror', () => {
  let engine: ObjectQL;
  let automation: AutomationEngine;
  let svc: ApprovalService;
  let logger: ReturnType<typeof recordingLogger>;
  let seq = 0;

  beforeEach(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await engine.init();
    const users = { name: 'sys_user', label: 'User', fields: { id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true }, name: text('name'), email: text('email') } };
    for (const def of [users, ...OBJECTS, ...(await packageObjects())]) {
      engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const id of [SUBMITTER, 'u_mgr', 'u_exec', 'u_root']) {
      await engine.insert('sys_user', { id, name: id, email: `${id}@example.test` }, { context: SYSTEM } as any);
    }
    logger = recordingLogger();
    svc = new ApprovalService({ engine: engine as any, logger });
    // [#37766 slice B] The host runs the plugin's sweeps, as one with a `job`
    // service does: an approval on a closing object does not open on a host
    // that runs none (ADR-0162 item 7), which is not what this file pins.
    svc.noteSweepClockScheduled();
    automation = new AutomationEngine(silent, new InMemorySuspendedRunStore());
    readsBatchItems(automation, async (object, id) => [await read(object, id)]);
    installBuiltinNodes(automation, { logger: silent, getService() { throw new Error('none'); } } as any);
    registerApprovalNode(automation as any, svc, silent);
    for (const f of [ONE, TWO, CHILD_FIRST_BODY, CHILD_FIRST, PARENT_FIRST_BODY, PARENT_FIRST, BATCH]) automation.registerFlow(f.name, f as any);
    svc.attachAutomation(automation as any);
  });

  afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const read = async (object: string, id: string) =>
    ((await engine.find(object, { where: { id }, context: SYSTEM } satisfies EngineQueryOptions)) as any[])[0];
  const statusOf = async (object: string, id: string) => (await read(object, id))?.approval_status ?? null;
  const requestsOn = async (id: string): Promise<any[]> =>
    engine.find('sys_approval_request', { where: { record_id: id }, context: SYSTEM } satisfies EngineQueryOptions) as any;
  const pendingOn = async (id: string): Promise<any> => {
    const rows = (await requestsOn(id)).filter((r) => r.status === 'pending');
    expect(rows, `one pending request on ${id}`).toHaveLength(1);
    return rows[0];
  };
  /** Another writer: a system write of the record's status while its request is pending. */
  const writeAsSystem = (object: string, id: string, value: unknown) =>
    engine.update(object, { id, approval_status: value }, { context: SYSTEM } as any);
  /**
   * Seed a record holding `atSubmit` and start `flow` on it. `snapshot` is the
   * trigger record the flow starts from (the request's value at submit);
   * by default the record as seeded.
   */
  async function submit(object: string, opts: { atSubmit?: unknown; flow?: string; snapshot?: Record<string, unknown>; name?: string | null } = {}) {
    const id = `${object}_${++seq}`;
    const seedRow: Record<string, unknown> = { id, name: opts.name === undefined ? id : opts.name, organization_id: ORG };
    if (opts.atSubmit !== undefined) seedRow.approval_status = opts.atSubmit;
    await engine.insert(object, seedRow, { context: SYSTEM } as any);
    const record = opts.snapshot ? { id, name: seedRow.name, organization_id: ORG, ...opts.snapshot } : await read(object, id);
    const run = await automation.execute(opts.flow ?? 'one', { object, record, userId: SUBMITTER } as any);
    expect(run.status, JSON.stringify(run)).toBe('paused');
    return { id, request: await pendingOn(id) };
  }
  const approve = async (request: any, decider: string) => svc.decide(request.id, { decision: 'approve', actorId: decider } as any, asUser(decider));

  type Writer = 'submitter recall' | 'recall in the revise window' | 'administrator override' | 'system override' | 'dead-run sweep';
  const WRITERS: Writer[] = ['submitter recall', 'recall in the revise window', 'administrator override', 'system override', 'dead-run sweep'];
  /**
   * Abandon `request` by `writer`; the revise-window arm sends it back first.
   * `before` runs just ahead of the abandoning call (after the send-back).
   */
  async function abandon(request: any, writer: Writer = 'submitter recall', before?: () => Promise<unknown>): Promise<void> {
    if (writer === 'recall in the revise window') {
      await svc.sendBack(request.id, { actorId: 'u_mgr' } as any, asUser('u_mgr'));
    }
    await before?.();
    switch (writer) {
      case 'submitter recall':
        await svc.recall(request.id, { actorId: SUBMITTER } as any, asUser(SUBMITTER));
        break;
      case 'recall in the revise window':
        await svc.recall(request.id, { actorId: SUBMITTER } as any, asUser(SUBMITTER));
        break;
      case 'administrator override':
        await svc.recall(request.id, { actorId: 'u_root' } as any, ADMIN);
        break;
      case 'system override':
        await svc.recall(request.id, { actorId: 'ops_bot' } as any, SYSTEM);
        break;
      case 'dead-run sweep': {
        const dead = String(request.flow_run_id);
        svc.attachAutomation({ getRun: async (runId: string) => ({ status: runId === dead ? 'failed' : 'paused' }) } as any);
        try { await svc.releaseDeadRunRequests(); } finally { svc.attachAutomation(automation as any); }
        break;
      }
    }
    const after = (await requestsOn(request.record_id)).find((r) => r.id === request.id);
    expect(after?.status, `${writer} abandoned the request`).toBe('recalled');
  }
  const lines = (level: string, text: string) => logger.lines.filter((l: any) => l.level === level && l.msg.includes(text));

  describe('across the writers that abandon a request (N20)', () => {
    it.each(WRITERS)('%s: a closed value at submit is passed over for the default, and the pass is logged', async (writer) => {
      const { id, request } = await submit('doc_main', { atSubmit: 'approved' });
      expect(await statusOf('doc_main', id)).toBe('pending');
      await abandon(request, writer);
      expect(await statusOf('doc_main', id)).toBe('draft');
      expect(lines('info', 'passed over')).toHaveLength(1);
    });

    it.each(WRITERS)('%s: a declared `recalled` the object closes on is withheld and logged; the field takes its value at submit', async (writer) => {
      const { id, request } = await submit('doc_closed_recalled', { atSubmit: 'rejected' });
      await abandon(request, writer);
      expect(await statusOf('doc_closed_recalled', id)).toBe('rejected');
      expect(lines('warn', "did not write 'recalled'")).toHaveLength(1);
    });

    it.each(WRITERS)('%s: a closed value the approval did not write is left alone, and that is logged', async (writer) => {
      const { id, request } = await submit('doc_paid', { atSubmit: 'draft' });
      await abandon(request, writer, () => writeAsSystem('doc_paid', id, 'paid'));
      expect(await statusOf('doc_paid', id)).toBe('paid');
      expect(lines('info', 'mirror writes nothing')).toHaveLength(1);
    });

    it.each(WRITERS)('%s CONTROL: on an object that closes on no value of the field, the value at submit is put back as before', async (writer) => {
      const { id, request } = await submit('doc_control', { atSubmit: 'approved' });
      await abandon(request, writer);
      expect(await statusOf('doc_control', id)).toBe('approved');
      expect(lines('info', 'passed over')).toEqual([]);
    });
  });

  describe('`recalled`', () => {
    it('declared as an open value: written', async () => {
      const { id, request } = await submit('doc_open_recalled', { atSubmit: 'approved' });
      await abandon(request);
      expect(await statusOf('doc_open_recalled', id)).toBe('recalled');
      expect(lines('warn', "did not write 'recalled'")).toEqual([]);
    });

    it('declared as a closed value: withheld, and a closed value at submit passed over for the default', async () => {
      const { id, request } = await submit('doc_closed_recalled', { atSubmit: 'approved' });
      await abandon(request);
      expect(await statusOf('doc_closed_recalled', id)).toBe('draft');
    });

    it('not declared: the field goes down the order (the value at submit)', async () => {
      const { id, request } = await submit('doc_main', { atSubmit: 'rejected' });
      await abandon(request);
      expect(await statusOf('doc_main', id)).toBe('rejected');
    });
  });

  describe('the value at submit', () => {
    it('open: put back', async () => {
      const { id, request } = await submit('doc_main', { atSubmit: 'draft' });
      await abandon(request);
      expect(await statusOf('doc_main', id)).toBe('draft');
    });

    it('closed: passed over for the default', async () => {
      const { id, request } = await submit('doc_main', { atSubmit: 'approved' });
      await abandon(request);
      expect(await statusOf('doc_main', id)).toBe('draft');
    });

    it('empty on a required field: passed over for the default', async () => {
      const { id, request } = await submit('doc_required', { snapshot: { approval_status: null } });
      await abandon(request);
      expect(await statusOf('doc_required', id)).toBe('draft');
    });

    it('empty on a field that is not required: still put back', async () => {
      const { id, request } = await submit('doc_main', { snapshot: { approval_status: null } });
      await abandon(request);
      expect(await statusOf('doc_main', id)).toBeNull();
    });

    it('not carried by the request: the default', async () => {
      const { id, request } = await submit('doc_main', { atSubmit: 'rejected', snapshot: {} });
      await abandon(request);
      expect(await statusOf('doc_main', id)).toBe('draft');
    });
  });

  describe('the default', () => {
    it('usable: written', async () => {
      const { id, request } = await submit('doc_main', { atSubmit: 'approved' });
      await abandon(request);
      expect(await statusOf('doc_main', id)).toBe('draft');
    });

    it.each(['doc_list_closing', 'doc_list'])('%s: a list, written to each record as its own copy', async (object) => {
      let edited: string | undefined;
      engine.registerHook('beforeUpdate', async (ctx: any) => {
        if (ctx.input.id === edited) ctx.input.data.approval_status.push('returned');
      }, { object });
      const first = await submit(object, { atSubmit: ['rejected'], snapshot: {} });
      const second = await submit(object, { atSubmit: ['rejected'], snapshot: {} });
      edited = first.id;
      await abandon(first.request);
      await abandon(second.request);
      expect(await statusOf(object, first.id)).toEqual(['draft', 'returned']);
      expect(await statusOf(object, second.id)).toEqual(['draft']);
      expect((engine.registry.getObject(object) as any).fields.approval_status.defaultValue).toEqual(['draft']);
    });

    it('closed: passed over for empty, both passes logged', async () => {
      const { id, request } = await submit('doc_default_closed', { atSubmit: 'approved' });
      await abandon(request);
      expect(await statusOf('doc_default_closed', id)).toBeNull();
      const [pass] = lines('info', 'passed over');
      expect(pass?.meta?.passedOver).toEqual([{ from: 'submit', value: 'approved' }, { from: 'default', value: 'approved' }]);
    });

    it('absent: empty', async () => {
      const { id, request } = await submit('doc_no_default', { atSubmit: 'approved' });
      await abandon(request);
      expect(await statusOf('doc_no_default', id)).toBeNull();
    });
  });

  describe('what the field holds when the request is abandoned', () => {
    it("an open value, the request's own status, with a value at submit: the order", async () => {
      const { id, request } = await submit('doc_main', { atSubmit: 'rejected' });
      expect(await statusOf('doc_main', id)).toBe('pending');
      await abandon(request);
      expect(await statusOf('doc_main', id)).toBe('rejected');
    });

    it('an open value another writer put there, without a value at submit: the order', async () => {
      const { id, request } = await submit('doc_main', { atSubmit: 'rejected', snapshot: {} });
      await writeAsSystem('doc_main', id, 'returned');
      await abandon(request);
      expect(await statusOf('doc_main', id)).toBe('draft');
    });

    it('a closed status no request of the approval had: left alone', async () => {
      const { id, request } = await submit('doc_main', { atSubmit: 'draft' });
      await writeAsSystem('doc_main', id, 'approved');
      await abandon(request);
      expect(await statusOf('doc_main', id)).toBe('approved');
    });

    it('a closed status a request of another approval on the record had: left alone', async () => {
      const first = await submit('doc_main', { atSubmit: 'draft' });
      await approve(first.request, 'u_mgr');
      expect(await statusOf('doc_main', first.id)).toBe('approved');
      const run = await automation.execute('one', { object: 'doc_main', record: await read('doc_main', first.id), userId: SUBMITTER } as any);
      expect(run.status).toBe('paused');
      const second = await pendingOn(first.id);
      await writeAsSystem('doc_main', first.id, 'approved');
      await abandon(second);
      expect(await statusOf('doc_main', first.id)).toBe('approved');
    });
  });

  describe('an object that closes on the field only on values of its own', () => {
    it('such a value at submit is not put back: the default', async () => {
      const { id, request } = await submit('doc_own_values', { atSubmit: 'paid' });
      await abandon(request);
      expect(await statusOf('doc_own_values', id)).toBe('draft');
    });

    it('such a value the approval did not write is left alone', async () => {
      const { id, request } = await submit('doc_own_values', { atSubmit: 'draft' });
      await writeAsSystem('doc_own_values', id, 'paid');
      await abandon(request);
      expect(await statusOf('doc_own_values', id)).toBe('paid');
    });

    it('an approval status, open there, goes down the order as before: the value at submit', async () => {
      const { id, request } = await submit('doc_own_values', { atSubmit: 'approved' });
      await abandon(request);
      expect(await statusOf('doc_own_values', id)).toBe('approved');
    });
  });

  // The field declares no `pending`, so a later step's opening writes nothing
  // and the earlier step's `approved` stays on the field: the shape of an
  // approval its opening check did not judge (ADR-0162 Execution item 7).
  describe("an earlier step's outcome on the field: the approval wrote it, so the field goes down the order", () => {
    // [#37766 slice B] The check would refuse this approval at its first
    // request (the field declares no `pending`). An approval it did not judge
    // is one opened before the object declared `closedStates`: the request
    // opens on the object as it stood, and the declaration comes after.
    const NO_PENDING = OBJECTS.find((o) => o.name === 'doc_no_pending')!;
    const submitBeforeDeclared = async (...args: Parameters<typeof submit>) => {
      const { closedStates: _later, ...undeclared } = NO_PENDING as typeof NO_PENDING & { closedStates?: unknown };
      engine.registry.registerObject(undeclared as any, 'approvals-test', 'approvals-test');
      try { return await submit(...args); } finally {
        engine.registry.registerObject(NO_PENDING as any, 'approvals-test', 'approvals-test');
      }
    };

    it('that step in the same run', async () => {
      const { id, request } = await submitBeforeDeclared('doc_no_pending', { atSubmit: 'approved', flow: 'two' });
      await approve(request, 'u_mgr');
      expect(await statusOf('doc_no_pending', id)).toBe('approved');
      const second = await pendingOn(id);
      await abandon(second);
      expect(await statusOf('doc_no_pending', id)).toBe('draft');
    });

    it('that step in a child run', async () => {
      const { id, request } = await submitBeforeDeclared('doc_no_pending', { atSubmit: 'draft', flow: 'child_first' });
      await approve(request, 'u_mgr');
      expect(await statusOf('doc_no_pending', id)).toBe('approved');
      const second = await pendingOn(id);
      expect(second.root_run_id).toBe(request.root_run_id);
      await abandon(second);
      expect(await statusOf('doc_no_pending', id)).toBe('draft');
    });

    it('that step in the parent of the run whose request is abandoned', async () => {
      const { id, request } = await submitBeforeDeclared('doc_no_pending', { atSubmit: 'draft', flow: 'parent_first' });
      await approve(request, 'u_mgr');
      expect(await statusOf('doc_no_pending', id)).toBe('approved');
      const second = await pendingOn(id);
      expect(second.flow_run_id).not.toBe(request.flow_run_id);
      expect(second.root_run_id).toBe(request.root_run_id);
      await abandon(second);
      expect(await statusOf('doc_no_pending', id)).toBe('draft');
    });
  });

  it("a `map` in which only another item's request had the value the field holds: left alone", async () => {
    const items = ['map_a', 'map_b'].map((id) => ({ id, name: id, organization_id: ORG, approval_status: 'draft' }));
    for (const item of items) await engine.insert('doc_main', item, { context: SYSTEM } as any);
    const run = await automation.execute('batch', { params: { items }, userId: SUBMITTER } as any);
    expect(run.status).toBe('paused');
    await approve(await pendingOn('map_a'), 'u_mgr');
    expect(await statusOf('doc_main', 'map_a')).toBe('approved');
    const b = await pendingOn('map_b');
    expect(b.root_run_id).toBe((await requestsOn('map_a'))[0].root_run_id);
    await writeAsSystem('doc_main', 'map_b', 'approved');
    await abandon(b);
    expect(await statusOf('doc_main', 'map_b')).toBe('approved');
  });

  describe('where the mirror cannot tell, it goes down the order', () => {
    it('the abandoned request records no root run (seat ruling 7210700837)', async () => {
      const { id, request } = await submit('doc_main', { atSubmit: 'draft' });
      await engine.update('sys_approval_request', { id: request.id, root_run_id: null, root_run_started_at: null }, { context: SYSTEM } as any);
      await writeAsSystem('doc_main', id, 'approved');
      await abandon({ ...request, root_run_id: null });
      expect(await statusOf('doc_main', id)).toBe('draft');
    });

    it('a request on the record that records no root run, opened since the approval started, had the value', async () => {
      const { id, request } = await submit('doc_main', { atSubmit: 'draft' });
      await engine.insert('sys_approval_request', {
        id: 'legacy_after', process_name: 'one', object_name: 'doc_main', record_id: id, status: 'approved',
        organization_id: ORG, created_at: new Date(Date.now() + 1000).toISOString(),
      }, { context: SYSTEM } as any);
      await writeAsSystem('doc_main', id, 'approved');
      await abandon(request);
      expect(await statusOf('doc_main', id)).toBe('draft');
    });

    it('a closed value that is no status of a request, on a request with no root run: left alone, since no request can have held it', async () => {
      const { id, request } = await submit('doc_paid', { atSubmit: 'draft' });
      await engine.update('sys_approval_request', { id: request.id, root_run_id: null, root_run_started_at: null }, { context: SYSTEM } as any);
      await writeAsSystem('doc_paid', id, 'paid');
      await abandon({ ...request, root_run_id: null });
      expect(await statusOf('doc_paid', id)).toBe('paid');
    });

    it('CONTROL — the same request opened before the approval started does not count: left alone', async () => {
      const { id, request } = await submit('doc_main', { atSubmit: 'draft' });
      await engine.insert('sys_approval_request', {
        id: 'legacy_before', process_name: 'one', object_name: 'doc_main', record_id: id, status: 'approved',
        organization_id: ORG, created_at: '2020-01-01T00:00:00.000Z',
      }, { context: SYSTEM } as any);
      await writeAsSystem('doc_main', id, 'approved');
      await abandon(request);
      expect(await statusOf('doc_main', id)).toBe('approved');
    });
  });

  describe('N17 — an empty put-back on each kind of required field, with no default: the value the field keeps', () => {
    it('a required field that callers may edit: the validator refuses the empty write, which is reported, and the field keeps `pending`', async () => {
      const { id, request } = await submit('doc_req_editable', { atSubmit: 'approved' });
      await abandon(request);
      expect(await statusOf('doc_req_editable', id)).toBe('pending');
      expect(lines('error', 'was NOT written')).toHaveLength(1);
    });

    it('a `readonly` required field: the empty write lands', async () => {
      const { id, request } = await submit('doc_req_readonly', { atSubmit: 'approved' });
      await abandon(request);
      expect(await statusOf('doc_req_readonly', id)).toBeNull();
    });

    it('a `system` required column: the empty write lands', async () => {
      const { id, request } = await submit('doc_req_system', { atSubmit: 'approved' });
      await abandon(request);
      expect(await statusOf('doc_req_system', id)).toBeNull();
    });

    it('a field required only when shown, and shown: the empty write is refused, and the field keeps `pending`', async () => {
      const { id, request } = await submit('doc_req_when_shown', { atSubmit: 'approved' });
      await abandon(request);
      expect(await statusOf('doc_req_when_shown', id)).toBe('pending');
    });

    it('a field required only when shown, and hidden: the requirement is waived and the empty write lands', async () => {
      const { id, request } = await submit('doc_req_when_shown', { atSubmit: 'approved', name: null });
      await abandon(request);
      expect(await statusOf('doc_req_when_shown', id)).toBeNull();
    });

    it('empty at submit on a required field with no default: empty is all that is left, and the refusal is the same', async () => {
      const { id, request } = await submit('doc_req_editable', { snapshot: { approval_status: null }, atSubmit: 'draft' });
      await abandon(request);
      expect(await statusOf('doc_req_editable', id)).toBe('pending');
    });
  });
});
