// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';

/**
 * The comment threads read — `POST /api/v1/comments/threads/query`.
 *
 * One request that answers the discussions on the records a list page shows:
 * the top-level comments (`sys_comment` rows with no `parent_id`) on the
 * records of one object that the list's own filter selects, newest first, one
 * page at a time, each with the record it is on (id and display name), how
 * many replies it has and the faces of its latest repliers.
 *
 * ## Which records
 *
 * The request names the object and carries the list's filter in the syntax
 * `GET /data/{object}` accepts (the saved view's filter AND the reader's
 * temporary filters; a search box is not a filter and is not sent). The
 * threads are the ones on the records that filter selects AND the caller may
 * read: the server plans the caller's own read of the object with that filter
 * and places it, as one subquery, in the comment read. No id list is read
 * first, so a view of any size is answered in full; where the engine cannot
 * prove the planned read (a parent narrowed after its driver call, another
 * datasource), it reads the ids as the caller and refuses past its cap rather
 * than answer part of the view. An object whose driver cannot run the subquery
 * (MongoDB, OData) is refused up front.
 *
 * ## As the caller, every step
 *
 * The object read is the caller's: its object grant, row scope and field
 * rules apply, so a filter naming a field the caller cannot read is a
 * `PERMISSION_DENIED`, never an empty answer, and a caller with no read on
 * the object gets that read's own refusal. The comment read is the caller's
 * too, so the comment read gate decides exactly as it does on
 * `GET /data/sys_comment`. The record names and the repliers are read as the
 * caller. The read answers nothing those two list reads do not already answer
 * the same caller.
 *
 * ## Paging
 *
 * `cursor` is the `nextCursor` of the previous page, opaque. It is a keyset
 * over the threads' creation time and id, so a comment posted while a reader
 * pages does not shift the pages after it: no thread is answered twice and
 * none is skipped.
 *
 * ## Refusals, before anything is read
 *
 * A body key this schema does not declare, any query parameter, a `limit`
 * out of range or a `cursor` the server did not issue is
 * `VALIDATION_ERROR` / 400; a `filter` the list read cannot lower is
 * `INVALID_FILTER` / 400, the answer `GET /data/{object}` gives the same
 * value, and `null` or `[]` is no filter. An unknown object is `OBJECT_NOT_FOUND` / 404,
 * an object the data door does not serve answers the data door's own refusal,
 * `sys_comment` itself is `VALIDATION_ERROR` / 400, and an object whose
 * comments are switched off (`enable.feeds: false`) is `FEEDS_DISABLED` / 403.
 */

/** The page size when the request names none. */
export const COMMENT_THREADS_DEFAULT_LIMIT = 25;

/** The largest page one request may ask for. */
export const COMMENT_THREADS_MAX_LIMIT = 50;

/** The most repliers one thread names: the latest distinct ones, newest first. */
export const COMMENT_THREADS_MAX_REPLIERS = 3;

/** The longest `cursor` the read accepts; the cursors it issues are far shorter. */
export const COMMENT_THREADS_MAX_CURSOR_LENGTH = 512;

/** The body of `POST /api/v1/comments/threads/query`. No key outside these is accepted. */
export const CommentThreadsQueryRequestSchema = lazySchema(() => z.object({
  object: z.string().min(1).describe(
    'The object whose records the list shows, by machine name. Its threads are the ones answered; it may not be '
    + '`sys_comment` itself.',
  ),
  filter: z.unknown().optional().describe(
    'The list\'s filter, in the filter syntax `GET /data/{object}` accepts: the saved view\'s filter AND the '
    + 'reader\'s temporary filters. It is run as the caller\'s read of the object, so it can only narrow the records '
    + 'the caller may read. Absent: every record of the object the caller may read.',
  ),
  showResolved: z.boolean().optional().describe(
    'Whether resolved threads are answered too. Absent or false: only threads that are not resolved.',
  ),
  onlyMine: z.boolean().optional().describe(
    'Only the threads the caller started, replied in or is mentioned in (the thread\'s stored participants). '
    + 'Absent or false: every thread.',
  ),
  limit: z.number().int().min(1).max(COMMENT_THREADS_MAX_LIMIT).optional().describe(
    `How many threads one page holds, from 1 to ${COMMENT_THREADS_MAX_LIMIT}. Absent: ${COMMENT_THREADS_DEFAULT_LIMIT}.`,
  ),
  cursor: z.string().min(1).max(COMMENT_THREADS_MAX_CURSOR_LENGTH).optional().describe(
    'The `nextCursor` of the previous page, as it was answered. Absent: the first page.',
  ),
}).strict());
export type CommentThreadsQueryRequest = z.input<typeof CommentThreadsQueryRequestSchema>;
export type CommentThreadsQueryRequestParsed = z.infer<typeof CommentThreadsQueryRequestSchema>;

/** The record a thread is on. */
export const CommentThreadRecordSchema = lazySchema(() => z.object({
  id: z.string().describe('The record id.'),
  name: z.string().describe(
    'The record\'s display name, read as the caller from the object\'s title field; `Record #` and the id when '
    + 'that field is empty or not served to the caller.',
  ),
}).strict());
export type CommentThreadRecord = z.input<typeof CommentThreadRecordSchema>;
export type CommentThreadRecordParsed = z.infer<typeof CommentThreadRecordSchema>;

/** One person who replied in a thread, as the reply stores its author. */
export const CommentThreadReplierSchema = lazySchema(() => z.object({
  id: z.string().describe('The replier\'s user id.'),
  name: z.string().nullable().describe('The replier\'s display name, as the reply stored it.'),
  avatarUrl: z.string().nullable().describe('The replier\'s avatar, as the reply stored it.'),
}).strict());
export type CommentThreadReplier = z.input<typeof CommentThreadReplierSchema>;
export type CommentThreadReplierParsed = z.infer<typeof CommentThreadReplierSchema>;

/** One thread: its top-level comment, the record it is on, its replies' count and latest repliers. */
export const CommentThreadSchema = lazySchema(() => z.object({
  comment: z.record(z.string(), z.unknown()).describe(
    'The thread\'s top-level `sys_comment` row, with the fields the comment read serves this caller.',
  ),
  record: CommentThreadRecordSchema.describe('The record the thread is on.'),
  replyCount: z.number().int().min(0).describe(
    'How many replies the thread has, at any depth, as the caller may read them.',
  ),
  repliers: z.array(CommentThreadReplierSchema).max(COMMENT_THREADS_MAX_REPLIERS).describe(
    `The latest distinct repliers, newest first, at most ${COMMENT_THREADS_MAX_REPLIERS}.`,
  ),
}).strict());
export type CommentThread = z.input<typeof CommentThreadSchema>;
export type CommentThreadParsed = z.infer<typeof CommentThreadSchema>;

/** The `data` of the answer to `POST /api/v1/comments/threads/query`. */
export const CommentThreadsQueryResponseSchema = lazySchema(() => z.object({
  threads: z.array(CommentThreadSchema).max(COMMENT_THREADS_MAX_LIMIT).describe(
    'One page of threads, newest first (by creation time, then id).',
  ),
  nextCursor: z.string().nullable().describe(
    'The cursor of the next page, or null when this page is the last.',
  ),
}).strict());
export type CommentThreadsQueryResponse = z.input<typeof CommentThreadsQueryResponseSchema>;
export type CommentThreadsQueryResponseParsed = z.infer<typeof CommentThreadsQueryResponseSchema>;
