// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0148 D2 risk list; rulings 7837998442 Q1 = A, Q2 = A, and 7853980586
 * letter B, "the platform answers only for the status it writes"] The approvals
 * plugin's judge for the recycle bin's restore (`@objectstack/objectql`
 * `recycle-bin/restore.ts`): which rows of an entry would come back reading the
 * pending status of an approval that the entry's own delete ended. The
 * engine refuses such an entry `409 RESTORE_APPROVAL_CANCELLED`.
 *
 * ## Why the approvals plugin answers
 *
 * A record deleted while its approval is pending has that request closed
 * `cancelled` with reason `record_deleted` by this plugin's delete hook
 * (`bindRecordDeleteCancelHook`, `ApprovalService.cancelForDeletedRecord`).
 * The recycle bin keeps the row as it stood, so a restore would bring it back
 * reading the in-approval status, with no request left to decide it. Only this
 * plugin knows which field an approval mirrors its status onto (the node's
 * `approvalStatusField`, kept in the request's config snapshot), so only it
 * can tell that row apart from one the app put back to a non-approval value
 * before the delete. The engine reads the judgement through an internal seam:
 * the engine slot named by the `Symbol.for` key below, filled beside the
 * delete-cancel hook and cleared with it. Neither package imports the other.
 *
 * ## What it answers
 *
 * A row is refused when all three hold:
 *
 *  - this plugin's own rows say a delete ended the row's approval, in one of
 *    two shapes:
 *     - a request on it is `cancelled` with reason `record_deleted`: the
 *       delete found it pending (`cancelForDeletedRecord`), the cancel's
 *       instant is its `completed_at`;
 *     - [ADR-0162 D5, "the hold"] a decided (`approved` or `rejected`)
 *       request on it carries the abandoned mark with the reason
 *       {@link RECORD_DELETED_ABANDON_REASON}: the delete landed between two
 *       steps of an approval whose object closes on its outcome, where the
 *       decision is held back and the field keeps `pending`, so no request
 *       was pending to cancel (`endApprovalsOfDeletedRecord`). The mark's
 *       instant is its `at`;
 *  - that instant is at or after the entry's `deleted_at`, so a delete of an
 *    earlier life of the same id is not this entry's. The engine stamps
 *    `deleted_at` when the delete operation opens its capture, before the
 *    cascade walk (`@objectstack/objectql` `recycle-bin/capture.ts`), so the
 *    bound holds for every row of the entry: the root, whose hook runs after
 *    the entry is written, and each member, whose delete the walk runs (and
 *    whose hook runs) before it. Both instants are compared to the second,
 *    so a store that keeps one of them at a coarser precision does not
 *    reorder them. An entry whose `deleted_at` does not read as an instant
 *    is judged with no lower bound;
 *  - the snapshot row still reads `pending`, the value the approval's opening
 *    mirrors (`ApprovalService.openNodeRequest`) and a held-back decision
 *    keeps, in that request's `approvalStatusField`. A row the app wrote back
 *    to another value before the delete started restores. An approval whose
 *    node names no `approvalStatusField` is not judged (ruling 7853980586):
 *    the status it lives by is one the app writes and only the app can read,
 *    so the app leaves the record true before the delete starts, in the
 *    `beforeDelete` of the record the delete names, and its row restores as
 *    that left it. For a record the delete names, that is its own
 *    `beforeDelete`, which runs before the capture opens; for a record that
 *    leaves through a cascade it is the hook of the record that delete names,
 *    however many levels above it (a lookup or tree relation that cascades
 *    carries members the same way), because the capture snapshots every
 *    member of every level once, when the walk is collected, before any
 *    member's own `beforeDelete` runs, and never reads it again.
 *
 * Every row of the entry is judged: a detail row can carry its own approval.
 *
 * ## Reads
 *
 * One SYSTEM walk of the request table per object of the entry and per
 * {@link REQUEST_ID_BATCH} of its rows' ids, as the bin's own snapshot read
 * batches them, a page at a time by key. A read that fails, or a walk the
 * store cut short, is thrown, so the restore fails and writes nothing:
 * reading it as "no request" would bring the record back in approval.
 */

import { keysetWalk } from '@objectstack/types';
import { ABANDONED_SNAPSHOT_KEY } from './lifecycle-hooks.js';
import { RECORD_DELETED_ABANDON_REASON, RECORD_DELETED_CANCEL_REASON } from './record-deleted-cancel-note.js';

/** The approvals plugin's own bookkeeping reads run as SYSTEM, as the lock hooks' do. */
const SYSTEM_CTX = { isSystem: true, positions: [] as string[], permissions: [] as string[] };

/** How many requests one page of the judge's walk reads. */
const REQUEST_PAGE_SIZE = 200;

/**
 * How many record ids one walk names in its `$in`: the bin's own snapshot read
 * batch (`SNAPSHOT_READ_BATCH` in `@objectstack/objectql`
 * `recycle-bin/capture.ts`), which stays under every store's bound-parameter
 * cap. An entry holding more rows of one object is walked once per batch.
 */
export const REQUEST_ID_BATCH = 500;

/** The decisions a passage holds back, on which the abandoned mark of a deleted record's approval stands. */
const HELD_BACK_DECISIONS = ['approved', 'rejected'];

/** The status value an approval's opening mirrors onto the record. */
const PENDING_STATUS = 'pending';

/**
 * The engine slot the data layer reads its restore judge from: the key
 * `@objectstack/objectql` names `APPROVAL_CANCELLED_RESTORE_JUDGE`, spelled
 * here by the same `Symbol.for` key so neither package imports the other.
 */
export const APPROVAL_CANCELLED_RESTORE_JUDGE_SLOT: unique symbol = Symbol.for('objectstack.objectql.approvalCancelledRestoreJudge');

/** One row of a recycle-bin entry, as the engine hands it. */
export interface RestoreJudgeRow {
  readonly object: string;
  readonly id: string;
  readonly values: Readonly<Record<string, unknown>>;
}

/** A refused row and the status field it reads `pending` in. */
export interface RestoreJudgeRefusal {
  readonly object: string;
  readonly id: string;
  readonly field: string;
}

/** The engine surface the judge reads. */
export interface RestoreJudgeEngine {
  find(object: string, query: Record<string, unknown>): Promise<unknown>;
}

/** An instant, floored to the second, or `undefined` when the value does not read as one. */
function secondOf(value: unknown): number | undefined {
  const ms = value instanceof Date
    ? value.getTime()
    : typeof value === 'string' && value !== ''
      ? Date.parse(value)
      : typeof value === 'number'
        ? value
        : Number.NaN;
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}

/** A request's config snapshot as an object, or `undefined` when it does not read as one. */
function configOf(nodeConfig: unknown): Record<string, unknown> | undefined {
  let config: unknown = nodeConfig;
  if (typeof config === 'string') {
    try { config = JSON.parse(config); } catch { return undefined; }
  }
  return config && typeof config === 'object' ? (config as Record<string, unknown>) : undefined;
}

/** The `approvalStatusField` a request's config snapshot names, or `undefined`. */
function statusFieldOf(config: Record<string, unknown> | undefined): string | undefined {
  const field = config?.approvalStatusField;
  return typeof field === 'string' && field !== '' ? field : undefined;
}

/**
 * The instant a delete ended the approval `request` belongs to, or `undefined`
 * when this plugin's rows say no delete did: a request the delete cancelled
 * answers its `completed_at`; a decided request whose abandoned mark names the
 * deletion answers the mark's `at` (see the header).
 */
function deleteEndedAt(request: Record<string, unknown>, config: Record<string, unknown> | undefined): unknown {
  if (request.status === 'cancelled') {
    return request.cancel_reason === RECORD_DELETED_CANCEL_REASON ? request.completed_at : undefined;
  }
  if (!HELD_BACK_DECISIONS.includes(String(request.status))) return undefined;
  const mark = config?.[ABANDONED_SNAPSHOT_KEY];
  if (!mark || typeof mark !== 'object') return undefined;
  const { reason, at } = mark as { reason?: unknown; at?: unknown };
  return reason === RECORD_DELETED_ABANDON_REASON ? at : undefined;
}

/**
 * The rows of an entry that would come back reading the pending status of an
 * approval the entry's delete ended, in the order `rows` lists them, each
 * once (see the header for the three conditions).
 */
export async function approvalCancelledRows(
  engine: RestoreJudgeEngine,
  rows: ReadonlyArray<RestoreJudgeRow>,
  deletedAt: string | undefined,
): Promise<RestoreJudgeRefusal[]> {
  const idsByObject = new Map<string, Set<string>>();
  for (const row of rows) {
    const id = String(row.id ?? '');
    if (!row.object || !id) continue;
    const ids = idsByObject.get(row.object) ?? new Set<string>();
    ids.add(id);
    idsByObject.set(row.object, ids);
  }
  const floor = secondOf(deletedAt);
  /** object, id → the status fields an approval this delete ended mirrored onto it. */
  const fieldsOf = new Map<string, string[]>();
  for (const [object, idSet] of idsByObject) {
    const allIds = [...idSet];
    for (let i = 0; i < allIds.length; i += REQUEST_ID_BATCH) {
      const ids = allIds.slice(i, i + REQUEST_ID_BATCH);
      const walk = keysetWalk<Record<string, unknown>>(
        async (q) => {
          const page = await engine.find('sys_approval_request', {
            ...q,
            fields: ['id', 'record_id', 'status', 'cancel_reason', 'completed_at', 'node_config_json'],
            context: SYSTEM_CTX,
          });
          return (Array.isArray(page) ? page : []) as Array<Record<string, unknown>>;
        },
        {
          where: {
            object_name: object,
            record_id: ids.length === 1 ? ids[0] : { $in: ids },
            $or: [
              { status: 'cancelled', cancel_reason: RECORD_DELETED_CANCEL_REASON },
              { status: { $in: HELD_BACK_DECISIONS } },
            ],
          },
          pageSize: REQUEST_PAGE_SIZE,
        },
      );
      const requests: Array<Record<string, unknown>> = [];
      for await (const page of walk.pages()) requests.push(...page);
      if (walk.truncated) {
        // A store that did not apply the seek stopped the walk early: what it did
        // not read is not "no request", so the restore fails rather than judge.
        throw new Error(
          `[approvals] the ended requests of '${object}' could not all be read for a recycle-bin restore: the walk stopped ` +
            `after ${walk.scanned} rows, because the store did not apply the walk's key predicate.`,
        );
      }
      for (const request of requests) {
        const recordId = request?.record_id == null ? '' : String(request.record_id);
        if (!idSet.has(recordId)) continue;
        const config = configOf(request.node_config_json);
        const ended = deleteEndedAt(request, config);
        if (ended === undefined) continue;
        if (floor !== undefined) {
          const at = secondOf(ended);
          if (at === undefined || at < floor) continue;
        }
        const field = statusFieldOf(config);
        if (!field) continue;
        const key = `${object}\u0000${recordId}`;
        fieldsOf.set(key, [...(fieldsOf.get(key) ?? []), field]);
      }
    }
  }
  const refused: RestoreJudgeRefusal[] = [];
  for (const row of rows) {
    const fields = fieldsOf.get(`${row.object}\u0000${String(row.id)}`);
    const field = fields?.find((f) => row.values?.[f] === PENDING_STATUS);
    if (field !== undefined) refused.push({ object: row.object, id: String(row.id), field });
  }
  return refused;
}

/**
 * Fill the engine's restore-judge slot. Bound beside the record-delete cancel
 * hook, whose cancels it judges: a composition that cancels nothing on delete
 * refuses nothing on restore.
 */
export function bindRestoreJudge(engine: RestoreJudgeEngine): void {
  const judge = (rows: ReadonlyArray<RestoreJudgeRow>, deletedAt: string | undefined) => approvalCancelledRows(engine, rows, deletedAt);
  Object.defineProperty(engine, APPROVAL_CANCELLED_RESTORE_JUDGE_SLOT, {
    value: judge, configurable: true, enumerable: false, writable: true,
  });
}

/** Clear the engine's restore-judge slot, beside unbinding the delete-cancel hook. */
export function unbindRestoreJudge(engine: object | undefined | null): void {
  if (!engine || typeof engine !== 'object') return;
  if (Object.prototype.hasOwnProperty.call(engine, APPROVAL_CANCELLED_RESTORE_JUDGE_SLOT)) {
    delete (engine as Record<symbol, unknown>)[APPROVAL_CANCELLED_RESTORE_JUDGE_SLOT];
  }
}
