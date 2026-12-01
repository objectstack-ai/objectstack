// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D9, #37770] The one lock read the data layer owns —
 * `ObjectQL#getRecordLock` / `ObjectQL#getRecordLocks` — composed from the
 * engine's closed-state judgement and this plugin's approvals judgement, which
 * the engine reads through the producer slot this plugin fills beside its lock
 * hooks (`record-lock-producer.ts`).
 *
 * ## What each pin holds
 *
 *  - every combination the card names, answered to a caller who can read the
 *    record: closed by its own state, a line of a closed master, held by an
 *    approval, a line of a held master, both locks at once (`closed_state`
 *    wins; within a reason `master` wins), neither, unreadable, missing;
 *  - the read exists without this plugin: then only closed states lock;
 *  - a caller whose field permissions hide the state field is told
 *    `closed_state` all the same;
 *  - the page form refuses more than 200 ids whole and answers entry by entry,
 *    a row counting only when its id IS the asked id;
 *  - a pending request under a `lockRecord: false` node is not a lock, and a
 *    decided one lets go, as the hooks do;
 *  - the approvals-family read is untouched: it still answers for a pending
 *    request only, so it calls a closed record unlocked;
 *  - the slot is the plugin's for as long as its hooks are bound: `destroy()`
 *    empties it, and the cross-package key is the one the engine reads.
 *
 * ## The rig
 *
 * `record-lock-read.integration.test.ts`'s: a real ObjectQL engine over
 * better-sqlite3 and the real `ApprovalsServicePlugin.start()`. Record
 * readability is the one stand-in, one middleware per business object; it also
 * refuses the reader any query that names the state field, which is what a
 * field permission hiding that field does to a read.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { APPROVAL_RECORD_LOCK_PRODUCER_SLOT } from './record-lock-producer.js';

/** Declares `closedStates: { stage: ['done'] }`; its approval node locks. */
const INV = 'lock_invoice';
/** A master-detail line of the invoice. */
const LINE = 'lock_invoice_line';
/** Declares no closed state; its approval node opts out of the lock. */
const MEMO = 'lock_memo';
const PKG = 'record-lock-one-read-test';
const READ_OPS = new Set(['find', 'findOne', 'count', 'aggregate']);

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string) => ({ userId, positions: [], permissions: [] }) as any;

const SUBMITTER = 'u_submitter';
const APPROVER = 'u_approver';
/** Reads every record but `hidden`, and is refused any query that names `stage`. */
const READER = 'u_reader';
/** Holds no read on any business object. */
const OUTSIDER = 'u_outsider';

/** Invoice ids: each one combination. */
const I = {
  closed: 'inv_closed',
  held: 'inv_held',
  both: 'inv_both',
  open: 'inv_open',
  hidden: 'inv_hidden',
} as const;
/** Line ids, one under each invoice that is not hidden. */
const L = {
  ofClosed: 'line_of_closed',
  ofHeld: 'line_of_held',
  ofBoth: 'line_of_both',
  ofOpen: 'line_of_open',
  hidden: 'line_hidden',
} as const;
const MISSING = 'no_such_record';

const CLOSED_OWN = { locked: true, lockSource: 'record', lockReason: 'closed_state' };
const CLOSED_MASTER = { locked: true, lockSource: 'master', lockReason: 'closed_state' };
const HELD_OWN = { locked: true, lockSource: 'record', lockReason: 'approval' };
const HELD_MASTER = { locked: true, lockSource: 'master', lockReason: 'approval' };
const OPEN = { locked: false };

const idField = { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true };
const title = { name: 'title', label: 'Title', type: 'text' as const };

const invoice = {
  name: INV, label: 'Invoice',
  fields: { id: idField, title, stage: { name: 'stage', label: 'Stage', type: 'text' as const } },
  closedStates: { stage: ['done'] },
};
const invoiceLine = {
  name: LINE, label: 'Invoice Line',
  fields: { id: idField, title, invoice: { name: 'invoice', label: 'Invoice', type: 'master_detail' as const, reference: INV } },
};
const memo = { name: MEMO, label: 'Memo', fields: { id: idField, title } };

const nodeConfig = (lockRecord: boolean) => ({
  approvers: [{ type: 'user' as const, value: APPROVER }],
  behavior: 'first_response' as const,
  lockRecord,
});

let current: ObjectQL | undefined;

afterEach(async () => {
  try { await current?.destroy(); } catch { /* noop */ }
  current = undefined;
});

function mentionsStage(value: unknown): boolean {
  return JSON.stringify(value ?? null).includes('"stage"');
}

/** Record readability, the stand-in (see the header), on one business object. */
function guardReads(engine: ObjectQL, object: string, hidden: readonly string[]): void {
  engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
    const ctx = op.context;
    if (READ_OPS.has(op.operation) && ctx && !ctx.isSystem && op.ast) {
      const user = String(ctx.userId ?? '');
      if (user === OUTSIDER || !user) {
        throw Object.assign(new Error(`[Security] Access denied: no read on '${object}'`), {
          code: 'PERMISSION_DENIED', status: 403,
        });
      }
      if (user === READER) {
        // A field permission hiding `stage` from the reader: any query naming it is refused.
        if (mentionsStage(op.ast.fields) || mentionsStage(op.ast.where)) {
          throw Object.assign(new Error(`[Security] '${object}.stage' is not readable`), {
            code: 'FIELD_NOT_ACCESSIBLE', status: 403,
          });
        }
        const scope = { id: { $nin: [...hidden] } };
        op.ast.where = op.ast.where ? { $and: [op.ast.where, scope] } : scope;
      }
    }
    return next();
  }, { object });
}

interface Rig {
  engine: ObjectQL;
  svc?: ApprovalService;
  plugin?: ApprovalsServicePlugin;
  requests: Map<string, string>;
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
  for (const def of [invoice, invoiceLine, memo, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation]) {
    engine.registry.registerObject(def as any, PKG, PKG);
  }
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  guardReads(engine, INV, [I.hidden]);
  guardReads(engine, LINE, [L.hidden]);
  guardReads(engine, MEMO, []);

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
  const svc = services.approvals as ApprovalService | undefined;

  for (const id of Object.values(I)) {
    await engine.insert(INV, { id, title: id, stage: 'draft' }, { context: SYSTEM } as any);
  }
  const lineUnder: Array<[string, string]> = [
    [L.ofClosed, I.closed], [L.ofHeld, I.held], [L.ofBoth, I.both], [L.ofOpen, I.open], [L.hidden, I.open],
  ];
  for (const [id, master] of lineUnder) {
    await engine.insert(LINE, { id, title: id, invoice: master }, { context: SYSTEM } as any);
  }
  await engine.insert(MEMO, { id: 'memo_a', title: 'memo_a' }, { context: SYSTEM } as any);

  const requests = new Map<string, string>();
  if (svc) {
    for (const [object, recordId, lockRecord] of [[INV, I.held, true], [INV, I.both, true], [MEMO, 'memo_a', false]] as const) {
      const opened = await svc.openNodeRequest({
        object, recordId, runId: `run_${recordId}`, nodeId: 'review', flowName: 'review',
        config: nodeConfig(lockRecord) as any, submitterId: SUBMITTER,
        record: { id: recordId, title: recordId },
      }, asUser(SUBMITTER)) as any;
      requests.set(recordId, String(opened.id));
    }
  }
  // Closed after the approvals opened: a system write is bound by neither lock.
  for (const id of [I.closed, I.both]) {
    await engine.update(INV, { id, stage: 'done' }, { context: SYSTEM } as any);
  }
  return { engine, svc, plugin, requests };
}

const lockAs = (rig: Rig, userId: string, object: string, id: string) =>
  rig.engine.getRecordLock(object, id, { context: asUser(userId) });
const locksAs = (rig: Rig, userId: string, object: string, ids: string[]) =>
  rig.engine.getRecordLocks(object, ids, { context: asUser(userId) });

describe('[ADR-0162 D9] ObjectQL#getRecordLock — one read for closed states and approvals', () => {
  it('answers each combination, with the reasons ordered as D9 orders them', async () => {
    const rig = await boot();
    for (const caller of [SUBMITTER, READER]) {
      expect(await lockAs(rig, caller, INV, I.closed), `${caller} closed`).toEqual(CLOSED_OWN);
      expect(await lockAs(rig, caller, INV, I.held), `${caller} held`).toEqual(HELD_OWN);
      // Both at once: closed_state before approval.
      expect(await lockAs(rig, caller, INV, I.both), `${caller} both`).toEqual(CLOSED_OWN);
      expect(await lockAs(rig, caller, INV, I.open), `${caller} neither`).toEqual(OPEN);
      expect(await lockAs(rig, caller, LINE, L.ofClosed), `${caller} line of closed`).toEqual(CLOSED_MASTER);
      expect(await lockAs(rig, caller, LINE, L.ofHeld), `${caller} line of held`).toEqual(HELD_MASTER);
      expect(await lockAs(rig, caller, LINE, L.ofBoth), `${caller} line of both`).toEqual(CLOSED_MASTER);
      expect(await lockAs(rig, caller, LINE, L.ofOpen), `${caller} line of neither`).toEqual(OPEN);
      expect(await lockAs(rig, caller, INV, MISSING), `${caller} missing`).toBeNull();
    }
    // Unreadable answers as missing does, whatever locks it.
    expect(await lockAs(rig, SUBMITTER, INV, I.hidden)).toEqual(OPEN);
    expect(await lockAs(rig, READER, INV, I.hidden)).toBeNull();
    expect(await lockAs(rig, READER, LINE, L.hidden)).toBeNull();
    await rig.engine.update(INV, { id: I.hidden, stage: 'done' }, { context: SYSTEM } as any);
    expect(await lockAs(rig, SUBMITTER, INV, I.hidden)).toEqual(CLOSED_OWN);
    expect(await lockAs(rig, READER, INV, I.hidden)).toBeNull();
  });

  it('agrees with the write path: what it calls locked, the caller\'s write is refused', async () => {
    const rig = await boot();
    const writeAs = async (object: string, id: string) => {
      try {
        await rig.engine.update(object, { id, title: 'edited' }, { context: asUser(SUBMITTER) } as any);
        return 'written';
      } catch (err: any) {
        return String(err?.code ?? err?.message);
      }
    };
    for (const [object, id] of [[INV, I.closed], [INV, I.held], [INV, I.both], [LINE, L.ofClosed], [LINE, L.ofHeld]] as const) {
      expect(await writeAs(object, id), `${object}/${id}`).toBe('RECORD_LOCKED');
    }
    expect(await writeAs(INV, I.open)).toBe('written');
    expect(await writeAs(LINE, L.ofOpen)).toBe('written');
  });

  it('tells a reader whose field permissions hide the state field that the record is closed', async () => {
    const rig = await boot();
    // The stand-in refuses the reader any query naming `stage`…
    const direct = await rig.engine.find(INV, { where: { stage: 'done' }, context: asUser(READER) } as any)
      .then(() => 'read', (err: any) => String(err?.code));
    expect(direct).toBe('FIELD_NOT_ACCESSIBLE');
    // …and the lock read tells them all the same, naming neither field nor value.
    const lock = await lockAs(rig, READER, INV, I.closed);
    expect(lock).toEqual(CLOSED_OWN);
    expect(JSON.stringify(lock)).not.toMatch(/stage|done/);
  });

  it('refuses a caller with no read on the object, the same for every id', async () => {
    const rig = await boot();
    for (const id of [I.closed, MISSING]) {
      const refusal = await lockAs(rig, OUTSIDER, INV, id).then(() => 'answered', (err: any) => `${err?.code} ${err?.status}`);
      expect(refusal, id).toBe('PERMISSION_DENIED 403');
    }
  });

  it('lets go where the hooks let go: a lockRecord:false node holds nothing, a decided request releases', async () => {
    const rig = await boot();
    expect(await lockAs(rig, SUBMITTER, MEMO, 'memo_a')).toEqual(OPEN);
    await rig.svc!.decide(rig.requests.get(I.held)!, { decision: 'approve', actorId: APPROVER }, asUser(APPROVER));
    expect(await lockAs(rig, READER, INV, I.held)).toEqual(OPEN);
    expect(await lockAs(rig, READER, LINE, L.ofHeld)).toEqual(OPEN);
  });

  it('leaves the approvals-family read as published: it answers for a pending request only', async () => {
    const rig = await boot();
    expect(await rig.svc!.getRecordLock(INV, I.closed, asUser(READER))).toEqual({ locked: false });
    expect(await rig.svc!.getRecordLock(INV, I.held, asUser(READER))).toEqual({ locked: true, lockSource: 'record' });
  });
});

describe('[ADR-0162 D9] the read without the approvals plugin', () => {
  it('answers from closed states alone', async () => {
    const rig = await boot({ approvals: false });
    expect((rig.engine as any)[APPROVAL_RECORD_LOCK_PRODUCER_SLOT]).toBeUndefined();
    expect(await lockAs(rig, READER, INV, I.closed)).toEqual(CLOSED_OWN);
    expect(await lockAs(rig, READER, INV, I.both)).toEqual(CLOSED_OWN);
    expect(await lockAs(rig, READER, LINE, L.ofClosed)).toEqual(CLOSED_MASTER);
    expect(await lockAs(rig, READER, INV, I.held)).toEqual(OPEN);
    expect(await lockAs(rig, READER, INV, MISSING)).toBeNull();
  });

  it('empties the slot when the plugin is destroyed, so the approvals half goes with its hooks', async () => {
    const rig = await boot();
    // The cross-package key: the engine reads the slot this plugin fills.
    expect(typeof (rig.engine as any)[Symbol.for('objectstack.objectql.approvalRecordLockProducer')]).toBe('function');
    expect(await lockAs(rig, READER, INV, I.held)).toEqual(HELD_OWN);
    await rig.plugin!.destroy();
    expect((rig.engine as any)[APPROVAL_RECORD_LOCK_PRODUCER_SLOT]).toBeUndefined();
    expect(await lockAs(rig, READER, INV, I.held)).toEqual(OPEN);
    expect(await lockAs(rig, READER, INV, I.closed)).toEqual(CLOSED_OWN);
  });
});

describe('[ADR-0162 D9] ObjectQL#getRecordLocks — the page form', () => {
  it('answers entry by entry, in order, each as the single read answers it', async () => {
    const rig = await boot();
    const ids = [I.closed, I.held, I.both, I.open, I.hidden, MISSING, I.closed, ''];
    expect(await locksAs(rig, READER, INV, ids)).toEqual([
      CLOSED_OWN, HELD_OWN, CLOSED_OWN, OPEN, null, null, CLOSED_OWN, null,
    ]);
    const lines = [L.ofClosed, L.ofHeld, L.ofBoth, L.ofOpen, L.hidden];
    expect(await locksAs(rig, READER, LINE, lines)).toEqual([CLOSED_MASTER, HELD_MASTER, CLOSED_MASTER, OPEN, null]);
    for (const id of [I.closed, I.held, I.open]) {
      const [entry] = await locksAs(rig, SUBMITTER, INV, [id]);
      expect(entry, id).toEqual(await lockAs(rig, SUBMITTER, INV, id));
    }
  });

  it('refuses more than 200 ids whole, and takes exactly 200', async () => {
    const rig = await boot();
    const over = Array.from({ length: 201 }, (_, i) => (i === 0 ? I.closed : `id_${i}`));
    const refusal = await locksAs(rig, READER, INV, over).then(() => 'answered', (err: any) => `${err?.code} ${err?.status}`);
    expect(refusal).toBe('VALIDATION_ERROR 400');
    const page = await locksAs(rig, READER, INV, over.slice(0, 200));
    expect(page).toHaveLength(200);
    expect(page[0]).toEqual(CLOSED_OWN);
    expect(page.slice(1).every((entry) => entry === null)).toBe(true);
  });

  it('answers without the approvals plugin too', async () => {
    const rig = await boot({ approvals: false });
    expect(await locksAs(rig, READER, INV, [I.closed, I.held, MISSING])).toEqual([CLOSED_OWN, OPEN, null]);
  });
});
