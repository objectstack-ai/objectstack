// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0148 D2 risk list; rulings 7837998442 Q1 = A, Q2 = A] A record deleted
 * while its approval was pending cannot come back from the recycle bin still
 * reading that approval's pending status: the delete cancelled the request
 * (`record_deleted`), so nobody would ever decide it. The restore refuses
 * `409 RESTORE_APPROVAL_CANCELLED`, judged by this plugin through the engine
 * slot it fills beside its delete-cancel hook (`restore-judge-producer.ts`).
 *
 * ## What each pin holds
 *
 *  - deleted mid-approval: the restore is refused with the code, the status
 *    and the row and field it names; nothing comes back and the entry stays;
 *  - the app wrote the record back to a non-approval value in its own
 *    `beforeDelete` before the delete (the shape a CRM app ships): the
 *    request is still cancelled `record_deleted`, and the restore succeeds;
 *  - a request a delete cancelled in an EARLIER life of the same id (its
 *    `completed_at` before this entry's `deleted_at`) is not this entry's:
 *    the restore succeeds;
 *  - a detail row with its own approval, deleted with its master's cascade,
 *    refuses the master's entry, naming the detail;
 *  - with no approvals plugin, a row reading `pending` beside a cancelled
 *    `record_deleted` request restores: there is no judge, so no refusal;
 *  - `destroy()` empties the slot, and the key is the one the engine reads.
 *
 * ## The rig
 *
 * A real ObjectQL engine over better-sqlite3 with the recycle bin registered,
 * and the real `ApprovalsServicePlugin.start()`, as the lock read's rig
 * (`record-lock-one-read-37770.integration.test.ts`).
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RECYCLE_BIN_ENTRY_FIELDS, RECYCLE_BIN_RESTORE_REFUSAL_CODES, RECYCLE_BIN_RESTORE_REFUSAL_STATUS } from '@objectstack/spec/data';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { APPROVAL_CANCELLED_RESTORE_JUDGE_SLOT } from './restore-judge-producer.js';

/** A request with an approval status mirror, as a leave or expense form carries. */
const REQ = 'rb_leave_request';
/** A master with no approval of its own, and its detail, which has one. */
const MASTER = 'rb_trip';
const DETAIL = 'rb_trip_expense';
const PKG = 'restore-approval-cancelled-test';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const SUBMITTER = 'u_submitter';
const APPROVER = 'u_approver';
const asUser = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;

const idField = { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true };
const title = { name: 'title', label: 'Title', type: 'text' as const };
const approvalStatus = { name: 'approval_status', label: 'Approval Status', type: 'text' as const };

const leaveRequest = { name: REQ, label: 'Leave Request', fields: { id: idField, title, approval_status: approvalStatus } };
const trip = { name: MASTER, label: 'Trip', fields: { id: idField, title } };
const tripExpense = {
  name: DETAIL, label: 'Trip Expense',
  fields: {
    id: idField, title, approval_status: approvalStatus,
    trip: { name: 'trip', label: 'Trip', type: 'master_detail' as const, reference: MASTER },
  },
};
/** The bin, declared as `@objectstack/platform-objects` declares it. */
const bin = { name: 'sys_recycle_bin', label: 'Recycle Bin Entry', managedBy: 'engine-owned', fields: { ...RECYCLE_BIN_ENTRY_FIELDS } };

const nodeConfig = {
  approvers: [{ type: 'user' as const, value: APPROVER }],
  behavior: 'first_response' as const,
  lockRecord: true,
  approvalStatusField: 'approval_status',
};

let current: ObjectQL | undefined;

afterEach(async () => {
  try { await current?.destroy(); } catch { /* noop */ }
  current = undefined;
});

interface Rig {
  engine: ObjectQL;
  svc?: ApprovalService;
  plugin?: ApprovalsServicePlugin;
}

async function boot(options: { approvals: boolean } = { approvals: true }): Promise<Rig> {
  const engine = new ObjectQL();
  current = engine;
  engine.registerDriver(new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  }), true);
  await engine.init();
  for (const def of [leaveRequest, trip, tripExpense, bin, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation]) {
    engine.registry.registerObject(def as any, PKG, PKG);
  }
  await engine.syncSchemas();
  await installDefaultOrganization(engine);

  const services: Record<string, unknown> = { objectql: engine };
  let plugin: ApprovalsServicePlugin | undefined;
  if (options.approvals) {
    const ctx: any = {
      getService: (name: string) => {
        if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
        return services[name];
      },
      registerService: (name: string, svc: unknown) => { services[name] = svc; },
      hook: () => {},
      logger: { info: () => {}, debug: () => {}, warn: () => {}, error: () => {} },
    };
    plugin = new ApprovalsServicePlugin();
    await plugin.start(ctx);
  }
  return { engine, svc: services.approvals as ApprovalService | undefined, plugin };
}

/** Open an approval on a record, as the approval node does: the record then reads `pending`. */
async function submit(rig: Rig, object: string, recordId: string): Promise<void> {
  await rig.svc!.openNodeRequest({
    object, recordId, runId: `run_${recordId}`, nodeId: 'review', flowName: 'review',
    config: nodeConfig as any, submitterId: SUBMITTER,
    record: { id: recordId, title: recordId },
  }, asUser(SUBMITTER));
}

const rowOf = async (engine: ObjectQL, object: string, id: string) =>
  ((await engine.find(object, { where: { id }, context: SYSTEM } as any)) as any[])[0];
const entryOf = async (engine: ObjectQL, recordId: string) =>
  ((await engine.find('sys_recycle_bin', { where: { record_id: recordId }, context: SYSTEM } as any)) as any[])[0];
const requestsOf = async (engine: ObjectQL, recordId: string) =>
  (await engine.find('sys_approval_request', { where: { record_id: recordId }, context: SYSTEM } as any)) as any[];

/** The refusal a restore throws, as the code and status a reader branches on and the row it names. */
async function refusalOf(engine: ObjectQL, entryId: string) {
  try {
    await engine.restore(entryId, { context: asUser(SUBMITTER) });
  } catch (err: any) {
    return { code: err?.code, status: err?.status, object: err?.object, recordId: err?.recordId, field: err?.field, entryId: err?.entryId };
  }
  return undefined;
}

describe('[ADR-0148 D2] restoring a record deleted while its approval was pending', () => {
  it('refuses 409 RESTORE_APPROVAL_CANCELLED: nothing comes back and the entry stays', async () => {
    const rig = await boot();
    await rig.engine.insert(REQ, { id: 'LR1', title: 'Leave', approval_status: 'draft' }, { context: SYSTEM });
    await submit(rig, REQ, 'LR1');
    expect((await rowOf(rig.engine, REQ, 'LR1')).approval_status).toBe('pending');

    await rig.engine.delete(REQ, { where: { id: 'LR1' }, context: asUser(SUBMITTER) } as any);
    expect((await requestsOf(rig.engine, 'LR1')).map((r) => [r.status, r.cancel_reason])).toEqual([['cancelled', 'record_deleted']]);
    const entry = await entryOf(rig.engine, 'LR1');
    expect(entry, 'the delete wrote a bin entry').toBeDefined();

    expect(await refusalOf(rig.engine, String(entry.id))).toEqual({
      code: RECYCLE_BIN_RESTORE_REFUSAL_CODES.approvalCancelled,
      status: RECYCLE_BIN_RESTORE_REFUSAL_STATUS,
      object: REQ, recordId: 'LR1', field: 'approval_status', entryId: String(entry.id),
    });
    expect(await rowOf(rig.engine, REQ, 'LR1')).toBeUndefined();
    expect(await entryOf(rig.engine, 'LR1')).toBeDefined();
  });

  it('control: a record the app wrote back to Draft in its own beforeDelete restores, though its request is cancelled `record_deleted`', async () => {
    const rig = await boot();
    // The app's own beforeDelete: a record waiting for approval goes back to Draft before it is deleted.
    rig.engine.registerHook('beforeDelete', async (ctx: any) => {
      const id = ctx?.input?.id ?? ctx?.previous?.id;
      if (!id) return;
      await rig.engine.update(REQ, { id, approval_status: 'draft' }, { context: SYSTEM });
    }, { object: REQ } as any);
    await rig.engine.insert(REQ, { id: 'LR2', title: 'Leave', approval_status: 'draft' }, { context: SYSTEM });
    await submit(rig, REQ, 'LR2');
    expect((await rowOf(rig.engine, REQ, 'LR2')).approval_status).toBe('pending');

    await rig.engine.delete(REQ, { where: { id: 'LR2' }, context: asUser(SUBMITTER) } as any);
    expect((await requestsOf(rig.engine, 'LR2')).map((r) => [r.status, r.cancel_reason])).toEqual([['cancelled', 'record_deleted']]);
    const entry = await entryOf(rig.engine, 'LR2');

    await expect(rig.engine.restore(String(entry.id), { context: asUser(SUBMITTER) })).resolves.toMatchObject({ recordId: 'LR2' });
    expect((await rowOf(rig.engine, REQ, 'LR2')).approval_status).toBe('draft');
  });

  it('control: a request a delete cancelled in an earlier life of the same id is not this entry\'s, and the restore succeeds', async () => {
    const rig = await boot();
    await rig.engine.insert(REQ, { id: 'LR3', title: 'Leave', approval_status: 'draft' }, { context: SYSTEM });
    await submit(rig, REQ, 'LR3');
    await rig.engine.delete(REQ, { where: { id: 'LR3' }, context: asUser(SUBMITTER) } as any);
    const entry = await entryOf(rig.engine, 'LR3');
    expect((await refusalOf(rig.engine, String(entry.id)))?.code).toBe('RESTORE_APPROVAL_CANCELLED');

    // The same request, read as one an earlier delete of this id cancelled: an hour before this entry's delete.
    const [request] = await requestsOf(rig.engine, 'LR3');
    const earlier = new Date(Date.parse(String(entry.deleted_at)) - 3_600_000).toISOString();
    await rig.engine.update('sys_approval_request', { id: request.id, completed_at: earlier }, { context: SYSTEM });

    await expect(rig.engine.restore(String(entry.id), { context: asUser(SUBMITTER) })).resolves.toMatchObject({ recordId: 'LR3' });
  });

  it('a detail row with its own approval, deleted with its master, refuses the master\'s entry and names the detail', async () => {
    const rig = await boot();
    await rig.engine.insert(MASTER, { id: 'T1', title: 'Trip' }, { context: SYSTEM });
    await rig.engine.insert(DETAIL, { id: 'X1', title: 'Hotel', trip: 'T1', approval_status: 'draft' }, { context: SYSTEM });
    await rig.engine.insert(DETAIL, { id: 'X2', title: 'Taxi', trip: 'T1', approval_status: 'draft' }, { context: SYSTEM });
    await submit(rig, DETAIL, 'X2');

    await rig.engine.delete(MASTER, { where: { id: 'T1' }, context: asUser(SUBMITTER) } as any);
    expect((await requestsOf(rig.engine, 'X2')).map((r) => [r.status, r.cancel_reason])).toEqual([['cancelled', 'record_deleted']]);
    const entry = await entryOf(rig.engine, 'T1');
    expect(entry, 'one entry holds the master and its details').toBeDefined();

    expect(await refusalOf(rig.engine, String(entry.id))).toEqual({
      code: 'RESTORE_APPROVAL_CANCELLED', status: 409,
      object: DETAIL, recordId: 'X2', field: 'approval_status', entryId: String(entry.id),
    });
    expect(await rowOf(rig.engine, MASTER, 'T1')).toBeUndefined();
    expect(await rowOf(rig.engine, DETAIL, 'X1')).toBeUndefined();
  });

  it('control: with no approvals plugin there is no judge, and a row reading `pending` restores', async () => {
    const rig = await boot({ approvals: false });
    await rig.engine.insert(REQ, { id: 'LR4', title: 'Leave', approval_status: 'pending' }, { context: SYSTEM });
    // The bookkeeping a cancelled approval would have left, written by hand.
    await rig.engine.insert('sys_approval_request', {
      id: 'req_lr4', object_name: REQ, record_id: 'LR4', status: 'cancelled', cancel_reason: 'record_deleted',
      completed_at: new Date(Date.now() + 3_600_000).toISOString(),
      node_config_json: JSON.stringify(nodeConfig),
    }, { context: SYSTEM });
    await rig.engine.delete(REQ, { where: { id: 'LR4' }, context: SYSTEM } as any);
    const entry = await entryOf(rig.engine, 'LR4');

    await expect(rig.engine.restore(String(entry.id), { context: SYSTEM })).resolves.toMatchObject({ recordId: 'LR4' });
    expect((await rowOf(rig.engine, REQ, 'LR4')).approval_status).toBe('pending');
  });

  it('the slot is the plugin\'s for as long as its hooks are bound, under the key the engine reads', async () => {
    const rig = await boot();
    expect(APPROVAL_CANCELLED_RESTORE_JUDGE_SLOT).toBe(Symbol.for('objectstack.objectql.approvalCancelledRestoreJudge'));
    expect(typeof (rig.engine as any)[APPROVAL_CANCELLED_RESTORE_JUDGE_SLOT]).toBe('function');
    await rig.plugin!.destroy();
    expect((rig.engine as any)[APPROVAL_CANCELLED_RESTORE_JUDGE_SLOT]).toBeUndefined();
  });
});
