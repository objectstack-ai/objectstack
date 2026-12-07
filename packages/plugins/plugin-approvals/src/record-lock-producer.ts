// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D9] The approvals plugin's producer for the one lock read the data
 * layer owns (`@objectstack/objectql` `record-lock-read.ts`).
 *
 * The engine composes two producers: its own closed-state judgement and this
 * one. This one answers which records an approval holds, and whose approval
 * holds each, through an internal seam: the engine slot named by the
 * `Symbol.for` key below, filled when the record lock is bound and cleared with
 * it. Nothing here is a contract member, and no other package fills the slot.
 *
 * ## What it answers
 *
 * A record is held by an approval, for this read, where a caller's write of it
 * is refused by the approvals plugin's lock hooks for a reason that belongs to
 * the record and not to the write:
 *
 *  - a pending request on it under a node whose `lockRecord` is not `false`
 *    (the record lock's judgement, `recordsHeldByLockingApproval`); and
 *  - on an object that declares `closedStates`, a passage of an approval: a
 *    decided request carrying the mark, which is still the approval's latest
 *    on the record and whose approval was not abandoned (the hold of ADR-0162
 *    D5, `approvalInPassage`). A passage does not ask the node's `lockRecord`.
 *
 * Its lines are held with it (`'master'`, which wins when both hold): a
 * `master_detail` line whose master is so held, judged by the detail-row lock's
 * reads. The hold lets go where D9 says it does: in the revise window of a
 * returned request, and while a request is pending under a node that declares
 * `lockRecord: false` (neither is pending-locking, and neither is a passage:
 * the newer request is not marked).
 *
 * What belongs to a write is left out: the approval's own runs, a write that
 * carries only the mirror field, and a system context are passes of the lock
 * hooks, not properties of the record.
 *
 * The approvals-family read (`IApprovalService.getRecordLock` /
 * `getRecordLocks`) is not this one and is not touched: it answers for a
 * pending request only, as published.
 *
 * ⚠️ It answers for the records, not for a caller, and reads the bookkeeping
 * as SYSTEM. Whether the asker may learn the answer is the data layer's
 * question, settled before the producer is asked: every id it is handed is one
 * the caller can read.
 */

import {
  approvalInPassage,
  declaresClosedStates,
  detailRowsHeldByLockingApproval,
  masterEdgesOf,
  passageRequestsFor,
  recordsHeldByLockingApproval,
  scalarFk,
} from './lifecycle-hooks.js';

/** The approvals plugin's own bookkeeping reads run as SYSTEM, as the lock hooks' do. */
const SYSTEM_CTX = { isSystem: true, positions: [] as string[], permissions: [] as string[] };

/**
 * The engine slot the data layer reads its approvals producer from — the key
 * `@objectstack/objectql` names `APPROVAL_RECORD_LOCK_PRODUCER`, spelled here
 * by the same `Symbol.for` key so neither package imports the other.
 */
export const APPROVAL_RECORD_LOCK_PRODUCER_SLOT: unique symbol = Symbol.for('objectstack.objectql.approvalRecordLockProducer');

/** The engine surface the producer reads. */
type ProducerEngine = Parameters<typeof detailRowsHeldByLockingApproval>[0];

/** The ids among `recordIds` of `objectName` held in a passage of an approval. */
async function recordsHeldInPassage(
  engine: ProducerEngine,
  objectName: string,
  recordIds: readonly string[],
): Promise<Set<string>> {
  const held = new Set<string>();
  if (recordIds.length === 0) return held;
  for (const marked of await passageRequestsFor(engine, objectName, recordIds)) {
    const recordId = String(marked?.record_id ?? '');
    if (!recordId || held.has(recordId)) continue;
    if (await approvalInPassage(engine, marked)) held.add(recordId);
  }
  return held;
}

/**
 * The ids among `recordIds` that are `master_detail` lines of a master held in
 * a passage: one SYSTEM read of the lines' foreign keys, then the passage
 * judgement per edge over the masters they name.
 *
 * Only edges whose master declares `closedStates` are read: no other master
 * can be in a passage, so a line under none of them is not read here at all.
 * Where one is, the foreign keys are read a second time, beside the same read
 * of the pending arm ({@link detailRowsHeldByLockingApproval}). That is kept
 * on purpose: the two arms are the approvals plugin's two lock judgements,
 * each also read on its own by the write hooks, and sharing one read would
 * thread a row cache through both. The cost is one read by at most the page's
 * ids, on objects that hang under a master declaring `closedStates`.
 */
async function detailRowsHeldInPassage(
  engine: ProducerEngine,
  objectName: string,
  recordIds: readonly string[],
): Promise<Set<string>> {
  const held = new Set<string>();
  if (recordIds.length === 0) return held;
  const edges = masterEdgesOf(engine, objectName).filter((e) => declaresClosedStates(engine, e.master));
  if (edges.length === 0) return held;
  const rows = await engine.find(objectName, {
    where: recordIds.length === 1 ? { id: recordIds[0] } : { id: { $in: [...recordIds] } },
    fields: ['id', ...edges.map((e) => e.fk)],
    limit: recordIds.length,
    context: { ...SYSTEM_CTX, positions: [], permissions: [] },
  });
  const found = (Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>;
  for (const e of edges) {
    const masterIds = [...new Set(found.map((row) => scalarFk(row[e.fk])).filter((id): id is string => id !== null))];
    if (masterIds.length === 0) continue;
    const heldMasters = await recordsHeldInPassage(engine, e.master, masterIds);
    if (heldMasters.size === 0) continue;
    for (const row of found) {
      const masterId = scalarFk(row[e.fk]);
      if (masterId && heldMasters.has(masterId)) held.add(String(row.id));
    }
  }
  return held;
}

/**
 * [D9] Which of `recordIds` of `objectName` an approval holds, and whose
 * approval holds each: `'master'` for a line of a held master (it wins), else
 * `'record'`. An id absent from the answer is not held by an approval.
 */
export async function approvalRecordLocks(
  engine: ProducerEngine,
  objectName: string,
  recordIds: readonly string[],
): Promise<Map<string, 'record' | 'master'>> {
  const out = new Map<string, 'record' | 'master'>();
  const ids = [...new Set(recordIds.map(String).filter((id) => id !== ''))];
  if (ids.length === 0) return out;
  const [ownLockingNode, ownPassage, lineLockingNode, linePassage] = await Promise.all([
    recordsHeldByLockingApproval(engine, objectName, ids),
    recordsHeldInPassage(engine, objectName, ids),
    detailRowsHeldByLockingApproval(engine, objectName, ids),
    detailRowsHeldInPassage(engine, objectName, ids),
  ]);
  for (const id of ids) {
    if (lineLockingNode.has(id) || linePassage.has(id)) out.set(id, 'master');
    else if (ownLockingNode.has(id) || ownPassage.has(id)) out.set(id, 'record');
  }
  return out;
}

/**
 * Fill the engine's producer slot. Bound beside the record lock and the
 * detail-row lock it mirrors: a composition that binds no lock answers no
 * approval lock either.
 */
export function bindRecordLockProducer(engine: ProducerEngine): void {
  const producer = (object: string, recordIds: readonly string[]) => approvalRecordLocks(engine, object, recordIds);
  Object.defineProperty(engine, APPROVAL_RECORD_LOCK_PRODUCER_SLOT, {
    value: producer, configurable: true, enumerable: false, writable: true,
  });
}

/** Clear the engine's producer slot, beside unbinding the lock hooks. */
export function unbindRecordLockProducer(engine: object | undefined | null): void {
  if (!engine || typeof engine !== 'object') return;
  if (Object.prototype.hasOwnProperty.call(engine, APPROVAL_RECORD_LOCK_PRODUCER_SLOT)) {
    delete (engine as Record<symbol, unknown>)[APPROVAL_RECORD_LOCK_PRODUCER_SLOT];
  }
}
