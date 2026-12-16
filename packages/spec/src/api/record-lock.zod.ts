// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { RECORD_LOCKS_MAX_RECORD_IDS } from './record-lock-limit';

/**
 * [ADR-0162 D9] The one lock read, owned by the data layer:
 * `GET /api/v1/data/{object}/{id}/lock` for one record and
 * `POST /api/v1/data/{object}/locks` for a page of records.
 *
 * It answers "is this record locked, and by which lock" for both producers the
 * record names: the engine's closed-state judgement (an object's
 * `closedStates`) and the approvals plugin's judgement of a pending request
 * under a node that locks, or of a passage of an approval on an object that
 * declares `closedStates`. It is there whether or not the approvals plugin is
 * installed; without it, only closed states lock.
 *
 * - **Who is answered.** Every caller who can read the record, whether or not
 *   it may write it, and whether or not field permissions let it read the
 *   state field. A record the caller cannot read answers as one that does not
 *   exist.
 * - **What it never carries.** Which field or value closed the record, a
 *   request id, or participants.
 * - **`locked` means locked for a caller.** A system context is bound by
 *   neither lock; the read does not describe it.
 *
 * The approvals-family read (`GET /api/v1/approvals/records/{object}/{id}/lock`,
 * `IApprovalService.getRecordLock`) is a different read and stays as
 * published: it answers for a pending request only.
 */

// [#40029] Declared in the zod-free `./record-lock-limit`, so a browser's first
// load reads it without this schema module; served from here as before.
export { RECORD_LOCKS_MAX_RECORD_IDS } from './record-lock-limit';

/**
 * Whose lock holds a locked record: `'record'`, its own state or its own
 * approval; `'master'`, the state or the approval of the record a
 * `master_detail` line belongs to.
 */
export const RecordLockSourceSchema = z.enum(['record', 'master']).describe(
  'Whose lock holds the record: `record` (its own state or its own approval) or `master` (the master of a '
  + 'master_detail line). Under `approval`, a record held on its own may still be deleted (the delete cancels the '
  + 'request) and a line of a held master may not. Under `closed_state`, a caller\'s delete is refused for either source.',
);
export type RecordLockSource = z.input<typeof RecordLockSourceSchema>;

/** Which producer holds a locked record. */
export const RecordLockReasonSchema = z.enum(['closed_state', 'approval']).describe(
  'Which lock holds the record: `closed_state` (a declared closed state, ADR-0162) or `approval` (a pending request '
  + 'under a node that locks, or a passage of an approval on an object that declares closedStates). When both '
  + 'hold, `closed_state` is answered.',
);
export type RecordLockReason = z.input<typeof RecordLockReasonSchema>;

/**
 * The answer for one readable record (ADR-0162 D9):
 * `{ locked, lockSource?, lockReason? }`. `lockSource` and `lockReason` are
 * present exactly when `locked` is `true`, on every answer, from either
 * producer: the producers' internal seam requires the source. Spelled as two
 * strict arms, so the published JSON Schema carries the rule too.
 *
 * One answer when several hold: the reason first, `closed_state` before
 * `approval`; within a reason, `master` before `record`.
 */
export const RecordLockSchema = lazySchema(() => z.union([
  z.object({
    locked: z.literal(true).describe('A caller\'s write of the record is refused by a lock.'),
    lockSource: RecordLockSourceSchema,
    lockReason: RecordLockReasonSchema,
  }).strict(),
  z.object({
    locked: z.literal(false).describe('No lock refuses a caller\'s write of the record.'),
  }).strict(),
]).describe('One record\'s lock, as `GET /api/v1/data/{object}/{id}/lock` answers it (ADR-0162 D9).'));
export type RecordLock = z.input<typeof RecordLockSchema>;

/** The body of `POST /api/v1/data/{object}/locks`. */
export const GetRecordLocksRequestSchema = lazySchema(() => z.object({
  recordIds: z.array(z.string().trim().min(1)).min(1).max(RECORD_LOCKS_MAX_RECORD_IDS).describe(
    `The records to answer, at least one and at most ${RECORD_LOCKS_MAX_RECORD_IDS}; a repeated id is answered at each of its positions.`,
  ),
}).strict().describe('The page lock read\'s body.'));
export type GetRecordLocksRequest = z.input<typeof GetRecordLocksRequestSchema>;

/**
 * One entry of the page read: the asked id, and that record's answer —
 * `locked: null` for a record the caller cannot read or that does not exist
 * (told apart by nothing). A row counts as readable only when the caller's read
 * hands back the row whose id IS the asked id.
 */
export const RecordLockEntrySchema = lazySchema(() => z.union([
  z.object({
    recordId: z.string().describe('The id as asked.'),
    locked: z.literal(true).describe('A caller\'s write of the record is refused by a lock.'),
    lockSource: RecordLockSourceSchema,
    lockReason: RecordLockReasonSchema,
  }).strict(),
  z.object({
    recordId: z.string().describe('The id as asked.'),
    locked: z.literal(false).nullable().describe('`false` when no lock holds the record; `null` when the caller cannot read it or it does not exist.'),
  }).strict(),
]).describe('One record of the page lock read.'));
export type RecordLockEntry = z.input<typeof RecordLockEntrySchema>;

/** The answer of `POST /api/v1/data/{object}/locks`: entry `i` answers `recordIds[i]`. */
export const GetRecordLocksResponseSchema = lazySchema(() => z.object({
  records: z.array(RecordLockEntrySchema).describe('One entry per asked id, in order.'),
}).strict().describe('The page lock read\'s answer (ADR-0162 D9).'));
export type GetRecordLocksResponse = z.input<typeof GetRecordLocksResponseSchema>;
