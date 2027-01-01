// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#35723] Approval steps reach the record's activity stream, and only the
 * users who can read the record's approvals read them.
 *
 *  - one `sys_activity` entry per approval step (submitted, approved,
 *    rejected, recalled, sent back, resubmitted, cancelled) about the record the request
 *    governs, in the shape the
 *    console reads as the `approval` feed kind: `type: 'system'`,
 *    `metadata.kind: 'approval'`, `source_object: 'sys_approval_request'`;
 *  - no entry for a step the stream does not show (a thread comment), and none
 *    on an object that sets `enable.activities: false`;
 *  - a reader with a locale is served each entry's line in that locale, the
 *    step's label read from the app's flows pack (a zh-CN reader below); a
 *    reader without one, and the system, are served the stored English line;
 *  - on the generic data door, as the record page reads its stream (the record
 *    named by `object_name` + `record_id`): a participant reads the entries, a
 *    reader of the record who participates in nothing reads none — while every
 *    other entry about the record stays served to both, and the stream's count
 *    agrees with its rows — and an object that opts into the record-reader tier
 *    serves the same reader its entries.
 *
 * ## The rig
 *
 * The sibling read-gate suites' (`record-reader-opt-in.integration.test.ts`): a
 * real ObjectQL engine over better-sqlite3, the real
 * `ApprovalsServicePlugin.start()`, so the producer and the gate are bound as in
 * a deployment, and the real data-door normalizer. Two stand-ins: RECORD
 * READABILITY (one middleware per business object scopes a caller to its own
 * records), and `sys_activity`'s definition, which is plugin-audit's — this
 * package does not depend on it, so the suite declares the columns the stream
 * reads. plugin-audit's own parent-record gate is not mounted: what is under
 * test is the narrowing this package adds on top of it.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import type { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { createMemoryI18n } from '@objectstack/core';
import { ApprovalsTranslations } from './translations/index.js';
import { APPROVAL_REVISE_NODE_TYPE } from '@objectstack/spec/automation';
import { approvalActivityRow, handoffOf, localizeApprovalActivityRow } from './approval-activity-feed.js';

const PKG = 'approvals-activity-feed-35723-test';
const READ_OPS = new Set(['find', 'findOne', 'count', 'aggregate']);
const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;

const SUBMITTER = 'u_submitter';
const APPROVER = 'u_approver';
/** Reads every record and participates in nothing. */
const READER = 'u_reader';

/** Declares nothing: the record-reader tier stays off. */
const SHEET = 'memo_sheet';
/** Opts into the record-reader tier in its own `enable` block. */
const OPEN_SHEET = 'exam_sheet';
/** Opts out of its timeline (`enable.activities: false`). */
const MUTED_SHEET = 'quiet_sheet';
/** The step's authored label, and its label in the app's zh-CN pack. */
const STEP = 'Manager review';
const STEP_ZH = '经理审批';

const text = (name: string) => ({ name, label: name, type: 'text' as const });

function sheet(name: string, enable?: Record<string, boolean>) {
  return {
    name,
    label: name,
    fields: { id: { ...text('id'), primaryKey: true }, title: text('title') },
    ...(enable ? { enable } : {}),
  };
}

/** `sys_user`: the columns the entry's actor snapshot reads. */
const sysUser = {
  name: 'sys_user',
  label: 'User',
  nameField: 'name',
  fields: { id: { ...text('id'), primaryKey: true }, name: text('name'), image: text('image'), email: text('email') },
};

/** `sys_activity`, the stand-in (see the header): the columns the stream reads. */
const sysActivity = {
  name: 'sys_activity',
  label: 'Activity Feed',
  fields: {
    id: { ...text('id'), primaryKey: true },
    timestamp: { name: 'timestamp', label: 'Timestamp', type: 'datetime' as const },
    type: text('type'),
    summary: text('summary'),
    actor_id: text('actor_id'),
    actor_name: text('actor_name'),
    actor_avatar_url: text('actor_avatar_url'),
    object_name: text('object_name'),
    record_id: text('record_id'),
    source_object: text('source_object'),
    source_id: text('source_id'),
    metadata: { name: 'metadata', label: 'Metadata', type: 'textarea' as const },
  },
};

const nodeConfig = { approvers: [{ type: 'user' as const, value: APPROVER }], behavior: 'first_response' as const };

interface Rig {
  engine: ObjectQL;
  svc: ApprovalService;
  protocol: any;
}

let current: ObjectQL | undefined;

afterEach(async () => {
  try { await current?.destroy(); } catch { /* noop */ }
  current = undefined;
});

function guardReads(engine: ObjectQL, object: string): void {
  engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
    const ctx = op.context;
    if (READ_OPS.has(op.operation) && ctx && !ctx.isSystem && op.ast) {
      const scope = { id: { $like: `${object}_%` } };
      op.ast.where = op.ast.where ? { $and: [op.ast.where, scope] } : scope;
    }
    return next();
  }, { object });
}

async function boot(opts: { i18n?: unknown } = {}): Promise<Rig> {
  const engine = new ObjectQL();
  current = engine;
  engine.registerDriver(new SqlDriver({
    client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
  }), true);
  await engine.init();
  for (const def of [
    sheet(SHEET), sheet(OPEN_SHEET, { approvalsVisibleToReaders: true }), sheet(MUTED_SHEET, { activities: false }),
    sysUser, sysActivity,
    SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation,
  ]) {
    engine.registry.registerObject(def as any, PKG, PKG);
  }
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  for (const object of [SHEET, OPEN_SHEET]) guardReads(engine, object);
  for (const [id, name] of [[SUBMITTER, 'Sam Submitter'], [APPROVER, 'Ada Approver'], [READER, 'Rae Reader']]) {
    await engine.insert('sys_user', { id, name, image: `https://img.example/${id}.png` }, { context: SYSTEM } as any);
  }

  const services: Record<string, unknown> = { objectql: engine, ...(opts.i18n ? { i18n: opts.i18n } : {}) };
  const ctx: any = {
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
      return services[name];
    },
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    hook: () => {},
    logger: { info: () => {}, debug: () => {}, warn: () => {}, error: () => {} },
  };
  await new ApprovalsServicePlugin().start(ctx);
  const svc = services.approvals as ApprovalService;
  svc.attachAutomation({
    resume: async () => ({ status: 'completed' }),
    cancelRun: async () => undefined,
    getRun: async (runId: string) => ({ id: runId, status: 'paused' }),
    getFlow: async () => ({
      name: 'memo_review',
      nodes: [{ id: 'review', type: 'approval' }, { id: 'rework', type: APPROVAL_REVISE_NODE_TYPE }],
      edges: [{ id: 'e_revise', source: 'review', target: 'rework', label: 'revise' }],
    }),
  } as any);
  return { engine, svc, protocol: new ObjectStackProtocolImplementation(engine as any) };
}

async function open(rig: Rig, object: string, recordId: string, config: object = nodeConfig): Promise<string> {
  await rig.engine.insert(object, { id: recordId, title: recordId }, { context: SYSTEM } as any);
  const row: any = await rig.svc.openNodeRequest({
    object, recordId, runId: `run_${recordId}`, nodeId: 'review', nodeLabel: STEP, flowName: 'memo_review',
    config: config as any, submitterId: SUBMITTER, record: { id: recordId, title: recordId },
  }, asUser(SUBMITTER));
  return String(row.id);
}

/** Every `sys_activity` row about `recordId`, as the system reads them, oldest first. */
async function entriesOf(rig: Rig, recordId: string): Promise<any[]> {
  const rows = (await rig.engine.find('sys_activity', {
    where: { record_id: recordId }, context: SYSTEM,
  })) as any[];
  return rows.sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)) || 0);
}

/** The record page's stream read on the data door: its rows' summaries and its count. */
async function streamOf(rig: Rig, caller: any, object: string, recordId: string, query: Record<string, unknown> = {}) {
  const res = await rig.protocol.findData({
    object: 'sys_activity',
    query: { object_name: object, record_id: recordId, $count: true, ...query },
    context: caller,
  });
  const records = (res.records as any[]);
  return {
    approval: records.filter((r) => r.source_object === 'sys_approval_request').map((r) => r.summary).sort(),
    other: records.filter((r) => r.source_object !== 'sys_approval_request').map((r) => r.summary).sort(),
    total: res.total,
  };
}

const kindOf = (row: any) => JSON.parse(row.metadata);

describe('approval steps on the record activity stream (#35723)', () => {
  it('writes one approval entry per step — submitted, approved, rejected, recalled — about the governed record', async () => {
    const rig = await boot();
    const approved = await open(rig, SHEET, `${SHEET}_approved`);
    await rig.svc.comment(approved, { actorId: APPROVER, comment: 'looking' }, asUser(APPROVER));
    await rig.svc.decideNode(approved, { decision: 'approve', actorId: APPROVER }, asUser(APPROVER));
    const rejected = await open(rig, SHEET, `${SHEET}_rejected`);
    await rig.svc.decideNode(rejected, { decision: 'reject', actorId: APPROVER, comment: 'no budget' }, asUser(APPROVER));
    const recalled = await open(rig, SHEET, `${SHEET}_recalled`);
    await rig.svc.recall(recalled, { actorId: SUBMITTER } as any, asUser(SUBMITTER));

    const cases: Array<[string, string, Array<[string, string]>]> = [
      [`${SHEET}_approved`, approved, [['submit', SUBMITTER], ['approve', APPROVER]]],
      [`${SHEET}_rejected`, rejected, [['submit', SUBMITTER], ['reject', APPROVER]]],
      [`${SHEET}_recalled`, recalled, [['submit', SUBMITTER], ['recall', SUBMITTER]]],
    ];
    for (const [recordId, requestId, steps] of cases) {
      const entries = await entriesOf(rig, recordId);
      // One per step; the thread comment on the first request wrote none.
      expect(entries.map((e) => [kindOf(e).action, e.actor_id]), recordId).toEqual(steps);
      for (const entry of entries) {
        expect(entry).toMatchObject({
          type: 'system',
          object_name: SHEET,
          record_id: recordId,
          source_object: 'sys_approval_request',
          source_id: requestId,
        });
        expect(kindOf(entry).kind).toBe('approval');
        // No decision comment rides on the one line.
        expect(entry.metadata).not.toContain('no budget');
        expect(entry.summary).not.toContain('no budget');
      }
    }
    const [submitted, approvedEntry] = await entriesOf(rig, `${SHEET}_approved`);
    expect(submitted).toMatchObject({
      summary: 'Submitted for approval',
      actor_name: 'Sam Submitter',
      actor_avatar_url: `https://img.example/${SUBMITTER}.png`,
    });
    // The step half of the line, and the machine names its label is translated by.
    expect(approvedEntry.summary).toBe(`Approved · ${STEP}`);
    expect(kindOf(approvedEntry)).toEqual({
      kind: 'approval', action: 'approve', step_label: STEP, flow_name: 'memo_review', step_name: 'review',
    });
    expect((await entriesOf(rig, `${SHEET}_rejected`))[1].summary).toBe(`Rejected · ${STEP}`);
    expect((await entriesOf(rig, `${SHEET}_recalled`))[1].summary).toBe('Recalled the approval request');
    expect(approvedEntry.actor_name).toBe('Ada Approver');
  });

  it('writes an entry when a request is sent back for revision and when it is resubmitted', async () => {
    const rig = await boot();
    const recordId = `${SHEET}_revised`;
    const requestId = await open(rig, SHEET, recordId);
    await rig.svc.sendBack(requestId, { actorId: APPROVER }, asUser(APPROVER));
    await rig.svc.resubmit(requestId, { actorId: SUBMITTER }, asUser(SUBMITTER));
    const entries = await entriesOf(rig, recordId);
    expect(entries.map((e) => [kindOf(e).action, e.summary])).toEqual([
      ['submit', 'Submitted for approval'],
      ['revise', `Sent back for revision · ${STEP}`],
      ['resubmit', 'Resubmitted for approval'],
    ]);
  });

  it('writes a cancelled entry, attributed to no one, when the governed record is deleted', async () => {
    const rig = await boot();
    const recordId = `${SHEET}_deleted`;
    await open(rig, SHEET, recordId);
    await rig.engine.delete(SHEET, { where: { id: recordId }, context: SYSTEM } as any);
    const entries = await entriesOf(rig, recordId);
    expect(entries.map((e) => [kindOf(e).action, e.summary, e.actor_id ?? null])).toEqual([
      ['submit', 'Submitted for approval', SUBMITTER],
      ['cancel', 'Approval request cancelled', null],
    ]);
  });

  it('writes no entry on an object that sets enable.activities: false', async () => {
    const rig = await boot();
    const recordId = `${MUTED_SHEET}_a`;
    const requestId = await open(rig, MUTED_SHEET, recordId);
    await rig.svc.decideNode(requestId, { decision: 'approve', actorId: APPROVER }, asUser(APPROVER));
    // The decision log has the steps; the muted timeline has none of them.
    const actions = (await rig.engine.find('sys_approval_action', {
      where: { request_id: requestId }, context: SYSTEM,
    })) as any[];
    expect(actions.map((a) => a.action).sort()).toEqual(['approve', 'submit']);
    expect(await entriesOf(rig, recordId)).toEqual([]);
  });

  it('serves a zh-CN reader each line in zh-CN, its step label from the flows pack; others read the stored line', async () => {
    const i18n = createMemoryI18n();
    for (const [locale, data] of Object.entries(ApprovalsTranslations)) i18n.loadTranslations(locale, data as any);
    i18n.loadTranslations('zh-CN', { flows: { memo_review: { approvals: { review: { label: STEP_ZH } } } } });
    const rig = await boot({ i18n });
    const recordId = `${SHEET}_zh`;
    const requestId = await open(rig, SHEET, recordId);
    await rig.svc.decideNode(requestId, { decision: 'approve', actorId: APPROVER }, asUser(APPROVER));
    const zh = { ...asUser(SUBMITTER), locale: 'zh-CN' };

    expect((await streamOf(rig, zh, SHEET, recordId)).approval).toEqual([`已批准 · ${STEP_ZH}`, '已提交审批']);
    // A list that projects only the line still recognises the entry, and is served only what it asked for.
    const projected = await rig.protocol.findData({
      object: 'sys_activity', query: { object_name: SHEET, record_id: recordId, $select: 'summary' }, context: zh,
    });
    expect((projected.records as any[]).map((r) => r.summary).sort()).toEqual([`已批准 · ${STEP_ZH}`, '已提交审批']);
    for (const row of projected.records as any[]) expect(Object.keys(row).filter((k) => k !== 'id')).toEqual(['summary']);
    // A reader with no locale, and the system with one, read the stored English.
    expect((await streamOf(rig, asUser(SUBMITTER), SHEET, recordId)).approval)
      .toEqual([`Approved · ${STEP}`, 'Submitted for approval']);
    const stored = (await rig.engine.find('sys_activity', {
      where: { record_id: recordId }, context: { ...SYSTEM, locale: 'zh-CN' },
    })) as any[];
    expect(stored.map((r) => r.summary).sort()).toEqual([`Approved · ${STEP}`, 'Submitted for approval']);
  });

  it('serves the entries to a participant, none to a reader without approval access, and keeps every other entry', async () => {
    const rig = await boot();
    const recordId = `${SHEET}_a`;
    await open(rig, SHEET, recordId);
    await rig.engine.insert('sys_activity', {
      id: 'act_created', type: 'created', summary: 'Created memo', timestamp: '2026-01-01T00:00:00.000Z',
      object_name: SHEET, record_id: recordId,
    }, { context: SYSTEM } as any);

    const participant = await streamOf(rig, asUser(SUBMITTER), SHEET, recordId);
    expect(participant).toEqual({ approval: ['Submitted for approval'], other: ['Created memo'], total: 2 });

    // The same record, read by a user who can open it but is served none of its approvals.
    expect(await rig.svc.listRequests({ object: SHEET, recordId }, asUser(READER))).toEqual([]);
    const reader = await streamOf(rig, asUser(READER), SHEET, recordId);
    expect(reader).toEqual({ approval: [], other: ['Created memo'], total: 1 });

    // The system's own reads are never narrowed.
    expect((await entriesOf(rig, recordId)).length).toBe(2);
  });

  it('serves a reader the entries of a record whose object opts into the record-reader tier', async () => {
    const rig = await boot();
    const recordId = `${OPEN_SHEET}_a`;
    await open(rig, OPEN_SHEET, recordId);
    expect((await rig.svc.listRequests({ object: OPEN_SHEET, recordId }, asUser(READER))).length).toBe(1);
    const reader = await streamOf(rig, asUser(READER), OPEN_SHEET, recordId);
    expect(reader).toEqual({ approval: ['Submitted for approval'], other: [], total: 1 });
  });
});

/** The approver a step is handed to, and an organization administrator who holds no slot. */
const OTHER = 'u_other';
const ADMIN = 'u_admin';
const asAdmin = () => ({ userId: ADMIN, positions: [], permissions: ['admin_full_access'] }) as any;

async function withHandoffPeople(rig: Rig): Promise<void> {
  for (const [id, name] of [[OTHER, 'Otto Other'], [ADMIN, 'Aria Admin']]) {
    await rig.engine.insert('sys_user', { id, name, email: `${id}@example.com` }, { context: SYSTEM } as any);
  }
}

/** The hand-off entries about `recordId`, as the system reads them. */
async function handoffsOf(rig: Rig, recordId: string): Promise<any[]> {
  return (await entriesOf(rig, recordId)).filter((e) => kindOf(e).action === 'reassign');
}

/** The stored `reassign` rows of a request, as the system reads them. */
async function reassignRowsOf(rig: Rig, requestId: string): Promise<any[]> {
  return (await rig.engine.find('sys_approval_action', {
    where: { request_id: requestId, action: 'reassign' }, context: SYSTEM,
  })) as any[];
}

describe('a reassignment on the record activity stream', () => {
  it('writes the hand-off an approver makes of their own slot, by display names and the step, naming no mover', async () => {
    const rig = await boot();
    await withHandoffPeople(rig);
    const recordId = `${SHEET}_handoff_self`;
    const requestId = await open(rig, SHEET, recordId);
    await rig.svc.reassign(requestId, { actorId: APPROVER, to: OTHER }, asUser(APPROVER));

    const [entry, ...more] = await handoffsOf(rig, recordId);
    expect(more).toEqual([]);
    expect(entry).toMatchObject({
      type: 'system', object_name: SHEET, record_id: recordId,
      source_object: 'sys_approval_request', source_id: requestId,
      summary: `Approval reassigned from Ada Approver to Otto Other · ${STEP}`,
      actor_id: APPROVER, actor_name: 'Ada Approver',
    });
    expect(kindOf(entry)).toEqual({
      kind: 'approval', action: 'reassign', step_label: STEP, flow_name: 'memo_review', step_name: 'review',
      from_label: 'Ada Approver', to_label: 'Otto Other',
    });
    // Display names only: no account id rides on the line or in the metadata.
    for (const id of [APPROVER, OTHER]) {
      expect(entry.summary).not.toContain(id);
      expect(entry.metadata).not.toContain(id);
    }
  });

  it('names the administrator who moved another approver\'s slot', async () => {
    const rig = await boot();
    await withHandoffPeople(rig);
    const recordId = `${SHEET}_handoff_admin`;
    const requestId = await open(rig, SHEET, recordId);
    await rig.svc.reassign(requestId, { actorId: ADMIN, from: APPROVER, to: OTHER }, asAdmin());

    const [entry] = await handoffsOf(rig, recordId);
    expect(entry.summary).toBe(`Approval reassigned from Ada Approver to Otto Other by Aria Admin · ${STEP}`);
    expect(entry.actor_id).toBe(ADMIN);
    expect(kindOf(entry)).toMatchObject({ from_label: 'Ada Approver', to_label: 'Otto Other', by_label: 'Aria Admin' });
  });

  it('names the approver who held the step where the administrator names no slot to hand over', async () => {
    const rig = await boot();
    await withHandoffPeople(rig);
    const recordId = `${SHEET}_handoff_unnamed_slot`;
    const requestId = await open(rig, SHEET, recordId);
    // No `from`: what the console's Reassign sends. The slot handed over is the
    // pending approver's, never the administrator's own id.
    await rig.svc.reassign(requestId, { actorId: ADMIN, to: OTHER }, asAdmin());
    expect((await reassignRowsOf(rig, requestId)).map((a) => [a.reassign_from, a.reassign_to, a.acted_as ?? null]))
      .toEqual([[APPROVER, OTHER, null]]);

    const entries = await handoffsOf(rig, recordId);
    expect(entries.map((e) => e.summary)).toEqual([`Approval reassigned from Ada Approver to Otto Other by Aria Admin · ${STEP}`]);
  });

  describe('an administrator who names no slot, on a step several people are pending on', () => {
    const SECOND = 'u_second';

    /** A request pending on APPROVER and SECOND. */
    async function openOnTwo(rig: Rig, recordId: string): Promise<string> {
      await rig.engine.insert('sys_user', { id: SECOND, name: 'Bo Second' }, { context: SYSTEM } as any);
      return open(rig, SHEET, recordId, {
        ...nodeConfig, approvers: [...nodeConfig.approvers, { type: 'user' as const, value: SECOND }],
      });
    }

    it('replaces all of them in one act, and every reader of the log reads one move per slot', async () => {
      const rig = await boot();
      await withHandoffPeople(rig);
      const told: any[] = [];
      rig.svc.attachMessaging({ emit: (async (input: any) => { told.push(input); }) as any });
      const recordId = `${SHEET}_handoff_two`;
      const requestId = await openOnTwo(rig, recordId);
      told.length = 0;
      const moved = await rig.svc.reassign(requestId, { actorId: ADMIN, to: OTHER, comment: 'both left' }, asAdmin());
      expect(moved.request.pending_approvers).toEqual([OTHER]);

      // The decision log, as Setup's Approval History and its export read it:
      // each slot once, and nothing else tells the rows of the one call apart.
      const rows = await reassignRowsOf(rig, requestId);
      expect(rows.map((a) => a.reassign_from).sort()).toEqual([APPROVER, SECOND]);
      expect(new Set(rows.map((a) => a.id)).size).toBe(2);
      for (const row of rows) {
        expect(row).toMatchObject({ actor_id: ADMIN, reassign_to: OTHER, comment: 'both left', created_at: rows[0].created_at });
        expect([row.acted_as ?? null, Boolean(row.via_override)]).toEqual([null, true]);
      }

      // The approvals tab's timeline.
      const timeline = (await rig.svc.listActions(requestId, asAdmin())).filter((a) => a.action === 'reassign');
      expect(timeline.map((a: any) => [a.reassign_from_name, a.reassign_to_name, a.actor_name, a.via_override]).sort()).toEqual([
        ['Ada Approver', 'Otto Other', 'Aria Admin', true],
        ['Bo Second', 'Otto Other', 'Aria Admin', true],
      ]);

      // The record's activity stream.
      expect((await handoffsOf(rig, recordId)).map((e) => e.summary).sort()).toEqual([
        `Approval reassigned from Ada Approver to Otto Other by Aria Admin · ${STEP}`,
        `Approval reassigned from Bo Second to Otto Other by Aria Admin · ${STEP}`,
      ]);

      // One act: the new approver is told once, and decides the request.
      expect(told.filter((m) => m.topic === 'approval.reassigned').map((m) => m.audience)).toEqual([[OTHER]]);
      const out = await rig.svc.decideNode(requestId, { decision: 'approve', actorId: OTHER }, asUser(OTHER));
      expect(out.request.status).toBe('approved');
    });

    it('CONTROL: moves and records only the slot the administrator names', async () => {
      const rig = await boot();
      await withHandoffPeople(rig);
      const requestId = await openOnTwo(rig, `${SHEET}_handoff_two_named`);
      const moved = await rig.svc.reassign(requestId, { actorId: ADMIN, from: SECOND, to: OTHER }, asAdmin());
      expect(moved.request.pending_approvers).toEqual([APPROVER, OTHER]);
      expect((await reassignRowsOf(rig, requestId)).map((a) => [a.reassign_from, a.reassign_to])).toEqual([[SECOND, OTHER]]);
    });

    it('leaves no row and the slate as it was when one of the rows cannot be recorded', async () => {
      const rig = await boot();
      await withHandoffPeople(rig);
      const recordId = `${SHEET}_handoff_two_refused`;
      const requestId = await openOnTwo(rig, recordId);
      rig.engine.registerHook('beforeInsert', async (ctx: any) => {
        if (ctx.input?.data?.reassign_from === SECOND) throw new Error('the log refused this row');
      }, { object: 'sys_approval_action', packageId: PKG } as any);
      await expect(rig.svc.reassign(requestId, { actorId: ADMIN, to: OTHER }, asAdmin())).rejects.toThrow('the log refused this row');

      expect(await reassignRowsOf(rig, requestId)).toEqual([]);
      expect(await handoffsOf(rig, recordId)).toEqual([]);
      expect((await rig.svc.getRequest(requestId, SYSTEM))!.pending_approvers).toEqual([APPROVER, SECOND]);
    });
  });

  it('serves a zh-CN reader the hand-off in zh-CN, its step label from the flows pack', async () => {
    const i18n = createMemoryI18n();
    for (const [locale, data] of Object.entries(ApprovalsTranslations)) i18n.loadTranslations(locale, data as any);
    i18n.loadTranslations('zh-CN', { flows: { memo_review: { approvals: { review: { label: STEP_ZH } } } } });
    const rig = await boot({ i18n });
    await withHandoffPeople(rig);
    const recordId = `${SHEET}_handoff_zh`;
    const requestId = await open(rig, SHEET, recordId);
    await rig.svc.reassign(requestId, { actorId: ADMIN, from: APPROVER, to: OTHER }, asAdmin());

    const zh = { ...asUser(SUBMITTER), locale: 'zh-CN' };
    expect((await streamOf(rig, zh, SHEET, recordId)).approval)
      .toEqual(['Aria Admin 将审批由 Ada Approver 转给 Otto Other · 经理审批', '已提交审批']);
    expect((await streamOf(rig, asUser(SUBMITTER), SHEET, recordId)).approval)
      .toEqual([`Approval reassigned from Ada Approver to Otto Other by Aria Admin · ${STEP}`, 'Submitted for approval']);
  });

  it('serves the hand-off to the approvers on the request, none to a reader without approval access', async () => {
    const rig = await boot();
    await withHandoffPeople(rig);
    const recordId = `${SHEET}_handoff_read`;
    const requestId = await open(rig, SHEET, recordId);
    await rig.svc.reassign(requestId, { actorId: APPROVER, to: OTHER }, asUser(APPROVER));
    const line = `Approval reassigned from Ada Approver to Otto Other · ${STEP}`;

    expect(await streamOf(rig, asUser(OTHER), SHEET, recordId))
      .toEqual({ approval: [line, 'Submitted for approval'], other: [], total: 2 });
    expect(await streamOf(rig, asUser(READER), SHEET, recordId)).toEqual({ approval: [], other: [], total: 0 });
  });
});

describe('a hand-off entry\'s parties', () => {
  // Keyed by the address the producer's lookup names a person by: an id, or an e-mail address.
  const people = new Map([['u_a', 'Ada'], ['ada@example.com', 'Ada'], ['u_c', 'Cy']]);
  const reassign = (row: Record<string, unknown>) => ({
    action: 'reassign', object_name: SHEET, record_id: 'r1', request_id: 'q1', ...row,
  });
  const none = { name: null, avatarUrl: null };

  it('names no step where the request has no step label', () => {
    const action = reassign({ acted_as: 'u_a', reassign_from: 'u_a', reassign_to: 'u_c' });
    expect(approvalActivityRow(action, none, null, handoffOf(action, people, 'Ada'))?.summary)
      .toBe('Approval reassigned from Ada to Cy');
  });

  it('reads the mover as the holder when the slot they took is the slot handed over, an e-mail slot included', () => {
    const action = reassign({ acted_as: 'ada@example.com', reassign_from: 'ada@example.com', reassign_to: 'u_c' });
    expect(handoffOf(action, people, 'Ada').parties).toEqual({ from: 'Ada', to: 'Cy', by: null });
  });

  it('names a position by its name, and an id no account answers to by nothing', () => {
    const moved = reassign({ acted_as: 'u_a', reassign_from: 'position:finance_lead', reassign_to: 'u_c' });
    expect(handoffOf(moved, people, 'Ada')).toEqual({
      parties: { from: 'finance_lead', to: 'Cy', by: 'Ada' },
      slots: { from: 'position:finance_lead', to: null },
    });
    const gone = reassign({ acted_as: 'u_a', reassign_from: 'u_a', reassign_to: 'u_gone' });
    const row = approvalActivityRow(gone, none, null, handoffOf(gone, people, 'Ada'));
    expect(row?.summary).toBe('Approval reassigned');
    expect(String(row?.metadata)).not.toContain('u_gone');
    const left = reassign({ acted_as: null, reassign_from: 'u_left', reassign_to: 'u_c' });
    expect(approvalActivityRow(left, none, null, handoffOf(left, people, 'Ada'))?.summary)
      .toBe('Approval reassigned to Cy');
  });

  it('serves a reader a position by its label in the reader\'s pack', () => {
    const action = reassign({ acted_as: 'u_a', reassign_from: 'position:finance_lead', reassign_to: 'u_c' });
    const row = approvalActivityRow(action, none, null, handoffOf(action, people, 'Ada'))!;
    const zh: Record<string, string> = {
      'messages.approvalActivityReassignedFromToBy': '{{by}} 将审批由 {{from}} 转给 {{to}}',
    };
    localizeApprovalActivityRow(row, {
      flowLabel: () => undefined,
      stepLabel: () => undefined,
      groupLabel: () => undefined,
      objectLabel: () => undefined,
      fieldLabels: () => undefined,
      positionLabel: (name) => (name === 'finance_lead' ? '财务主管' : undefined),
      queueLabel: () => undefined,
      sentence: (key, params) => zh[key]?.replace(/\{\{(\w+)\}\}/g, (_, n) => params[n] ?? ''),
    });
    expect(row.summary).toBe('Ada 将审批由 财务主管 转给 Cy');
  });
});
