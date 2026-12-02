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

import { COMMENT_PARTICIPANTS_COLUMN } from './comment-participants.js';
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
 *     newest first by `(created_at, id)`, one row past the page to learn
 *     whether another page follows. The comment read gate ANDs its own
 *     condition in, as on `GET /data/sys_comment`.
 *  6. **The page's extras**: the replies on the page's records (author
 *     columns and the parent pointer only), from which each thread's reply
 *     count at any depth and its latest distinct repliers are taken; and the
 *     page's records' display names, one read of the object for their ids.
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
 * A thread is a top-level comment and every reply under it at any depth: a
 * reply is placed in a thread by following `parent_id` up to its top-level
 * comment, at most 16 hops, the rule a thread's participants are kept by
 * (`comment-participants.ts`) and the one the console groups a record's
 * comments by. A reply whose chain leaves the record's discussion counts in
 * no thread.
 *
 * ## What is not served here
 *
 * A kernel with no `http.server` (a hosted tenant kernel) reaches the other
 * comment doors through the runtime dispatcher's `/comments` domain. That
 * domain does not claim this route, so this read is served by the
 * self-hosted mount only; `AuditPlugin` says so in its boot line on a kernel
 * with no HTTP server.
 */

/** The read's route. */
export const COMMENT_THREADS_QUERY_ROUTE = '/api/v1/comments/threads/query';

/** The object the threads live on. */
const COMMENT_OBJECT = 'sys_comment';

/** How many `parent_id` hops a reply is followed to its thread's top-level comment — the participants rule's bound. */
const THREAD_ROOT_MAX_HOPS = 16;

/** Reply rows read per page in step 6; a page of threads whose records hold more is read in further pages. */
const REPLY_PAGE_SIZE = 1_000;

/** The reply columns step 6 reads: the pointer it follows and the author it shows. */
const REPLY_FIELDS = ['id', 'parent_id', 'author_id', 'author_name', 'author_avatar_url', 'created_at'];

/** Newest first, `id` breaking ties: the order the threads are paged in. */
const NEWEST_FIRST = [
  { field: 'created_at', order: 'desc' as const },
  { field: 'id', order: 'desc' as const },
];

type Row = Record<string, unknown>;

/** The slice of the data engine the read uses — `ObjectQL`'s own members. */
export interface CommentThreadsEngine {
  find(object: string, query: Record<string, unknown>): Promise<unknown>;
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

/** A stored instant as the text the keyset compares: an ISO string for a `Date`, the stored text otherwise. */
function instantText(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value === 'string' && value !== '') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  return null;
}

/** The keyset position a cursor carries: the last thread's creation time and id. */
interface CursorPosition {
  createdAt: string;
  id: string;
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
    if (id === '' || id.trim() !== id || classifyFilterToken(id) !== null) return null;
    return { createdAt, id };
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
    ...(position
      ? {
          $or: [
            { created_at: { $lt: position.createdAt } },
            { $and: [{ created_at: position.createdAt }, { id: { $lt: position.id } }] },
          ],
        }
      : {}),
  };
  const found = asRows(
    await engine.find(COMMENT_OBJECT, { where: threadWhere, orderBy: NEWEST_FIRST, limit: limit + 1, context }),
  );
  const page = found.slice(0, limit);
  const last = page[page.length - 1];
  let nextCursor: string | null = null;
  if (found.length > limit && last) {
    const createdAt = instantText(last.created_at);
    const id = idOf(last.id);
    if (createdAt && id) nextCursor = encodeThreadsCursor({ createdAt, id });
  }
  if (page.length === 0) return { threads: [], nextCursor };

  // Step 6: the replies and the record names, for this page only.
  const recordIds = [...new Set(page.map((row) => idOf(row.record_id)).filter((id): id is string => id !== null))];
  const [replies, names] = await Promise.all([
    readReplies(engine, object, recordIds, context),
    readRecordNames(engine, object, def, recordIds, context),
  ]);
  const extras = threadExtras(page, replies);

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

/** Every reply on `recordIds` the caller may read, newest first, keyset-paged. */
async function readReplies(
  engine: CommentThreadsEngine,
  object: string,
  recordIds: readonly string[],
  context: ExecutionContext,
): Promise<Row[]> {
  const rows: Row[] = [];
  let after: CursorPosition | null = null;
  for (;;) {
    const where: Row = {
      object_name: object,
      record_id: { $in: [...recordIds] },
      parent_id: { $null: false },
      ...(after
        ? {
            $or: [
              { created_at: { $lt: after.createdAt } },
              { $and: [{ created_at: after.createdAt }, { id: { $lt: after.id } }] },
            ],
          }
        : {}),
    };
    const batch = asRows(
      await engine.find(COMMENT_OBJECT, { where, fields: REPLY_FIELDS, orderBy: NEWEST_FIRST, limit: REPLY_PAGE_SIZE, context }),
    );
    rows.push(...batch);
    const tail = batch[batch.length - 1];
    const createdAt = tail ? instantText(tail.created_at) : null;
    const id = tail ? idOf(tail.id) : null;
    if (batch.length < REPLY_PAGE_SIZE || !createdAt || !id) break;
    after = { createdAt, id };
  }
  return rows;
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

/**
 * Each thread's reply count and latest distinct repliers, from the page's
 * threads and the replies on their records (newest first). A reply joins the
 * thread of its top-level ancestor, followed at most
 * {@link THREAD_ROOT_MAX_HOPS} hops; one whose chain leaves the rows read is
 * in no thread.
 */
export function threadExtras(
  threads: ReadonlyArray<Row>,
  replies: ReadonlyArray<Row>,
): Map<string, { count: number; repliers: CommentThreadReplier[] }> {
  const byId = new Map<string, Row>();
  for (const row of [...threads, ...replies]) {
    const id = idOf(row.id);
    if (id) byId.set(id, row);
  }
  const out = new Map<string, { count: number; repliers: CommentThreadReplier[] }>();
  for (const row of threads) {
    const id = idOf(row.id);
    if (id) out.set(id, { count: 0, repliers: [] });
  }
  const rootIdOf = (row: Row): string | null => {
    let current = row;
    for (let hop = 0; hop <= THREAD_ROOT_MAX_HOPS; hop++) {
      if (!isReplyRow(current)) return idOf(current.id);
      const parent = byId.get(String(current.parent_id));
      if (!parent) return null;
      current = parent;
    }
    return null;
  };
  for (const reply of replies) {
    if (!isReplyRow(reply)) continue;
    const rootId = rootIdOf(reply);
    const entry = rootId === null ? undefined : out.get(rootId);
    if (!entry) continue;
    entry.count += 1;
    const author = idOf(reply.author_id);
    if (!author || entry.repliers.length >= COMMENT_THREADS_MAX_REPLIERS) continue;
    if (entry.repliers.some((r) => r.id === author)) continue;
    entry.repliers.push({
      id: author,
      name: typeof reply.author_name === 'string' && reply.author_name !== '' ? reply.author_name : null,
      avatarUrl: typeof reply.author_avatar_url === 'string' && reply.author_avatar_url !== '' ? reply.author_avatar_url : null,
    });
  }
  return out;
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
  if (!engine || typeof engine.planReadScope !== 'function' || typeof engine.getSchema !== 'function') {
    sendError(res, 503, 'SERVICE_UNAVAILABLE', 'Comment threads cannot be read right now: no data engine that plans a read scope is registered.');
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
