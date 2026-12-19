// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0148 D2 risk list; rulings 7837998442 Q1 = A, Q2 = A, and 7853980586
 * letter B] A record deleted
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
 *  - the shape HotCRM's expense report ships: the approval's node names no
 *    `approvalStatusField`, the app writes the record's own `status`
 *    (`submitted` on submit), and its `beforeDelete` writes a Submitted
 *    record back to Draft before the delete. The request is still cancelled
 *    `record_deleted`, and the restore succeeds, reading Draft;
 *  - the platform judges only the status it writes (ruling 7853980586): the
 *    same shape with no Draft write is not judged, and restores reading the
 *    app's `submitted` as the delete left it;
 *  - the same shape on a detail that leaves through its master's cascade:
 *    the write back to Draft lands in the MASTER's `beforeDelete`, and the
 *    detail restores as a Draft; written in the detail's own `beforeDelete`
 *    it comes too late, because the bin snapshotted the detail before that
 *    hook ran, and the detail restores reading `submitted` (the hook records
 *    that it ran and wrote);
 *  - the same at two levels below the delete (trip, receipt, line): the write
 *    lands in the beforeDelete of the record the delete names, the trip, and
 *    the line restores as a Draft; written in the receipt's hook, the line's
 *    own master but itself a cascade member, it comes after the one snapshot
 *    read and the line restores reading `submitted`;
 *  - a request a delete cancelled in an EARLIER life of the same id (its
 *    `completed_at` before this entry's `deleted_at`) is not this entry's:
 *    the restore succeeds;
 *  - a detail row with its own approval, deleted with its master's cascade,
 *    refuses the master's entry, naming the detail, also when the walk's
 *    cancel of the detail lands more than a second before the entry is
 *    written (the entry's `deleted_at` is the delete's start, not the write);
 *  - a delete that lands between two steps of an approval whose object closes
 *    on its outcome (ADR-0162 D5, the passage: the decision is held back and
 *    the field keeps `pending`) ended that approval with the abandoned mark
 *    and cancelled nothing: the restore is refused all the same;
 *  - an entry holding more rows of one object than one `$in` batch is read
 *    in batches of at most {@link REQUEST_ID_BATCH} ids;
 *  - with the approvals plugin gone, the same entry restores reading
 *    `pending` beside its cancelled request: there is no judge, so no
 *    refusal;
 *  - `destroy()` empties the slot, and the key is the one the engine reads.
 *
 * ## The rig
 *
 * A real ObjectQL engine over better-sqlite3 with the recycle bin registered,
 * and the real `ApprovalsServicePlugin.start()`, as the lock read's rig
 * (`record-lock-one-read-37770.integration.test.ts`).
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RECYCLE_BIN_ENTRY_FIELDS, RECYCLE_BIN_RESTORE_REFUSAL_CODES, RECYCLE_BIN_RESTORE_REFUSAL_STATUS } from '@objectstack/spec/data';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { APPROVAL_CANCELLED_RESTORE_JUDGE_SLOT, REQUEST_ID_BATCH, approvalCancelledRows } from './restore-judge-producer.js';

/** A request with an approval status mirror, as a leave or expense form carries. */
const REQ = 'rb_leave_request';
/**
 * HotCRM's expense report shape: the record's own `status` is the app's, and
 * the approval's node names no `approvalStatusField`.
 */
const REPORT = 'rb_expense_report';
/** A master with no approval of its own, and its detail, which has one. */
const MASTER = 'rb_trip';
const DETAIL = 'rb_trip_expense';
/** A detail of the same master in HotCRM's expense report shape: an app-written `status`. */
const RECEIPT = 'rb_trip_receipt';
/** A detail of a receipt, two levels below the trip, in the same app-written-status shape. */
const LINE = 'rb_trip_receipt_line';
const PKG = 'restore-approval-cancelled-test';

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const SUBMITTER = 'u_submitter';
const APPROVER = 'u_approver';
const asUser = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;

const idField = { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true };
const title = { name: 'title', label: 'Title', type: 'text' as const };
const approvalStatus = { name: 'approval_status', label: 'Approval Status', type: 'text' as const };

const leaveRequest = { name: REQ, label: 'Leave Request', fields: { id: idField, title, approval_status: approvalStatus } };
const expenseReport = {
  name: REPORT, label: 'Expense Report',
  fields: { id: idField, title, status: { name: 'status', label: 'Status', type: 'text' as const } },
};
const trip = { name: MASTER, label: 'Trip', fields: { id: idField, title } };
const tripExpense = {
  name: DETAIL, label: 'Trip Expense',
  fields: {
    id: idField, title, approval_status: approvalStatus,
    trip: { name: 'trip', label: 'Trip', type: 'master_detail' as const, reference: MASTER },
  },
};
const tripReceipt = {
  name: RECEIPT, label: 'Trip Receipt',
  fields: {
    id: idField, title, status: { name: 'status', label: 'Status', type: 'text' as const },
    trip: { name: 'trip', label: 'Trip', type: 'master_detail' as const, reference: MASTER },
  },
};
const receiptLine = {
  name: LINE, label: 'Trip Receipt Line',
  fields: {
    id: idField, title, status: { name: 'status', label: 'Status', type: 'text' as const },
    receipt: { name: 'receipt', label: 'Receipt', type: 'master_detail' as const, reference: RECEIPT },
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

/** HotCRM's expense approval node: the same, naming no `approvalStatusField`. */
const reportNodeConfig = {
  approvers: nodeConfig.approvers,
  behavior: nodeConfig.behavior,
  lockRecord: true,
};

let current: ObjectQL | undefined;

afterEach(async () => {
  vi.useRealTimers();
  try { await current?.destroy(); } catch { /* noop */ }
  current = undefined;
});

interface Rig {
  engine: ObjectQL;
  svc: ApprovalService;
  plugin: ApprovalsServicePlugin;
}

async function boot(): Promise<Rig> {
  const engine = new ObjectQL();
  current = engine;
  engine.registerDriver(new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  }), true);
  await engine.init();
  for (const def of [leaveRequest, expenseReport, trip, tripExpense, tripReceipt, receiptLine, bin, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation]) {
    engine.registry.registerObject(def as any, PKG, PKG);
  }
  await engine.syncSchemas();
  await installDefaultOrganization(engine);

  const services: Record<string, unknown> = { objectql: engine };
  const ctx: any = {
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
      return services[name];
    },
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    hook: () => {},
    logger: { info: () => {}, debug: () => {}, warn: () => {}, error: () => {} },
  };
  const plugin = new ApprovalsServicePlugin();
  await plugin.start(ctx);
  return { engine, svc: services.approvals as ApprovalService, plugin };
}

/** Open an approval on a record, as the approval node does: the record then reads `pending`. */
async function submit(rig: Rig, object: string, recordId: string, config: Record<string, unknown> = nodeConfig): Promise<void> {
  await rig.svc.openNodeRequest({
    object, recordId, runId: `run_${recordId}`, nodeId: 'review', flowName: 'review',
    config: config as any, submitterId: SUBMITTER,
    record: { id: recordId, title: recordId },
  }, asUser(SUBMITTER));
}

/**
 * Submit an expense report as HotCRM's flow does: the flow writes the record's
 * own `status`, and the approval node it opens names no status field.
 */
async function submitReport(rig: Rig, recordId: string): Promise<void> {
  await rig.engine.update(REPORT, { id: recordId, status: 'submitted' }, { context: SYSTEM });
  await submit(rig, REPORT, recordId, reportNodeConfig);
}

/** Submit a trip receipt the same way: the app writes `status`, the node names no status field. */
async function submitReceipt(rig: Rig, recordId: string): Promise<void> {
  await rig.engine.update(RECEIPT, { id: recordId, status: 'submitted' }, { context: SYSTEM });
  await submit(rig, RECEIPT, recordId, reportNodeConfig);
}

/** Submit a receipt line the same way. */
async function submitLine(rig: Rig, recordId: string): Promise<void> {
  await rig.engine.update(LINE, { id: recordId, status: 'submitted' }, { context: SYSTEM });
  await submit(rig, LINE, recordId, reportNodeConfig);
}

const rowOf = async (engine: ObjectQL, object: string, id: string) =>
  ((await engine.find(object, { where: { id }, context: SYSTEM } satisfies EngineQueryOptions)) as any[])[0];
const entryOf = async (engine: ObjectQL, recordId: string) =>
  ((await engine.find('sys_recycle_bin', { where: { record_id: recordId }, context: SYSTEM } satisfies EngineQueryOptions)) as any[])[0];
const requestsOf = async (engine: ObjectQL, recordId: string) =>
  (await engine.find('sys_approval_request', { where: { record_id: recordId }, context: SYSTEM } satisfies EngineQueryOptions)) as any[];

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

  it('control: HotCRM\'s expense report shape (no status field on the node, an app-written status put back to Draft in its own beforeDelete) restores as a Draft, though its request is cancelled `record_deleted`', async () => {
    const rig = await boot();
    // The app's own beforeDelete: a Submitted report goes back to Draft before it is deleted.
    rig.engine.registerHook('beforeDelete', async (ctx: any) => {
      const id = ctx?.input?.id ?? ctx?.previous?.id;
      if (!id) return;
      const was = (await rowOf(rig.engine, REPORT, String(id)))?.status;
      if (was === 'submitted') await rig.engine.update(REPORT, { id, status: 'draft' }, { context: SYSTEM });
    }, { object: REPORT } as any);
    await rig.engine.insert(REPORT, { id: 'ER1', title: 'Expenses', status: 'draft' }, { context: SYSTEM });
    await submitReport(rig, 'ER1');
    expect((await rowOf(rig.engine, REPORT, 'ER1')).status).toBe('submitted');
    expect(JSON.parse((await requestsOf(rig.engine, 'ER1'))[0].node_config_json).approvalStatusField, 'the node names no status field').toBeUndefined();

    await rig.engine.delete(REPORT, { where: { id: 'ER1' }, context: asUser(SUBMITTER) } as any);
    expect((await requestsOf(rig.engine, 'ER1')).map((r) => [r.status, r.cancel_reason])).toEqual([['cancelled', 'record_deleted']]);
    const entry = await entryOf(rig.engine, 'ER1');

    await expect(rig.engine.restore(String(entry.id), { context: asUser(SUBMITTER) })).resolves.toMatchObject({ recordId: 'ER1' });
    expect((await rowOf(rig.engine, REPORT, 'ER1')).status).toBe('draft');
  });

  it('the platform judges only the status it writes: an approval whose node names no status field is not judged, and its record restores as the delete left it', async () => {
    const rig = await boot();
    // The same shape with no Draft write: the app-written status stays `submitted`.
    await rig.engine.insert(REPORT, { id: 'ER2', title: 'Expenses', status: 'draft' }, { context: SYSTEM });
    await submitReport(rig, 'ER2');

    await rig.engine.delete(REPORT, { where: { id: 'ER2' }, context: asUser(SUBMITTER) } as any);
    expect((await requestsOf(rig.engine, 'ER2')).map((r) => [r.status, r.cancel_reason])).toEqual([['cancelled', 'record_deleted']]);
    const entry = await entryOf(rig.engine, 'ER2');

    await expect(rig.engine.restore(String(entry.id), { context: asUser(SUBMITTER) })).resolves.toMatchObject({ recordId: 'ER2' });
    expect((await rowOf(rig.engine, REPORT, 'ER2')).status).toBe('submitted');
  });

  it('a detail in that shape that leaves through its master\'s cascade is put back to Draft in the MASTER\'s beforeDelete, and restores as a Draft', async () => {
    const rig = await boot();
    // The app's master-side beforeDelete: the trip's Submitted receipts go back to Draft before the delete starts.
    rig.engine.registerHook('beforeDelete', async (ctx: any) => {
      const id = ctx?.input?.id ?? ctx?.previous?.id;
      if (!id) return;
      const receipts = (await rig.engine.find(RECEIPT, { where: { trip: String(id), status: 'submitted' }, context: SYSTEM } satisfies EngineQueryOptions)) as any[];
      for (const r of receipts) await rig.engine.update(RECEIPT, { id: r.id, status: 'draft' }, { context: SYSTEM });
    }, { object: MASTER } as any);
    await rig.engine.insert(MASTER, { id: 'T5', title: 'Trip' }, { context: SYSTEM });
    await rig.engine.insert(RECEIPT, { id: 'RC1', title: 'Hotel', trip: 'T5', status: 'draft' }, { context: SYSTEM });
    await submitReceipt(rig, 'RC1');

    await rig.engine.delete(MASTER, { where: { id: 'T5' }, context: asUser(SUBMITTER) } as any);
    expect((await requestsOf(rig.engine, 'RC1')).map((r) => [r.status, r.cancel_reason])).toEqual([['cancelled', 'record_deleted']]);
    const entry = await entryOf(rig.engine, 'T5');

    await expect(rig.engine.restore(String(entry.id), { context: asUser(SUBMITTER) })).resolves.toMatchObject({ recordId: 'T5' });
    expect((await rowOf(rig.engine, RECEIPT, 'RC1')).status).toBe('draft');
  });

  it('the same write in the detail\'s own beforeDelete comes after the bin snapshotted it: the detail restores reading `submitted`', async () => {
    const rig = await boot();
    // The root pattern, misplaced on a cascade member: its own hook runs inside the walk, after the snapshot.
    // `wrote` records what the hook read back after its own write, so the pin shows the hook ran and wrote.
    const wrote: Array<[string, string]> = [];
    rig.engine.registerHook('beforeDelete', async (ctx: any) => {
      const id = ctx?.input?.id ?? ctx?.previous?.id;
      if (!id) return;
      const was = (await rowOf(rig.engine, RECEIPT, String(id)))?.status;
      if (was !== 'submitted') return;
      await rig.engine.update(RECEIPT, { id, status: 'draft' }, { context: SYSTEM });
      wrote.push([String(id), (await rowOf(rig.engine, RECEIPT, String(id)))?.status]);
    }, { object: RECEIPT } as any);
    await rig.engine.insert(MASTER, { id: 'T6', title: 'Trip' }, { context: SYSTEM });
    await rig.engine.insert(RECEIPT, { id: 'RC2', title: 'Taxi', trip: 'T6', status: 'draft' }, { context: SYSTEM });
    await submitReceipt(rig, 'RC2');

    await rig.engine.delete(MASTER, { where: { id: 'T6' }, context: asUser(SUBMITTER) } as any);
    expect(wrote).toEqual([['RC2', 'draft']]);
    const entry = await entryOf(rig.engine, 'T6');

    await expect(rig.engine.restore(String(entry.id), { context: asUser(SUBMITTER) })).resolves.toMatchObject({ recordId: 'T6' });
    expect((await rowOf(rig.engine, RECEIPT, 'RC2')).status).toBe('submitted');
  });

  it('a record two levels below the delete is put back to Draft in the beforeDelete of the record the delete names (the trip), and restores as a Draft', async () => {
    const rig = await boot();
    // The trip's beforeDelete reaches down both levels: its receipts' Submitted lines go back to Draft.
    rig.engine.registerHook('beforeDelete', async (ctx: any) => {
      const id = ctx?.input?.id ?? ctx?.previous?.id;
      if (!id) return;
      const receipts = (await rig.engine.find(RECEIPT, { where: { trip: String(id) }, context: SYSTEM } satisfies EngineQueryOptions)) as any[];
      for (const rc of receipts) {
        const lines = (await rig.engine.find(LINE, { where: { receipt: String(rc.id), status: 'submitted' }, context: SYSTEM } satisfies EngineQueryOptions)) as any[];
        for (const l of lines) await rig.engine.update(LINE, { id: l.id, status: 'draft' }, { context: SYSTEM });
      }
    }, { object: MASTER } as any);
    await rig.engine.insert(MASTER, { id: 'T7', title: 'Trip' }, { context: SYSTEM });
    await rig.engine.insert(RECEIPT, { id: 'RC3', title: 'Hotel', trip: 'T7', status: 'draft' }, { context: SYSTEM });
    await rig.engine.insert(LINE, { id: 'RL1', title: 'Night 1', receipt: 'RC3', status: 'draft' }, { context: SYSTEM });
    await submitLine(rig, 'RL1');

    await rig.engine.delete(MASTER, { where: { id: 'T7' }, context: asUser(SUBMITTER) } as any);
    expect(await rowOf(rig.engine, LINE, 'RL1')).toBeUndefined();
    expect((await requestsOf(rig.engine, 'RL1')).map((r) => [r.status, r.cancel_reason])).toEqual([['cancelled', 'record_deleted']]);
    const entry = await entryOf(rig.engine, 'T7');

    await expect(rig.engine.restore(String(entry.id), { context: asUser(SUBMITTER) })).resolves.toMatchObject({ recordId: 'T7' });
    expect((await rowOf(rig.engine, LINE, 'RL1')).status).toBe('draft');
  });

  it('the same write in the beforeDelete of the line\'s own master (the receipt, itself a cascade member) runs after the bin snapshotted the line: it restores reading `submitted`', async () => {
    const rig = await boot();
    // The intermediate master's hook: right when the receipt is deleted by itself, too late inside the trip's cascade.
    const wrote: Array<[string, string]> = [];
    rig.engine.registerHook('beforeDelete', async (ctx: any) => {
      const id = ctx?.input?.id ?? ctx?.previous?.id;
      if (!id) return;
      const lines = (await rig.engine.find(LINE, { where: { receipt: String(id), status: 'submitted' }, context: SYSTEM } satisfies EngineQueryOptions)) as any[];
      for (const l of lines) {
        await rig.engine.update(LINE, { id: l.id, status: 'draft' }, { context: SYSTEM });
        wrote.push([String(l.id), (await rowOf(rig.engine, LINE, String(l.id)))?.status]);
      }
    }, { object: RECEIPT } as any);
    await rig.engine.insert(MASTER, { id: 'T8', title: 'Trip' }, { context: SYSTEM });
    await rig.engine.insert(RECEIPT, { id: 'RC4', title: 'Hotel', trip: 'T8', status: 'draft' }, { context: SYSTEM });
    await rig.engine.insert(LINE, { id: 'RL2', title: 'Night 1', receipt: 'RC4', status: 'draft' }, { context: SYSTEM });
    await submitLine(rig, 'RL2');

    await rig.engine.delete(MASTER, { where: { id: 'T8' }, context: asUser(SUBMITTER) } as any);
    expect(wrote).toEqual([['RL2', 'draft']]);
    const entry = await entryOf(rig.engine, 'T8');

    await expect(rig.engine.restore(String(entry.id), { context: asUser(SUBMITTER) })).resolves.toMatchObject({ recordId: 'T8' });
    expect((await rowOf(rig.engine, LINE, 'RL2')).status).toBe('submitted');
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

  it('a detail\'s cancel more than a second before the entry is written still refuses the master\'s entry', async () => {
    // Only `Date` is faked: the clock stands still unless the test moves it.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-18T09:00:00.000Z'));
    const rig = await boot();
    // After the approvals plugin's own afterDelete (priority 50) has cancelled
    // the detail's request, the walk takes two more seconds before the entry is
    // written: a long cascade, or a remote store.
    rig.engine.registerHook('afterDelete', async () => {
      vi.setSystemTime(new Date(Date.now() + 2_000));
    }, { object: DETAIL, priority: 200 } as any);
    await rig.engine.insert(MASTER, { id: 'T2', title: 'Trip' }, { context: SYSTEM });
    await rig.engine.insert(DETAIL, { id: 'X3', title: 'Flight', trip: 'T2', approval_status: 'draft' }, { context: SYSTEM });
    await submit(rig, DETAIL, 'X3');

    await rig.engine.delete(MASTER, { where: { id: 'T2' }, context: asUser(SUBMITTER) } as any);
    const [request] = await requestsOf(rig.engine, 'X3');
    expect([request.status, request.cancel_reason]).toEqual(['cancelled', 'record_deleted']);
    const entry = await entryOf(rig.engine, 'T2');
    expect(Date.now() - Date.parse(String(request.completed_at)), 'the cancel landed more than a second before the walk ended').toBeGreaterThan(1_000);

    expect(await refusalOf(rig.engine, String(entry.id))).toEqual({
      code: 'RESTORE_APPROVAL_CANCELLED', status: 409,
      object: DETAIL, recordId: 'X3', field: 'approval_status', entryId: String(entry.id),
    });
  });

  it('a delete between two steps of an approval (ADR-0162 D5, the passage) ends it with the abandoned mark, and the restore is refused', async () => {
    const rig = await boot();
    await rig.engine.insert(REQ, { id: 'LR5', title: 'Leave', approval_status: 'draft' }, { context: SYSTEM });
    await submit(rig, REQ, 'LR5');
    // The passage, as a held-back decision leaves it: the step is decided and
    // marked not judged yet, no request is pending, and the field keeps `pending`.
    const [open] = await requestsOf(rig.engine, 'LR5');
    await rig.engine.update('sys_approval_request', {
      id: open.id, status: 'approved', completed_at: new Date().toISOString(),
      root_run_id: 'root_LR5', unjudged_since: new Date().toISOString(),
    }, { context: SYSTEM });
    expect((await rowOf(rig.engine, REQ, 'LR5')).approval_status).toBe('pending');

    await rig.engine.delete(REQ, { where: { id: 'LR5' }, context: asUser(SUBMITTER) } as any);
    const [ended] = await requestsOf(rig.engine, 'LR5');
    expect(ended.status, 'nothing was pending, so nothing was cancelled').toBe('approved');
    expect(JSON.parse(ended.node_config_json).__abandoned?.reason).toBe('the record was deleted.');
    const entry = await entryOf(rig.engine, 'LR5');

    expect(await refusalOf(rig.engine, String(entry.id))).toEqual({
      code: 'RESTORE_APPROVAL_CANCELLED', status: 409,
      object: REQ, recordId: 'LR5', field: 'approval_status', entryId: String(entry.id),
    });
    expect(await rowOf(rig.engine, REQ, 'LR5')).toBeUndefined();
  });

  it('control: with no approvals plugin bound there is no judge, and the same entry restores reading `pending`', async () => {
    const rig = await boot();
    await rig.engine.insert(REQ, { id: 'LR4', title: 'Leave', approval_status: 'draft' }, { context: SYSTEM });
    await submit(rig, REQ, 'LR4');
    await rig.engine.delete(REQ, { where: { id: 'LR4' }, context: asUser(SUBMITTER) } as any);
    const entry = await entryOf(rig.engine, 'LR4');
    // The plugin goes; its cancelled request stays behind in the bookkeeping.
    await rig.plugin.destroy();
    expect((await requestsOf(rig.engine, 'LR4')).map((r) => [r.status, r.cancel_reason])).toEqual([['cancelled', 'record_deleted']]);

    await expect(rig.engine.restore(String(entry.id), { context: asUser(SUBMITTER) })).resolves.toMatchObject({ recordId: 'LR4' });
    expect((await rowOf(rig.engine, REQ, 'LR4')).approval_status).toBe('pending');
  });

  it('the slot is the plugin\'s for as long as its hooks are bound, under the key the engine reads', async () => {
    const rig = await boot();
    expect(APPROVAL_CANCELLED_RESTORE_JUDGE_SLOT).toBe(Symbol.for('objectstack.objectql.approvalCancelledRestoreJudge'));
    expect(typeof (rig.engine as any)[APPROVAL_CANCELLED_RESTORE_JUDGE_SLOT]).toBe('function');
    await rig.plugin.destroy();
    expect((rig.engine as any)[APPROVAL_CANCELLED_RESTORE_JUDGE_SLOT]).toBeUndefined();
  });
});


describe('[ADR-0148 D2] the restore judge reads an entry\'s ids in batches', () => {
  it('an entry holding more rows of one object than one batch names at most REQUEST_ID_BATCH ids in each read', async () => {
    const sizes: number[] = [];
    const engine = {
      async find(_object: string, query: Record<string, unknown>) {
        const recordId = (query.where as any)?.record_id ?? (query.where as any)?.$and?.[0]?.record_id;
        sizes.push(Array.isArray(recordId?.$in) ? recordId.$in.length : 1);
        return [];
      },
    };
    const rows = Array.from({ length: REQUEST_ID_BATCH + 1 }, (_, i) => ({ object: DETAIL, id: `X${i}`, values: { approval_status: 'pending' } }));
    expect(await approvalCancelledRows(engine, rows, new Date().toISOString())).toEqual([]);
    expect(sizes).toEqual([REQUEST_ID_BATCH, 1]);
  });
});
