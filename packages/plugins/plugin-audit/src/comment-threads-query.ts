// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import {
  ANONYMOUS_DENY_CODE,
  ANONYMOUS_DENY_MESSAGE,
  ANONYMOUS_DENY_STATUS,
  evaluateAuthGate,
  isApiKeyLifecycleRefusalError,
  isAuthzStoreUnavailableError,
  isUninterpretableTemporalComparand,
  objectNotFoundError,
  shouldDenyAnonymous,
  type OwnRowDeleteRoutesDeps,
} from '@objectstack/core';
import type { PlanReadScopeOptions, ReadScopeComparand } from '@objectstack/objectql';
import {
  COMMENT_THREADS_DEFAULT_LIMIT,
  COMMENT_THREADS_MAX_REPLIERS,
  CommentThreadsQueryRequestSchema,
  zodIssuesToFields,
  type CommentThread,
  type CommentThreadReplier,
  type CommentThreadsQueryRequestParsed,
  type CommentThreadsQueryResponse,
  type ErrorCode,
} from '@objectstack/spec/api';
import type { IHttpRequest, IHttpResponse, IHttpServer } from '@objectstack/spec/contracts';
import {
  VALID_AST_OPERATORS,
  apiExposureDenialReason,
  classifyFilterToken,
  isFilterAST,
  parseFilterAST,
  resolveDisplayField,
  resolveRecordDisplayName,
} from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { resolveThrownHttpError, sendError, sendOk, sendServerFault } from '@objectstack/types';

import { COMMENT_PARTICIPANTS_COLUMN, COMMENT_THREAD_ROOT_COLUMN } from './comment-participants.js';
import { COMMENT_RESOLVED_FIELD, isReplyRow } from './comment-resolution.js';

/**
 * The comment threads read, `POST /api/v1/comments/threads/query`: the
 * top-level comments on the records a list filter selects, as the caller —
 * the read a list page's comment panel asks (the request and answer contract
 * is `CommentThreadsQueryRequestSchema` / `CommentThreadsQueryResponseSchema`
 * in `@objectstack/spec/api`, whose header states what a client may rely on).
 *
 * ## Every step as the caller
 *
 * Nothing here reads as the system. Each read below is an ordinary
 * caller-context read, so every gate a list read meets is met here too:
 *
 *  1. **The caller**, resolved by the platform's one composition, as the
 *     other comment doors resolve it. Anonymous: `UNAUTHENTICATED` / `401`;
 *     a held sign-in: `403` with the authentication policy's own code.
 *  2. **The request**: no query parameter, and a body the strict schema
 *     takes; anything else is `VALIDATION_ERROR` / `400`, answered before the
 *     engine is asked anything. The `cursor` must be one this read issued
 *     (its creation time an instant the `datetime` rule reads), else
 *     `VALIDATION_ERROR` / `400`. The filter must be one the list read's own
 *     lowering takes: a filter object, or a filter array `isFilterAST` takes
 *     and `parseFilterAST` lowers to a condition (`[]` and `null` are no
 *     filter). Anything else is the lowering's `INVALID_FILTER` / `400`, the
 *     answer `GET /data/{object}` gives the same value: a filter that lowered
 *     to nothing would answer every record the caller reads.
 *  3. **The object**: registered (else `OBJECT_NOT_FOUND` / `404`), served by
 *     the data door for a record read (`apiExposureDenialReason(enable,
 *     'get')`, the decision the comment read gate reads too — else the data
 *     door's own `OBJECT_API_DISABLED` / `404` or
 *     `OBJECT_API_METHOD_NOT_ALLOWED` / `405`), not `sys_comment`, and with
 *     comments on (`enable.feeds` not `false`, else `FEEDS_DISABLED` / `403`,
 *     the code the comment write gate answers).
 *  4. **The records**: the engine plans the caller's read of the object with
 *     the filter (`ObjectQL#planReadScope`) and hands back the `$in`
 *     comparand that scopes `sys_comment.record_id` to it — one nested
 *     subquery where the planned read is provably the id read, else the ids
 *     the caller reads under the engine's cap, refused past it. That read's
 *     own refusals are the answer: `PERMISSION_DENIED` for a caller with no
 *     read on the object or a filter naming a field the caller cannot read,
 *     `INVALID_FILTER` on a driver that cannot run the subquery.
 *  5. **The threads**: ONE `find` on `sys_comment` — the object, the scope,
 *     top-level only, unresolved unless asked, "involving me"
 *     (`participants` contains the caller) when asked, after the cursor —
 *     newest first, one row past the page to learn whether another page
 *     follows; and, when one does, one bounded read of the millisecond the
 *     page ends in (see "The keyset" below). The comment read gate ANDs its
 *     own condition in, as on `GET /data/sys_comment`.
 *  6. **The page's extras**: ONE grouped read of the replies to the page's
 *     threads, by their stored thread root and author (a count and the newest
 *     creation time per pair), and one read of the newest reply of each
 *     candidate replier, from which each thread's reply count at any depth
 *     and its latest distinct repliers are taken; the replies on the page's
 *     records that carry no stored root yet, placed by following `parent_id`
 *     (see "Replies not stamped yet" below); and the page's records' display
 *     names, one read of the object for their ids. However many replies a
 *     page's threads hold, a page on a backfilled table costs the same
 *     statements.
 *
 * ## The planned scope is planned per request, never kept
 *
 * The comparand step 4 returns carries the read scope of the context it was
 * planned under. So it is planned inside the request that places it and
 * placed under the same context, and nothing here caches it: a second
 * caller's request plans its own. A test pins two users through one door.
 *
 * ## Threads, replies, and the record page's rule
 *
 * A thread is a top-level comment and every reply under it: a reply is placed
 * in a thread by following `parent_id` up to its top-level comment within the
 * record's discussion, at most 16 hops (so a reply up to 15 levels below it
 * is in the thread, and one 16 or more levels deep is in none), the rule a thread's participants are kept by
 * (`comment-participants.ts`) and the one the console groups a record's
 * comments by. The platform stores that answer on each reply as
 * `thread_root_id` (the top-level comment's id, or the reply's own id when it
 * is in no thread), and step 6 groups by it. A reply whose chain leaves the
 * record's discussion counts in no thread.
 *
 * ## Replies not stamped yet
 *
 * A reply written before `thread_root_id` existed carries `null` there until
 * `os migrate comment-participants --apply` stamps it, or until the next write
 * to its record's discussion reconciles it. Its thread's count must not drop
 * meanwhile, so step 6 reads the replies on the page's records that carry no
 * root (keyset-paged by `id`; on a backfilled table, one read that answers
 * nothing) and places each by following `parent_id`, reading the missing
 * ancestors a level at a time (at most 16 levels), as the caller. That is the
 * old walk, kept for those rows only.
 *
 * ## The keyset
 *
 * Threads are paged newest first by the millisecond they were created in,
 * then by `id`. A creation time is read back at milliseconds on every dialect
 * (the read door folds PostgreSQL's microsecond `timestamptz` to the canonical
 * millisecond text), while PostgreSQL compares the stored microseconds. So the
 * cursor names a millisecond `c` and an id, and the next page is the threads
 * created before `c`, or in `c` (from `c` to just before `c` plus 1 ms) with a
 * smaller id: the comparison truncates on both sides. A page whose last
 * millisecond may hold more threads than the page shows ends with the threads
 * of that millisecond read again ordered by `id`, so the page and the cursor
 * agree on which of them were answered, at any precision the column keeps.
 *
 * ## Where it is served
 *
 * On a self-hosted kernel, from the kernel's `http.server`
 * ({@link registerCommentThreadsQueryRoute}). A kernel with no `http.server`
 * (a hosted tenant kernel) reaches it, as it reaches the other comment doors,
 * through the runtime dispatcher's `/comments` domain, which forwards the
 * request unread to the `comments` service. That service's member
 * (`comment-doors-member.ts`) runs the mount's own registration, and
 * `registerCommentDoorsRoutes` (`comment-routes.ts`) calls this one, so this
 * handler answers on both shapes. On the hosted shape the dispatcher's two preamble gates run first:
 * a signed-in caller who is not a member of the request's environment is
 * refused `403 PROJECT_MEMBERSHIP_REQUIRED` there, and a held sign-in is
 * refused by the dispatcher's gate before step 1 runs.
 */

/** The read's route. */
export const COMMENT_THREADS_QUERY_ROUTE = '/api/v1/comments/threads/query';

/** The object the threads live on. */
const COMMENT_OBJECT = 'sys_comment';

/** How many `parent_id` hops a reply is followed to its thread's top-level comment — the participants rule's bound. */
const THREAD_ROOT_MAX_HOPS = 16;

/** Unstamped reply rows read per page in step 6; more are read in further pages. */
const UNSTAMPED_PAGE_SIZE = 1_000;

/** The reply columns step 6 reads: the author it shows, the time it orders by, and the pointers it places a reply with. */
const REPLY_FIELDS = ['id', 'parent_id', 'thread_id', COMMENT_THREAD_ROOT_COLUMN, 'author_id', 'author_name', 'author_avatar_url', 'created_at'];

/** The columns of an ancestor the unstamped walk reads. */
const ANCESTOR_FIELDS = ['id', 'parent_id', 'thread_id'];

/** Newest first, `id` breaking ties: the order the threads are paged in. */
const NEWEST_FIRST = [
  { field: 'created_at', order: 'desc' as const },
  { field: 'id', order: 'desc' as const },
];

type Row = Record<string, unknown>;

/** The slice of the data engine the read uses — `ObjectQL`'s own members. */
export interface CommentThreadsEngine {
  find(object: string, query: Record<string, unknown>): Promise<unknown>;
  aggregate(object: string, query: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
  planReadScope(object: string, target: string, options?: PlanReadScopeOptions): Promise<ReadScopeComparand>;
  /** The registered object definition, or `undefined` for a name the registry does not hold. */
  getSchema(object: string): unknown;
}

/** What the read is composed over — every service read when a request arrives. */
export interface CommentThreadsQueryDeps {
  /** The data engine; `undefined` when none is registered. */
  getEngine(): CommentThreadsEngine | undefined;
  /** Resolve the caller of a request; `undefined` names nobody. */
  resolveCaller: OwnRowDeleteRoutesDeps['resolveCaller'];
}

/** Mount the read on `http`. Nothing on `deps` is called until a request arrives. */
export function registerCommentThreadsQueryRoute(http: IHttpServer, deps: CommentThreadsQueryDeps): void {
  http.post(COMMENT_THREADS_QUERY_ROUTE, (req, res) => handleCommentThreadsQuery(req, res, deps));
}

/** A refusal this module throws: the ADR-0112 envelope's `code` and `status`. */
function refusal(code: ErrorCode, status: number, message: string, extra: Record<string, unknown> = {}): Error {
  const err = new Error(message) as Error & Record<string, unknown>;
  err.code = code;
  err.status = status;
  Object.assign(err, extra);
  return err;
}

const idOf = (value: unknown): string | null =>
  (typeof value === 'string' || typeof value === 'number') && String(value) !== '' ? String(value) : null;

function asRows(result: unknown): Row[] {
  if (Array.isArray(result)) return result as Row[];
  if (result && typeof result === 'object' && Array.isArray((result as { records?: unknown }).records)) {
    return (result as { records: Row[] }).records;
  }
  return [];
}

/**
 * A stored instant as epoch milliseconds (the millisecond it falls in), or
 * `null` for a value that is not one: a `Date`, epoch milliseconds, or text
 * the SQL drivers write (`T` or a space between day and time, a zone as `Z`,
 * `+HH`, `+HHMM` or `+HH:MM`, any fraction).
 */
export function instantMs(value: unknown): number | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value === 'number') return Number.isFinite(value) ? Math.floor(value) : null;
  if (typeof value !== 'string' || value === '') return null;
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(value.trim());
  if (!m) return null;
  const fraction = (m[3] ?? '').slice(0, 3).padEnd(3, '0');
  let zone = m[4] ?? 'Z';
  if (zone !== 'Z') zone = zone.length === 3 ? `${zone}:00` : zone.includes(':') ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const time = m[2].length === 5 ? `${m[2]}:00` : m[2];
  const ms = Date.parse(`${m[1]}T${time}.${fraction}${zone}`);
  return Number.isNaN(ms) ? null : ms;
}

const isoOf = (ms: number): string => new Date(ms).toISOString();

/** The keyset position a cursor carries: the millisecond the last thread was created in (canonical text), and its id. */
interface CursorPosition {
  createdAt: string;
  id: string;
}

/**
 * The keyset condition "after `position`" (see "The keyset"): created before
 * its millisecond, or in it with a smaller id. Both sides compare at the
 * millisecond whatever precision the column keeps.
 */
function afterPosition(position: CursorPosition): Row {
  const start = instantMs(position.createdAt) as number;
  return {
    $or: [
      { created_at: { $lt: isoOf(start) } },
      { $and: [{ created_at: { $gte: isoOf(start) } }, { created_at: { $lt: isoOf(start + 1) } }, { id: { $lt: position.id } }] },
    ],
  };
}

/** Encode a position as an opaque, URL-safe cursor. */
export function encodeThreadsCursor(position: CursorPosition): string {
  const text = encodeURIComponent(JSON.stringify([position.createdAt, position.id]));
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * The spelling of a stored instant a cursor may carry: a calendar day, a time
 * of day and an optional zone, as `toISOString` and the SQL drivers write it.
 * A filter placeholder (`{30_days_ago}`) or blank text is not one.
 */
const CURSOR_INSTANT_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/;

/** Decode a cursor this read issued; `null` for anything else. */
export function decodeThreadsCursor(cursor: string): CursorPosition | null {
  if (!/^[A-Za-z0-9_-]+$/.test(cursor)) return null;
  try {
    const padded = cursor.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (cursor.length % 4)) % 4);
    const parsed: unknown = JSON.parse(decodeURIComponent(atob(padded)));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [createdAt, id] = parsed;
    if (typeof createdAt !== 'string' || typeof id !== 'string') return null;
    // Only what the encoder writes: a stored instant's text and a stored id.
    // Anything else was never issued here, and is refused now rather than by
    // the engine (its temporal door, its filter-token resolver) about a
    // condition the client never wrote.
    if (!CURSOR_INSTANT_RE.test(createdAt) || isUninterpretableTemporalComparand('datetime', createdAt)) return null;
    const at = instantMs(createdAt);
    if (at === null) return null;
    if (id === '' || id.trim() !== id || classifyFilterToken(id) !== null) return null;
    // Normalised to the millisecond it names, the keyset's unit.
    return { createdAt: isoOf(at), id };
  } catch {
    return null;
  }
}

/** The refusal of a filter the list read cannot lower: `INVALID_FILTER` / `400`. */
function filterRefusal(object: string, filter: unknown, why: string): Error {
  return refusal(
    'INVALID_FILTER',
    400,
    `The filter is not one the list read of '${object}' takes: ${JSON.stringify(filter)} ${why}. ` +
      'A filter is a filter object, or a filter array: a comparison [field, operator, value], a logical node ' +
      '["and"|"or", ...conditions], or a list of comparisons. Infix joins ([condA, "or", condB]) are not one of ' +
      `the shapes; write the prefix form ["or", condA, condB]. Recognised operators: ${[...VALID_AST_OPERATORS].sort().join(', ')}.`,
  );
}

/**
 * Step 2's filter: the condition the caller's read of `object` is planned
 * with, or `undefined` for no filter (absent, `null` or `[]`). A value the
 * list read cannot lower is refused, never dropped: a dropped filter would
 * answer the threads on every record the caller reads.
 */
export function lowerThreadsFilter(filter: unknown, object: string): Record<string, unknown> | undefined {
  if (filter === undefined || filter === null) return undefined;
  if (Array.isArray(filter)) {
    if (filter.length === 0) return undefined;
    if (!isFilterAST(filter)) throw filterRefusal(object, filter, 'is not a filter array');
  } else if (typeof filter !== 'object') {
    throw filterRefusal(object, filter, 'is neither a filter object nor a filter array');
  }
  let lowered: Record<string, unknown> | undefined;
  try {
    lowered = parseFilterAST(filter, `threads of '${object}'`) as Record<string, unknown> | undefined;
  } catch (err) {
    const thrown = resolveThrownHttpError(err, 400);
    throw refusal(
      thrown.status < 500 ? (thrown.code as ErrorCode) : 'INVALID_FILTER',
      thrown.status < 500 ? thrown.status : 400,
      `The filter is not one the list read of '${object}' takes: ${thrown.message}`,
    );
  }
  if (lowered === undefined) throw filterRefusal(object, filter, 'lowers to no condition');
  return lowered;
}

/** The object definition fields this read reads. */
interface ObjectDef {
  enable?: Record<string, unknown> | null;
  [k: string]: unknown;
}

/**
 * Steps 3 to 6: the page of threads `request` names, read as `context`.
 * Throws the envelope of every refusal (`code` and `status`); `context`
 * must name a user. The request is the schema's parsed body.
 */
export async function queryCommentThreads(
  engine: CommentThreadsEngine,
  request: CommentThreadsQueryRequestParsed,
  context: ExecutionContext,
): Promise<CommentThreadsQueryResponse> {
  const callerId = context.userId;
  if (!callerId) throw new Error('queryCommentThreads: the caller context names no user');
  const object = request.object;

  // Step 2's remainder: the cursor and the filter, judged before any read.
  let position: CursorPosition | null = null;
  if (request.cursor !== undefined) {
    position = decodeThreadsCursor(request.cursor);
    if (!position) {
      throw refusal(
        'VALIDATION_ERROR',
        400,
        'The cursor is not one this read issued. Send the nextCursor of the previous page exactly as it was answered, ' +
          'or no cursor for the first page.',
        { details: { fields: [{ field: 'cursor', code: 'invalid_cursor', message: 'Not a cursor this read issued.' }] } },
      );
    }
  }
  const where = lowerThreadsFilter(request.filter, object);

  // Step 3: the object.
  if (object === COMMENT_OBJECT) {
    throw refusal(
      'VALIDATION_ERROR',
      400,
      `Name the object whose records the list shows; '${COMMENT_OBJECT}' holds the comments themselves, not records they are on.`,
      { details: { fields: [{ field: 'object', code: 'invalid_object', message: `'${COMMENT_OBJECT}' is not a parent object.` }] } },
    );
  }
  const def = engine.getSchema(object) as ObjectDef | undefined | null;
  if (!def) throw objectNotFoundError(object);
  const exposure = apiExposureDenialReason(def.enable as never, 'get');
  if (exposure === 'api-disabled') {
    throw refusal('OBJECT_API_DISABLED', 404, `Object '${object}' is not exposed via the API`, { object });
  }
  if (exposure === 'method-not-allowed') {
    throw refusal('OBJECT_API_METHOD_NOT_ALLOWED', 405, `API operation 'get' is not allowed on object '${object}'`, { object });
  }
  if (def.enable?.feeds === false) {
    throw refusal('FEEDS_DISABLED', 403, `Comments are disabled for object '${object}' (enable.feeds: false)`, { object });
  }

  // Step 4: the caller's read of the object, planned for THIS request.
  const scope = await engine.planReadScope(COMMENT_OBJECT, object, {
    ...(where !== undefined ? { where: where as PlanReadScopeOptions['where'] } : {}),
    context,
  });

  // Step 5: one read of the page's threads.
  const limit = request.limit ?? COMMENT_THREADS_DEFAULT_LIMIT;
  const threadWhere: Row = {
    object_name: object,
    record_id: { $in: scope },
    parent_id: { $null: true },
    ...(request.showResolved === true ? {} : { [COMMENT_RESOLVED_FIELD]: { $ne: true } }),
    ...(request.onlyMine === true ? { [COMMENT_PARTICIPANTS_COLUMN]: { $contains: callerId } } : {}),
    ...(position ? afterPosition(position) : {}),
  };
  const { page, nextCursor } = await readThreadsPage(engine, threadWhere, limit, context);
  if (page.length === 0) return { threads: [], nextCursor };

  // Step 6: the replies and the record names, for this page only.
  const recordIds = [...new Set(page.map((row) => idOf(row.record_id)).filter((id): id is string => id !== null))];
  const threadIds = page.map((row) => idOf(row.id)).filter((id): id is string => id !== null);
  const [extras, names] = await Promise.all([
    readThreadExtras(engine, object, recordIds, threadIds, context),
    readRecordNames(engine, object, def, recordIds, context),
  ]);

  const threads: CommentThread[] = page.map((row) => {
    const id = String(row.id);
    const recordId = idOf(row.record_id) ?? '';
    const extra = extras.get(id);
    return {
      comment: row,
      record: { id: recordId, name: names.get(recordId) ?? resolveRecordDisplayName(def as never, { id: recordId }) },
      replyCount: extra?.count ?? 0,
      repliers: extra?.repliers ?? [],
    };
  });
  return { threads, nextCursor };
}

/**
 * Step 5's page: the threads `threadWhere` selects, newest first, at most
 * `limit`, and the cursor after the last one (`null` on the last page). One
 * read of `limit + 1` rows; when another page follows, one more read of the
 * millisecond the page ends in, ordered by `id` and bounded to the rows the
 * page still has room for plus one, so the page's last millisecond holds
 * exactly the rows of it with the largest ids and the cursor resumes after
 * them (see "The keyset").
 */
async function readThreadsPage(
  engine: CommentThreadsEngine,
  threadWhere: Row,
  limit: number,
  context: ExecutionContext,
): Promise<{ page: Row[]; nextCursor: string | null }> {
  const found = asRows(await engine.find(COMMENT_OBJECT, { where: threadWhere, orderBy: NEWEST_FIRST, limit: limit + 1, context }));
  if (found.length <= limit) return { page: found, nextCursor: null };
  const edge = instantMs(found[limit - 1]?.created_at);
  if (edge === null) return { page: found.slice(0, limit), nextCursor: null };
  // Every millisecond above the edge is whole in `found` (the rows come newest
  // first, so a millisecond's rows are contiguous); the edge's own may not be.
  const above = found.slice(0, limit).filter((row) => {
    const at = instantMs(row.created_at);
    return at !== null && at > edge;
  });
  const room = limit - above.length;
  const inEdge = asRows(
    await engine.find(COMMENT_OBJECT, {
      where: { $and: [threadWhere, { created_at: { $gte: isoOf(edge) } }, { created_at: { $lt: isoOf(edge + 1) } }] },
      orderBy: [{ field: 'id', order: 'desc' as const }],
      limit: room + 1,
      context,
    }),
  );
  const page = [...above, ...inEdge.slice(0, room)];
  const last = page[page.length - 1];
  const id = last ? idOf(last.id) : null;
  // `found` held a row past the page, so another page follows.
  return { page, nextCursor: id ? encodeThreadsCursor({ createdAt: isoOf(edge), id }) : null };
}

/** The display name of each of `recordIds` the caller reads, by the object's title field (ADR-0079). */
async function readRecordNames(
  engine: CommentThreadsEngine,
  object: string,
  def: ObjectDef,
  recordIds: readonly string[],
  context: ExecutionContext,
): Promise<Map<string, string>> {
  const titleField = resolveDisplayField(def as never);
  const rows = asRows(
    await engine.find(object, {
      where: { id: { $in: [...recordIds] } },
      fields: titleField && titleField !== 'id' ? ['id', titleField] : ['id'],
      limit: recordIds.length,
      context,
    }),
  );
  const names = new Map<string, string>();
  for (const row of rows) {
    const id = idOf(row.id);
    if (id) names.set(id, resolveRecordDisplayName(def as never, row));
  }
  return names;
}

/** One thread's reply count and latest distinct repliers. */
interface ThreadExtra {
  count: number;
  repliers: CommentThreadReplier[];
}

/** One group of step 6's grouped read: the replies one author wrote in one thread, how many, and the newest's time. */
export interface StampedReplyGroup {
  rootId: string;
  authorId: string;
  count: number;
  latestMs: number;
}

/**
 * Step 6: each page thread's reply count and latest distinct repliers, as the
 * caller. One grouped read of the stamped replies to `threadIds` by root and
 * author; one read of the newest reply of each author who can be among a
 * thread's latest repliers; and the unstamped replies on `recordIds`, placed by
 * following `parent_id` ({@link readUnstampedPlaced}).
 */
async function readThreadExtras(
  engine: CommentThreadsEngine,
  object: string,
  recordIds: readonly string[],
  threadIds: readonly string[],
  context: ExecutionContext,
): Promise<Map<string, ThreadExtra>> {
  const onPage: Row = { object_name: object, record_id: { $in: [...recordIds] } };
  const [groups, unstamped] = await Promise.all([
    (async () =>
      asRows(
        await engine.aggregate(
          COMMENT_OBJECT,
          {
            where: { ...onPage, [COMMENT_THREAD_ROOT_COLUMN]: { $in: [...threadIds] } },
            groupBy: [COMMENT_THREAD_ROOT_COLUMN, 'author_id'],
            aggregations: [
              { function: 'count', field: 'id', alias: 'replies' },
              { function: 'max', field: 'created_at', alias: 'latest' },
            ],
          },
          { context },
        ),
      ).flatMap((row): StampedReplyGroup[] => {
        const rootId = idOf(row[COMMENT_THREAD_ROOT_COLUMN]);
        const authorId = idOf(row.author_id);
        const count = Number(row.replies);
        const latestMs = instantMs(row.latest);
        if (rootId === null || authorId === null || !Number.isFinite(count) || latestMs === null) return [];
        return [{ rootId, authorId, count, latestMs }];
      }))(),
    readUnstampedPlaced(engine, onPage, new Set(threadIds), context),
  ]);

  // The newest reply of each author who can still be among a thread's latest
  // repliers: per thread, the authors whose newest reply is at or after the
  // third-newest author's millisecond. An author below that is pushed further
  // down by anything the unstamped rows add, never up.
  const candidates: StampedReplyGroup[] = [];
  const byRoot = new Map<string, StampedReplyGroup[]>();
  for (const g of groups) byRoot.set(g.rootId, [...(byRoot.get(g.rootId) ?? []), g]);
  for (const list of byRoot.values()) {
    list.sort((a, b) => b.latestMs - a.latestMs);
    const floor = list[Math.min(list.length, COMMENT_THREADS_MAX_REPLIERS) - 1]?.latestMs ?? Infinity;
    candidates.push(...list.filter((g) => g.latestMs >= floor));
  }
  const newest =
    candidates.length === 0
      ? []
      : asRows(
          await engine.find(COMMENT_OBJECT, {
            where: {
              ...onPage,
              $or: candidates.map((g) => ({
                $and: [
                  { [COMMENT_THREAD_ROOT_COLUMN]: g.rootId },
                  { author_id: g.authorId },
                  { created_at: { $gte: isoOf(g.latestMs) } },
                  { created_at: { $lt: isoOf(g.latestMs + 1) } },
                ],
              })),
            },
            fields: REPLY_FIELDS,
            orderBy: NEWEST_FIRST,
            // One row per candidate in practice (an author's newest reply in a
            // thread); the bound only keeps a degenerate millisecond finite.
            limit: candidates.length * 10,
            context,
          }),
        );
  const newestPlaced = newest.flatMap((row) => {
    const rootId = idOf(row[COMMENT_THREAD_ROOT_COLUMN]);
    return rootId === null ? [] : [{ rootId, row }];
  });
  return assembleThreadExtras(threadIds, groups, newestPlaced, unstamped);
}

/** A reply row and the page thread it is placed in. */
export interface PlacedReply {
  rootId: string;
  row: Row;
}

/**
 * Each thread's reply count and latest distinct repliers, from the grouped
 * read's `groups` (the stamped replies, counted), `newest` (the newest reply
 * of each candidate author, which name repliers and count nothing) and
 * `unstamped` (each unstamped reply placed in a page thread: counted, and a
 * replier candidate). Repliers are newest first by the millisecond of their
 * newest reply, `id` breaking a tie, distinct by author, at most
 * {@link COMMENT_THREADS_MAX_REPLIERS}.
 */
export function assembleThreadExtras(
  threadIds: readonly string[],
  groups: readonly StampedReplyGroup[],
  newest: readonly PlacedReply[],
  unstamped: readonly PlacedReply[],
): Map<string, ThreadExtra> {
  const out = new Map<string, ThreadExtra>();
  for (const id of threadIds) out.set(id, { count: 0, repliers: [] });
  for (const g of groups) {
    const entry = out.get(g.rootId);
    if (entry) entry.count += g.count;
  }
  for (const { rootId } of unstamped) {
    const entry = out.get(rootId);
    if (entry) entry.count += 1;
  }
  const rows = [...newest, ...unstamped].filter(({ rootId, row }) => out.has(rootId) && idOf(row.author_id) !== null);
  const at = (row: Row) => instantMs(row.created_at) ?? -Infinity;
  rows.sort((a, b) => at(b.row) - at(a.row) || (String(a.row.id) < String(b.row.id) ? 1 : String(a.row.id) > String(b.row.id) ? -1 : 0));
  for (const { rootId, row } of rows) {
    const entry = out.get(rootId) as ThreadExtra;
    const author = idOf(row.author_id) as string;
    if (entry.repliers.length >= COMMENT_THREADS_MAX_REPLIERS || entry.repliers.some((r) => r.id === author)) continue;
    entry.repliers.push({
      id: author,
      name: typeof row.author_name === 'string' && row.author_name !== '' ? row.author_name : null,
      avatarUrl: typeof row.author_avatar_url === 'string' && row.author_avatar_url !== '' ? row.author_avatar_url : null,
    });
  }
  return out;
}

/**
 * The replies on the page's records that carry no stored thread root, each
 * with the page thread it belongs to (see "Replies not stamped yet"): read
 * keyset-paged by `id`, then placed by following `parent_id` within the
 * reply's discussion, the ancestors not yet read fetched a level at a time,
 * at most {@link THREAD_ROOT_MAX_HOPS} levels, all as the caller. A reply the
 * rule places in no thread, or in a thread not on the page, is left out. On a
 * backfilled table this is one read that answers nothing.
 */
async function readUnstampedPlaced(
  engine: CommentThreadsEngine,
  onPage: Row,
  pageThreads: ReadonlySet<string>,
  context: ExecutionContext,
): Promise<PlacedReply[]> {
  const unstamped: Row[] = [];
  let after: string | null = null;
  for (;;) {
    const where: Row = {
      ...onPage,
      parent_id: { $null: false },
      [COMMENT_THREAD_ROOT_COLUMN]: { $null: true },
      ...(after !== null ? { id: { $gt: after } } : {}),
    };
    const batch = asRows(
      await engine.find(COMMENT_OBJECT, {
        where,
        fields: REPLY_FIELDS,
        orderBy: [{ field: 'id', order: 'asc' as const }],
        limit: UNSTAMPED_PAGE_SIZE,
        context,
      }),
    );
    unstamped.push(...batch);
    const tail = idOf(batch[batch.length - 1]?.id);
    if (batch.length < UNSTAMPED_PAGE_SIZE || tail === null) break;
    after = tail;
  }
  if (unstamped.length === 0) return [];

  const byId = new Map<string, Row>();
  for (const row of unstamped) {
    const id = idOf(row.id);
    if (id) byId.set(id, row);
  }
  // Read the ancestors a level at a time: each round fetches the parents no
  // row read so far names, until none is missing or the hop bound is spent.
  for (let level = 0; level < THREAD_ROOT_MAX_HOPS; level++) {
    const missing = new Set<string>();
    for (const row of byId.values()) {
      if (!isReplyRow(row)) continue;
      const parentId = idOf(row.parent_id);
      if (parentId !== null && !byId.has(parentId)) missing.add(parentId);
    }
    if (missing.size === 0) break;
    const ids = [...missing];
    const parents = asRows(
      await engine.find(COMMENT_OBJECT, { where: { id: { $in: ids } }, fields: ANCESTOR_FIELDS, limit: ids.length, context }),
    );
    for (const parent of parents) {
      const id = idOf(parent.id);
      if (id) byId.set(id, parent);
    }
    // An id asked for and not answered is gone (or not the caller's to read):
    // a chain through it is in no thread. Recorded so it is not asked again.
    for (const id of ids) if (!byId.has(id)) byId.set(id, { id, parent_id: null, thread_id: null, missing: true });
  }

  const placed: PlacedReply[] = [];
  for (const reply of unstamped) {
    const discussion = idOf(reply.thread_id);
    let current = reply;
    let rootId: string | null = null;
    for (let hop = 0; hop < THREAD_ROOT_MAX_HOPS; hop++) {
      if (current.missing === true || idOf(current.thread_id) !== discussion) break;
      if (!isReplyRow(current)) {
        rootId = idOf(current.id);
        break;
      }
      const parent = byId.get(String(current.parent_id));
      if (!parent) break;
      current = parent;
    }
    if (rootId !== null && pageThreads.has(rootId)) placed.push({ rootId, row: reply });
  }
  return placed;
}

async function handleCommentThreadsQuery(req: IHttpRequest, res: IHttpResponse, deps: CommentThreadsQueryDeps): Promise<void> {
  const at = { method: 'POST', path: COMMENT_THREADS_QUERY_ROUTE };

  // ① The caller.
  let context: ExecutionContext | undefined;
  try {
    context = await deps.resolveCaller(req);
  } catch (err) {
    if (isAuthzStoreUnavailableError(err) || isApiKeyLifecycleRefusalError(err)) {
      sendError(res, err.status, err.code, err.message);
      return;
    }
    sendServerFault(res, 500, 'INTERNAL_ERROR', 'The caller of this request could not be resolved.', err, at);
    return;
  }
  if (!context || shouldDenyAnonymous({ userId: context.userId, method: req.method })) {
    sendError(res, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE);
    return;
  }
  const authGate = evaluateAuthGate(context, '');
  if (authGate) {
    sendError(res, 403, authGate.code as ErrorCode, authGate.message);
    return;
  }

  // ② The request: the closed (empty) query-parameter set, then the strict body.
  const query = Object.keys(req.query ?? {});
  if (query.length > 0) {
    sendError(
      res,
      400,
      'VALIDATION_ERROR',
      `Reading comment threads takes no query parameter, and this request carries ${query.map((q) => `'${q}'`).join(', ')}. ` +
        'Send the object, the filter, the toggles, the limit and the cursor in the JSON body.',
      { details: { fields: query.map((q) => ({ field: q, code: 'unrecognized_key', message: `'${q}' is not a parameter of this read.` })) } },
    );
    return;
  }
  const raw: unknown = req.body ?? {};
  const parsed = CommentThreadsQueryRequestSchema.safeParse(raw);
  if (!parsed.success) {
    sendError(res, 400, 'VALIDATION_ERROR', 'The body is not a comment threads request: see the fields named in details.', {
      details: { fields: zodIssuesToFields(parsed.error.issues, raw) },
    });
    return;
  }

  const engine = deps.getEngine();
  if (!engine || typeof engine.planReadScope !== 'function' || typeof engine.getSchema !== 'function' || typeof engine.aggregate !== 'function') {
    sendError(
      res,
      503,
      'SERVICE_UNAVAILABLE',
      'Comment threads cannot be read right now: no data engine that plans a read scope and serves a grouped read is registered.',
    );
    return;
  }

  // ③ – ⑥
  let answer: CommentThreadsQueryResponse;
  try {
    answer = await queryCommentThreads(engine, parsed.data, context);
  } catch (err) {
    const thrown = resolveThrownHttpError(err, 500);
    if (thrown.status < 500) {
      const details = (err as { details?: unknown } | null)?.details;
      sendError(res, thrown.status, thrown.code, thrown.message, details ? { details: details as never } : undefined);
      return;
    }
    sendServerFault(res, thrown.status, thrown.code, 'The comment threads could not be read because of an error on the server.', err, at);
    return;
  }
  sendOk(res, answer);
}
