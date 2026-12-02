// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A comment thread stores who took part in it, so "threads involving me" is
 * one membership test on one column instead of a reverse walk over replies.
 *
 * ## The fact
 *
 * `sys_comment.participants` (`objects/sys-comment.object.ts`, "Platform-
 * written: the participants") is a list of user ids on a thread's top-level
 * comment: its author, the author of every reply at any depth, and everyone
 * any comment of the thread mentions. On a reply it is `null` and means
 * nothing. A reader asks `participants: { $contains: USER_ID }` beside
 * `parent_id: { $null: true }` for "the threads involving USER_ID"; on a JSON
 * column `$contains` is element membership (the SQL driver's
 * `jsonMembershipPredicate`), never a substring test.
 *
 * ## One rule
 *
 * The list is the rule the comment panel filters a record's loaded threads by
 * (`threadsInvolvingUser` in `comment-resolution.ts`): a user is in a thread's
 * list exactly when that rule answers the thread for the user, over the same
 * rows. {@link participantsByThread} is that rule turned around (per thread,
 * every user, instead of per user, every thread), and its suite pins the two
 * equal over the same rows. Rows are placed in a thread by following
 * `parent_id` within the record's discussion, up to the same 16 hops; a reply
 * whose chain leaves the discussion is in no thread.
 *
 * ## Kept by the platform
 *
 * {@link installCommentParticipants} keeps the list, for every caller, as a
 * stamp the platform derives and nobody authorizes (the parent pair's
 * posture, `comment-access-hooks.ts`):
 *
 *  - **create** (`beforeInsert`): a top-level comment is stored with its own
 *    list — its author, then the people it mentions — and a reply with none,
 *    over whatever the writer sent. The engine's create-side `readonly` strip
 *    leaves `sys_` objects to their own guards, so this assignment is the guard.
 *  - **after a reply is stored** (`afterInsert`; also after a top-level
 *    comment a system or `preserveAudit` writer stores, since an import or a
 *    restore can store a thread's first comment after its replies), **after an
 *    update that names `mentions`, `parent_id` or `thread_id`** (`afterUpdate`),
 *    and **after a delete** (`afterDelete`): the record's discussion is read
 *    again and every top-level comment whose stored list differs from the
 *    rule's answer is rewritten (and a reply carrying one is cleared). A
 *    re-point reconciles the thread the comment left as well as the one it
 *    joined.
 *  - **update** (`beforeUpdate`): a non-system writer's value never lands. The
 *    field is `readonly`, so the engine strips it from an ordinary update and
 *    reports it (`droppedFields`); under `preserveAudit` (a historical import)
 *    the engine keeps a readonly value, so this handler drops it, unreported.
 *    The platform's own rewrite is a system write and lands, and so does the
 *    engine's referential cleanup of a deleted user (`referentialFieldClear`).
 *
 * The rewrite is a single-id system write under `preserveAudit` naming the
 * row's `updated_at` as read just before the write, so a reply does not change
 * its thread's `updated_at`, and names nothing but the list: no edit stamp, no
 * re-point, no mention notice. Like every system update of `sys_comment`, it
 * is recorded by the audit writer (a ledger row and an activity row).
 *
 * ## Eventually consistent, re-checked
 *
 * A reconcile reads, derives, then writes, with no unit around the three. Two
 * writes to one discussion landing together can interleave: the reconcile that
 * read first can write after the one that read second, and store a list that
 * misses the later reply. So the keeper re-reads after any pass that wrote and
 * goes again until a pass writes nothing, at most
 * {@link MAX_RECONCILE_PASSES} passes: the slower reconcile's re-check sees
 * the later reply and puts it back. Between the stale write and its re-check
 * the stored list can be one reply behind; that is the whole window.
 *
 * A rewrite that fails leaves a stored list that disagrees
 * with the thread while the comment write answered success, so it is reported
 * at `error` with the remedy, `os migrate comment-participants --apply`
 * ({@link reconcileCommentThreadParticipants} is that command's step too).
 *
 * ## The reply notice is a separate audience
 *
 * Who a reply NOTIFIES (`readThreadParticipants` in `audit-writers.ts`: the
 * reply's ancestors and the direct repliers to the thread, minus mentions) is
 * left as it is. This list answers a different question — whom the thread
 * involves — and is not read to pick notice recipients.
 */

import { parseCommentMentions } from './audit-writers.js';
import { isReplyRow } from './comment-resolution.js';

/** The platform-written list of a thread's participants, on its top-level comment. */
export const COMMENT_PARTICIPANTS_COLUMN = 'participants';

const COMMENT_OBJECT = 'sys_comment';
const PACKAGE_ID = 'com.objectstack.audit';

/** How many `parent_id` hops a reply is followed to its thread's top-level comment — `threadsInvolvingUser`'s. */
const THREAD_ROOT_MAX_HOPS = 16;

/** How many reconcile passes the keeper runs after one write before it stops (see "Eventually consistent, re-checked"). */
export const MAX_RECONCILE_PASSES = 3;

/** Rows of one record's discussion read per page. */
const DISCUSSION_PAGE_SIZE = 1_000;

const SYSTEM_CTX = { isSystem: true } as const;
const SYSTEM_PRESERVING_CTX = { isSystem: true, preserveAudit: true } as const;

/** The columns of a discussion row the rule reads. */
const DISCUSSION_FIELDS = ['id', 'parent_id', 'author_id', 'mentions', 'created_at', 'updated_at', 'organization_id', COMMENT_PARTICIPANTS_COLUMN];

/** The columns whose change can move a thread's participants. */
const PARTICIPATION_COLUMNS = ['mentions', 'parent_id', 'thread_id'] as const;

type Row = Record<string, unknown>;

/** The engine surface the participant writers need. */
export interface CommentParticipantsEngine {
  registerHook(event: string, handler: (ctx: any) => void | Promise<void>, options?: { object?: string; packageId?: string }): void;
  find(object: string, options: Record<string, unknown>): Promise<unknown>;
  update?(object: string, data: Record<string, unknown>, options: Record<string, unknown>): Promise<unknown>;
  /** The registered schema, read to learn whether `sys_comment` declares the column. Absent: treated as declared. */
  getSchema?(object: string): unknown;
}

/** The logger a failed rewrite is reported on. */
export interface CommentParticipantsLogger {
  warn(msg: string, meta?: unknown): void;
  error?(msg: string, meta?: unknown): void;
}

const idOf = (value: unknown): string | null =>
  (typeof value === 'string' || typeof value === 'number') && String(value) !== '' ? String(value) : null;

/** The users one comment names as taking part: its author, then the people it mentions. */
function namedBy(row: Row): string[] {
  const out: string[] = [];
  const author = idOf(row.author_id);
  if (author) out.push(author);
  for (const m of parseCommentMentions(row.mentions)) if (!out.includes(m)) out.push(m);
  return out;
}

/**
 * The participants of each thread of ONE record's discussion, keyed by the
 * thread's top-level comment id: `threadsInvolvingUser`'s rule turned around.
 * A thread's list starts with its author; the rest follow in the order the
 * rows are given (the writers pass them oldest first). A reply whose
 * `parent_id` chain leaves `rows`, or runs past the hop bound, is in no thread.
 * Every top-level comment in `rows` has an entry.
 */
export function participantsByThread(rows: ReadonlyArray<Row>): Map<string, string[]> {
  const byId = new Map<string, Row>();
  for (const row of rows) {
    const id = idOf(row.id);
    if (id) byId.set(id, row);
  }
  const rootIdOf = (row: Row): string | null => {
    let current = row;
    for (let hop = 0; hop < THREAD_ROOT_MAX_HOPS; hop++) {
      if (!isReplyRow(current)) return idOf(current.id);
      const parent = byId.get(String(current.parent_id));
      if (!parent) return null;
      current = parent;
    }
    return null;
  };
  const threads = new Map<string, string[]>();
  for (const row of rows) {
    if (isReplyRow(row)) continue;
    const id = idOf(row.id);
    if (id) threads.set(id, namedBy(row));
  }
  for (const row of rows) {
    if (!isReplyRow(row)) continue;
    const rootId = rootIdOf(row);
    const list = rootId === null ? undefined : threads.get(rootId);
    if (!list) continue;
    for (const uid of namedBy(row)) if (!list.includes(uid)) list.push(uid);
  }
  return threads;
}

/** A stored list as ids, whatever the read handed back (an array, or its JSON text). */
function storedList(value: unknown): string[] | null {
  let v = value;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return null; }
  }
  if (!Array.isArray(v)) return null;
  return v.map((x) => idOf(x)).filter((x): x is string => x !== null);
}

const sameList = (a: readonly string[] | null, b: readonly string[] | null): boolean =>
  a === null || b === null ? a === b : a.length === b.length && a.every((x, i) => x === b[i]);

function asRows(result: unknown): Row[] {
  if (Array.isArray(result)) return result as Row[];
  if (result && typeof result === 'object' && Array.isArray((result as { records?: unknown }).records)) {
    return (result as { records: Row[] }).records;
  }
  return [];
}

const createdAtKey = (row: Row): string => {
  const v = row.created_at;
  if (v instanceof Date) return v.toISOString();
  return v === undefined || v === null ? '' : String(v);
};

/** Every row of one record's discussion, as the platform, oldest first. Keyset paging on `id`. */
async function readDiscussion(engine: Pick<CommentParticipantsEngine, 'find'>, threadId: string): Promise<Row[]> {
  const rows: Row[] = [];
  let after: string | undefined;
  for (;;) {
    const where = after === undefined ? { thread_id: threadId } : { $and: [{ thread_id: threadId }, { id: { $gt: after } }] };
    const page = asRows(
      await engine.find(COMMENT_OBJECT, {
        where,
        fields: DISCUSSION_FIELDS,
        orderBy: [{ field: 'id', order: 'asc' }],
        limit: DISCUSSION_PAGE_SIZE,
        context: SYSTEM_CTX,
      }),
    );
    rows.push(...page);
    const last = idOf(page[page.length - 1]?.id);
    if (page.length < DISCUSSION_PAGE_SIZE || last === null) break;
    after = last;
  }
  // Oldest first, so a list reads in the order people joined; `id` breaks ties.
  rows.sort((a, b) => {
    const ka = createdAtKey(a);
    const kb = createdAtKey(b);
    if (ka !== kb) return ka < kb ? -1 : 1;
    return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
  });
  return rows;
}

/** One comment's `updated_at` as stored now; `fallback` when the row is gone or the read hands back nothing. */
async function currentUpdatedAt(engine: Pick<CommentParticipantsEngine, 'find'>, id: string, fallback: unknown): Promise<unknown> {
  const [row] = asRows(await engine.find(COMMENT_OBJECT, { where: { id }, fields: ['id', 'updated_at'], limit: 1, context: SYSTEM_CTX }));
  return row && idOf(row.id) === id && row.updated_at !== undefined ? row.updated_at : fallback;
}

/** What reconciling one record's discussion did (or would do). */
export interface ThreadParticipantsReconciliation {
  /** Top-level comments read. */
  threads: number;
  /** Rows whose stored list differed from the rule's answer: rewritten (or, in dry-run, would be). */
  changed: number;
  /** Rewrites that threw (apply mode only). */
  failures: number;
}

/**
 * Bring every stored list of the discussion `threadId` names to the rule's
 * answer: a top-level comment's list to {@link participantsByThread}'s, and a
 * reply's to `null`. Rows already right are not written, so a second call
 * writes nothing. Dry-run unless `apply`. A failed read throws; a failed
 * rewrite is counted (and named on `onRewriteFailure`) and the rest proceed.
 */
export async function reconcileCommentThreadParticipants(
  engine: Pick<CommentParticipantsEngine, 'find' | 'update'>,
  threadId: string,
  options: { apply: boolean; onRewriteFailure?: (commentId: string, error: unknown) => void },
): Promise<ThreadParticipantsReconciliation> {
  const rows = await readDiscussion(engine, threadId);
  const derived = participantsByThread(rows);
  const result: ThreadParticipantsReconciliation = { threads: derived.size, changed: 0, failures: 0 };
  for (const row of rows) {
    const id = idOf(row.id);
    if (!id) continue;
    const want = isReplyRow(row) ? null : derived.get(id) ?? null;
    const have = row[COMMENT_PARTICIPANTS_COLUMN] === undefined || row[COMMENT_PARTICIPANTS_COLUMN] === null
      ? null
      : storedList(row[COMMENT_PARTICIPANTS_COLUMN]);
    if (sameList(want, have)) continue;
    result.changed += 1;
    if (!options.apply) continue;
    try {
      if (typeof engine.update !== 'function') throw new Error('the data engine composed here serves no update');
      // A single-id write, as the platform, in the comment's own
      // organization. `preserveAudit` with the row's `updated_at` keeps its
      // own timestamp: a derived list is not an edit of the comment. The
      // timestamp is read again right before the write, so an edit that landed
      // since the discussion was read keeps the `updated_at` it set.
      const organization = idOf(row.organization_id);
      const updatedAt = await currentUpdatedAt(engine, id, row.updated_at);
      await engine.update(
        COMMENT_OBJECT,
        {
          id,
          [COMMENT_PARTICIPANTS_COLUMN]: want,
          ...(updatedAt !== undefined && updatedAt !== null ? { updated_at: updatedAt } : {}),
        },
        { context: organization ? { ...SYSTEM_PRESERVING_CTX, tenantId: organization } : SYSTEM_PRESERVING_CTX },
      );
    } catch (e) {
      result.failures += 1;
      options.onRewriteFailure?.(id, e);
    }
  }
  return result;
}

/** Whether the registered `sys_comment` declares the column (an engine that cannot say is taken to). */
function declaresParticipants(engine: Pick<CommentParticipantsEngine, 'getSchema'>): boolean {
  if (typeof engine.getSchema !== 'function') return true;
  try {
    const schema = engine.getSchema(COMMENT_OBJECT) as { fields?: Record<string, unknown> } | undefined;
    return !!schema?.fields && COMMENT_PARTICIPANTS_COLUMN in schema.fields;
  } catch {
    return false;
  }
}

const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** The record discussions a write touched, from its result, its payload and the row as it was. */
function touchedThreads(ctx: any): string[] {
  const out: string[] = [];
  const add = (v: unknown) => {
    const id = idOf(v);
    if (id && !out.includes(id)) out.push(id);
  };
  const result = ctx?.result;
  if (result && typeof result === 'object' && !Array.isArray(result)) add((result as Row).thread_id);
  const data = ctx?.input?.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) add((data as Row).thread_id);
  const previous = ctx?.previous;
  if (previous && typeof previous === 'object' && !Array.isArray(previous)) add((previous as Row).thread_id);
  return out;
}

/**
 * Install the participant list's writers on `sys_comment`, for every caller
 * (see "Kept by the platform" in the module header). An engine whose
 * `sys_comment` does not declare the column is left alone.
 */
export function installCommentParticipants(engine: CommentParticipantsEngine, logger: CommentParticipantsLogger): void {
  const reportFailure = (threadId: string, commentId: string | null, e: unknown): void => {
    const message =
      `[audit] comment participants: the stored participant list of ${commentId ? `comment ${commentId}` : 'a thread'} ` +
        `on ${threadId} could not be brought up to date, so a "threads involving me" filter answers that thread from ` +
        'a stale list while the comment write itself succeeded. Re-run `os migrate comment-participants --apply` to ' +
        `rewrite every thread's list. Cause: ${e instanceof Error ? e.message : String(e)}`;
    if (logger.error) logger.error(message);
    else logger.warn(message);
  };

  const reconcile = async (ctx: any): Promise<void> => {
    if (!declaresParticipants(engine)) return;
    for (const threadId of touchedThreads(ctx)) {
      try {
        // Re-check after any pass that wrote, until one writes nothing: a
        // reconcile racing another can store a list one reply behind, and its
        // own next pass is what catches it.
        for (let pass = 0; pass < MAX_RECONCILE_PASSES; pass++) {
          const done = await reconcileCommentThreadParticipants(engine, threadId, {
            apply: true,
            onRewriteFailure: (commentId, e) => reportFailure(threadId, commentId, e),
          });
          if (done.changed === 0 || done.failures > 0) break;
        }
      } catch (e) {
        reportFailure(threadId, null, e);
      }
    }
  };

  // ── Create: the new row's own list, over whatever the writer sent ──
  engine.registerHook(
    'beforeInsert',
    (ctx: any) => {
      if (!declaresParticipants(engine)) return;
      const data = ctx?.input?.data;
      for (const row of Array.isArray(data) ? data : [data]) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        const r = row as Row;
        r[COMMENT_PARTICIPANTS_COLUMN] = isReplyRow(r) ? null : namedBy(r);
      }
    },
    { object: COMMENT_OBJECT, packageId: PACKAGE_ID },
  );

  // ── Update: a non-system writer's value never lands ──
  engine.registerHook(
    'beforeUpdate',
    (ctx: any) => {
      // The platform's own rewrite, and the engine's removal of a deleted
      // user from the list (`referentialFieldClear`, the hook contract's
      // referential-cleanup marker), land.
      if (ctx?.session?.isSystem === true || ctx?.referentialFieldClear === true) return;
      const data = ctx?.input?.data;
      if (data && typeof data === 'object' && !Array.isArray(data) && hasOwn(data, COMMENT_PARTICIPANTS_COLUMN)) {
        delete (data as Row)[COMMENT_PARTICIPANTS_COLUMN];
      }
    },
    { object: COMMENT_OBJECT, packageId: PACKAGE_ID },
  );

  // ── After a reply, a participation change, or a delete: reconcile the discussion ──
  engine.registerHook(
    'afterInsert',
    async (ctx: any) => {
      const row = ctx?.result;
      if (!row || typeof row !== 'object' || Array.isArray(row)) return;
      // A reply always; a top-level comment only from a system or
      // `preserveAudit` writer (an import or a restore can store it after its
      // replies). A person's new thread has no replies yet.
      const importing = ctx?.session?.isSystem === true || ctx?.session?.preserveAudit === true;
      if (!isReplyRow(row as Row) && !importing) return;
      await reconcile(ctx);
    },
    { object: COMMENT_OBJECT, packageId: PACKAGE_ID },
  );
  engine.registerHook(
    'afterUpdate',
    async (ctx: any) => {
      const data = ctx?.input?.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      if (!PARTICIPATION_COLUMNS.some((column) => hasOwn(data, column))) return;
      await reconcile(ctx);
    },
    { object: COMMENT_OBJECT, packageId: PACKAGE_ID },
  );
  engine.registerHook('afterDelete', reconcile, { object: COMMENT_OBJECT, packageId: PACKAGE_ID });
}
