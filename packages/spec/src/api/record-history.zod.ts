// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';

/**
 * [#48394] One record's changes, answered from the audit ledger to a caller who
 * may read that record: `GET /api/v1/data/{object}/{id}/history`, the `history`
 * operation an object derives from `get` and `enable.trackHistory: true`.
 *
 * The caller needs no right to `sys_audit_log` and gets none: the server reads
 * the ledger, for the one record the path names, and answers the shape below.
 *
 * - **Who is answered.** A caller who can read the record and may read the
 *   record activity stream (`sys_activity`). A record the caller cannot read
 *   answers the by-id read's own 404. An object without
 *   `enable.trackHistory: true`, and every object the platform itself ships,
 *   answers 405 `OBJECT_API_METHOD_NOT_ALLOWED`.
 * - **Which fields.** Those the caller is served unmasked today, on both sides
 *   of a change. A field whose values the object or the field turns off
 *   (`fieldHistory`), whose type is masked, or whose type has no one-line text,
 *   is named without values. An update with no field left is not an entry.
 * - **Where it starts.** At the record's own creation. A restored record is
 *   the same record.
 * - **What it never carries.** An IP address, a browser, a whole-record
 *   snapshot, or any row that is not a create, update, delete or restore of
 *   this record.
 */

/** The page size when the request names none. */
export const RECORD_HISTORY_DEFAULT_LIMIT = 50;

/** The largest page one request may ask for. */
export const RECORD_HISTORY_MAX_LIMIT = 200;

/** The longest `cursor` the read accepts; the cursors it issues are far shorter. */
export const RECORD_HISTORY_MAX_CURSOR_LENGTH = 512;

/** What happened to the record. */
export const RecordHistoryActionSchema = z.enum(['create', 'update', 'delete', 'restore']).describe(
  'What happened to the record. `delete` is answered only for a record that was restored afterwards.',
);
export type RecordHistoryAction = z.input<typeof RecordHistoryActionSchema>;

/** Who made a change, and on whose behalf. */
export const RecordHistoryActorSchema = lazySchema(() => z.object({
  id: z.string().nullable().describe(
    'The user the change was made as; `null` when no person made it (a flow, a scheduled job, a service).',
  ),
  name: z.string().optional().describe(
    'That user\'s name, read as the caller. Absent when the caller cannot read the user or the user is gone.',
  ),
  impersonatedBy: z.string().optional().describe(
    'The id of the administrator who made the change while signed in as that user.',
  ),
  performedBy: z.string().optional().describe(
    'The assistant or connected application that made the change for that user: an agent name or an OAuth client id.',
  ),
  performedByClientName: z.string().optional().describe(
    'The connected application\'s name, as it was when it made the change.',
  ),
  agentRunId: z.string().optional().describe('The agent run the change was made in.'),
}).strict());
export type RecordHistoryActor = z.input<typeof RecordHistoryActorSchema>;

/** One changed field. */
export const RecordHistoryChangeSchema = lazySchema(() => z.object({
  field: z.string().describe('The changed field, by machine name.'),
  from: z.unknown().optional().describe(
    'The stored value before the change, `null` when it was empty. A lookup holds the target\'s id. Absent, with `to`, '
    + 'when the field\'s values are not shown: `fieldHistory` is off for it, its type is masked, or its type has no '
    + 'one-line text.',
  ),
  to: z.unknown().optional().describe('The stored value after the change; see `from`.'),
}).strict());
export type RecordHistoryChange = z.input<typeof RecordHistoryChangeSchema>;

/** One entry of a record's history. */
export const RecordHistoryEntrySchema = lazySchema(() => z.object({
  id: z.string().describe('The entry\'s id.'),
  at: z.string().describe('When it happened, an ISO 8601 instant.'),
  action: RecordHistoryActionSchema,
  actor: RecordHistoryActorSchema,
  changes: z.array(RecordHistoryChangeSchema).describe(
    'The fields an update changed, as the caller may read them; empty for every other action.',
  ),
}).strict());
export type RecordHistoryEntry = z.input<typeof RecordHistoryEntrySchema>;

/** The `data` of the answer to `GET /api/v1/data/{object}/{id}/history`. */
export const RecordHistoryResponseSchema = lazySchema(() => z.object({
  entries: z.array(RecordHistoryEntrySchema).max(RECORD_HISTORY_MAX_LIMIT).describe(
    'One page, newest first: by time, then by entry id. A page may hold fewer entries than `limit`, even none, and '
    + 'still be followed by another: only `nextCursor` says whether one follows.',
  ),
  nextCursor: z.string().nullable().describe('The cursor of the next page, or `null` when this page is the last.'),
  complete: z.boolean().optional().describe(
    'On the last page only: whether the history reaches back to the record\'s creation. `false` when older changes '
    + 'are no longer kept online or were never recorded.',
  ),
}).strict().describe('One page of a record\'s history.'));
export type RecordHistoryResponse = z.input<typeof RecordHistoryResponseSchema>;
