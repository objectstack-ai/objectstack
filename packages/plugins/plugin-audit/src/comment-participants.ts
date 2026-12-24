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
 * ## The thread root, kept by the same reconcile
 *
 * `sys_comment.thread_root_id` (`objects/sys-comment.object.ts`, "Platform-
 * written: the thread root") is the second fact this keeper stores: on each
 * reply, the id of the top-level comment its `parent_id` chain reaches by the
 * same rule ({@link threadRootByRow}), or the reply's own id when it is in no
 * thread; `null` on a top-level comment. The comment threads read groups a
 * page's replies by it (`comment-threads-query.ts`). It rides every step
 * above: the create stamps a reply from its parent (one read of the parents,
 * as the platform), and the reconcile corrects every stamped root of the
 * discussion the rule moved (a re-point, a delete), in the same single-id
 * write that carries the list. A reply that still carries `null` has not been
 * stamped (written before the column, or its parent was itself unstamped at
 * create). After a write, the reconcile stamps only the rows that write wrote,
 * so the first reply on a discussion with a thousand old replies writes one
 * root, not a thousand system updates with their audit and activity rows;
 * `os migrate comment-participants --apply` stamps the rest, and the threads
 * read counts unstamped replies by their chain until it has.
 *
 * ## The reply notice is a separate audience
 *
 * Who a reply NOTIFIES (`readThreadParticipants` in `audit-writers.ts`: the
 * reply's ancestors and the direct repliers to the thread, minus mentions) is
 * left as it is. This list answers a different question — whom the thread
 * involves — and is not read to pick notice recipients.
 */

import { storedHookRow } from '@objectstack/objectql/core';
import { parseCommentMentions } from './audit-writers.js';
import { isReplyRow } from './comment-resolution.js';

/** The platform-written list of a thread's participants, on its top-level comment. */
export const COMMENT_PARTICIPANTS_COLUMN = 'participants';

/** The platform-written thread root of a reply: its top-level comment's id, or its own id when it is in no thread. */
export const COMMENT_THREAD_ROOT_COLUMN = 'thread_root_id';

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
const DISCUSSION_FIELDS = [
  'id',
  'parent_id',
  'author_id',
  'mentions',
  'created_at',
  'updated_at',
  'organization_id',
  COMMENT_PARTICIPANTS_COLUMN,
  COMMENT_THREAD_ROOT_COLUMN,
];

/** The columns of a parent row the create stamp reads. */
const PARENT_FIELDS = ['id', 'parent_id', 'thread_id', COMMENT_THREAD_ROOT_COLUMN];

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
  const rootIdOf = threadRootResolver(rows);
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

/**
 * The rule that places a row in a thread, over ONE record's discussion: the
 * id of the top-level comment `row`'s `parent_id` chain reaches within `rows`
 * (a top-level row's own id), or `null` when the chain leaves `rows` or runs
 * past {@link THREAD_ROOT_MAX_HOPS} hops.
 */
function threadRootResolver(rows: ReadonlyArray<Row>): (row: Row) => string | null {
  const byId = new Map<string, Row>();
  for (const row of rows) {
    const id = idOf(row.id);
    if (id) byId.set(id, row);
  }
  return (row: Row): string | null => {
    let current = row;
    for (let hop = 0; hop < THREAD_ROOT_MAX_HOPS; hop++) {
      if (!isReplyRow(current)) return idOf(current.id);
      const parent = byId.get(String(current.parent_id));
      if (!parent) return null;
      current = parent;
    }
    return null;
  };
}

/**
 * The stored thread root each row of ONE record's discussion should carry,
 * keyed by row id: on a reply, its thread's top-level comment id by the rule
 * {@link participantsByThread} places it with, or the reply's OWN id when the
 * rule places it in no thread (its chain leaves `rows` or runs past the hop
 * bound); `null` on a top-level comment. So a reply carrying `null` is one not
 * yet stamped, and a grouped read by root never counts a reply in no thread
 * (no top-level comment has a reply's id).
 */
export function threadRootByRow(rows: ReadonlyArray<Row>): Map<string, string | null> {
  const rootIdOf = threadRootResolver(rows);
  const out = new Map<string, string | null>();
  for (const row of rows) {
    const id = idOf(row.id);
    if (!id) continue;
    out.set(id, isReplyRow(row) ? rootIdOf(row) ?? id : null);
  }
  return out;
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
  /** Rows whose stored list or thread root differed from the rule's answer: rewritten (or, in dry-run, would be). */
  changed: number;
  /** Of those, the rows whose stored thread root differed (a subset of `changed`). */
  roots: number;
  /** Rewrites that threw (apply mode only). */
  failures: number;
}

/**
 * Bring every stored list and thread root of the discussion `threadId` names
 * to the rule's answer: a top-level comment's list to
 * {@link participantsByThread}'s and a reply's to `null`; each row's root to
 * {@link threadRootByRow}'s. Rows already right are not written, so a second
 * call writes nothing; a row written names only the columns that differ. The
 * root is left alone when `roots` is `false` (a `sys_comment` that does not
 * declare the column). Dry-run unless `apply`. A failed read throws; a failed
 * rewrite is counted (and named on `onRewriteFailure`) and the rest proceed.
 */
export async function reconcileCommentThreadParticipants(
  engine: Pick<CommentParticipantsEngine, 'find' | 'update'>,
  threadId: string,
  options: {
    apply: boolean;
    roots?: boolean;
    /**
     * The unstamped replies this call may stamp. Absent: every one (the
     * backfill). A set: only those ids (the keeper after a write names the
     * rows it wrote), so a user's write never stamps a discussion's backlog —
     * the backfill does that, and the threads read counts unstamped replies
     * until then. A root already stamped is corrected either way.
     */
    stampOnly?: ReadonlySet<string>;
    onRewriteFailure?: (commentId: string, error: unknown) => void;
  },
): Promise<ThreadParticipantsReconciliation> {
  const rows = await readDiscussion(engine, threadId);
  const derived = participantsByThread(rows);
  const keepRoots = options.roots !== false;
  const roots = keepRoots ? threadRootByRow(rows) : undefined;
  const result: ThreadParticipantsReconciliation = { threads: derived.size, changed: 0, roots: 0, failures: 0 };
  for (const row of rows) {
    const id = idOf(row.id);
    if (!id) continue;
    const want = isReplyRow(row) ? null : derived.get(id) ?? null;
    const have = row[COMMENT_PARTICIPANTS_COLUMN] === undefined || row[COMMENT_PARTICIPANTS_COLUMN] === null
      ? null
      : storedList(row[COMMENT_PARTICIPANTS_COLUMN]);
    const listDiffers = !sameList(want, have);
    const wantRoot = roots ? roots.get(id) ?? null : null;
    const haveRoot = idOf(row[COMMENT_THREAD_ROOT_COLUMN]);
    const rootDiffers =
      roots !== undefined &&
      wantRoot !== haveRoot &&
      (haveRoot !== null || options.stampOnly === undefined || options.stampOnly.has(id));
    if (!listDiffers && !rootDiffers) continue;
    result.changed += 1;
    if (rootDiffers) result.roots += 1;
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
          ...(listDiffers ? { [COMMENT_PARTICIPANTS_COLUMN]: want } : {}),
          ...(rootDiffers ? { [COMMENT_THREAD_ROOT_COLUMN]: wantRoot } : {}),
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

/** Whether the registered `sys_comment` declares `column` (an engine that cannot say is taken to). */
function declaresColumn(engine: Pick<CommentParticipantsEngine, 'getSchema'>, column: string): boolean {
  if (typeof engine.getSchema !== 'function') return true;
  try {
    const schema = engine.getSchema(COMMENT_OBJECT) as { fields?: Record<string, unknown> } | undefined;
    return !!schema?.fields && column in schema.fields;
  } catch {
    return false;
  }
}

const declaresParticipants = (engine: Pick<CommentParticipantsEngine, 'getSchema'>): boolean =>
  declaresColumn(engine, COMMENT_PARTICIPANTS_COLUMN);

/**
 * The create stamp of the thread root, for the reply rows of one insert: one
 * read of their parents, as the platform. A reply whose parent is top-level on
 * the same record's discussion is stamped with the parent's id; one whose
 * parent is a reply there that carries a root of a thread (not its own id) is
 * stamped with that root. Anything else — a parent not found, on another
 * discussion, unstamped, or itself in no thread — is stamped `null`, and the
 * after-insert reconcile, which runs on every reply, brings it to the rule
 * (as it does a reply the hop bound places in no thread). A top-level row is
 * stamped `null`. Every value a writer sent is replaced.
 */
async function stampThreadRoots(engine: Pick<CommentParticipantsEngine, 'find'>, rows: Row[]): Promise<void> {
  const parentIds = [...new Set(rows.filter(isReplyRow).map((r) => idOf(r.parent_id)).filter((id): id is string => id !== null))];
  const parents = new Map<string, Row>();
  if (parentIds.length > 0) {
    for (const parent of asRows(
      await engine.find(COMMENT_OBJECT, {
        where: { id: { $in: parentIds } },
        fields: PARENT_FIELDS,
        limit: parentIds.length,
        context: SYSTEM_CTX,
      }),
    )) {
      const id = idOf(parent.id);
      if (id) parents.set(id, parent);
    }
  }
  for (const row of rows) {
    if (!isReplyRow(row)) {
      row[COMMENT_THREAD_ROOT_COLUMN] = null;
      continue;
    }
    const parentId = idOf(row.parent_id);
    const parent = parentId === null ? undefined : parents.get(parentId);
    if (!parent || parentId === null || idOf(parent.thread_id) !== idOf(row.thread_id)) {
      row[COMMENT_THREAD_ROOT_COLUMN] = null;
      continue;
    }
    if (!isReplyRow(parent)) {
      row[COMMENT_THREAD_ROOT_COLUMN] = parentId;
      continue;
    }
    const parentRoot = idOf(parent[COMMENT_THREAD_ROOT_COLUMN]);
    row[COMMENT_THREAD_ROOT_COLUMN] = parentRoot !== null && parentRoot !== parentId ? parentRoot : null;
  }
}

const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** The record discussions a write touched, from the row as stored, its payload and the row as it was. */
function touchedThreads(ctx: any): string[] {
  const out: string[] = [];
  const add = (v: unknown) => {
    const id = idOf(v);
    if (id && !out.includes(id)) out.push(id);
  };
  const { result, previous } = storedHookRow(ctx);
  if (result && typeof result === 'object' && !Array.isArray(result)) add((result as Row).thread_id);
  const data = ctx?.input?.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) add((data as Row).thread_id);
  if (previous && typeof previous === 'object' && !Array.isArray(previous)) add((previous as Row).thread_id);
  return out;
}

/** The rows a write wrote (the row as stored and its target id): the only unstamped replies its reconcile stamps. */
function writtenIds(ctx: any): Set<string> {
  const out = new Set<string>();
  const { result, previous } = storedHookRow(ctx);
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const id = idOf((result as Row).id);
    if (id) out.add(id);
  }
  if (previous && typeof previous === 'object' && !Array.isArray(previous)) {
    const id = idOf((previous as Row).id);
    if (id) out.add(id);
  }
  const target = typeof ctx?.input?.id === 'string' ? idOf(ctx.input.id) : null;
  if (target) out.add(target);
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
    const roots = declaresColumn(engine, COMMENT_THREAD_ROOT_COLUMN);
    for (const threadId of touchedThreads(ctx)) {
      try {
        // Re-check after any pass that wrote, until one writes nothing: a
        // reconcile racing another can store a list one reply behind, and its
        // own next pass is what catches it.
        for (let pass = 0; pass < MAX_RECONCILE_PASSES; pass++) {
          const done = await reconcileCommentThreadParticipants(engine, threadId, {
            apply: true,
            roots,
            stampOnly: writtenIds(ctx),
            onRewriteFailure: (commentId, e) => reportFailure(threadId, commentId, e),
          });
          if (done.changed === 0 || done.failures > 0) break;
        }
      } catch (e) {
        reportFailure(threadId, null, e);
      }
    }
  };

  // ── Create: the new row's own list and thread root, over whatever the writer sent ──
  engine.registerHook(
    'beforeInsert',
    async (ctx: any) => {
      if (!declaresParticipants(engine)) return;
      const data = ctx?.input?.data;
      const rows: Row[] = [];
      for (const row of Array.isArray(data) ? data : [data]) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        const r = row as Row;
        r[COMMENT_PARTICIPANTS_COLUMN] = isReplyRow(r) ? null : namedBy(r);
        rows.push(r);
      }
      if (rows.length === 0 || !declaresColumn(engine, COMMENT_THREAD_ROOT_COLUMN)) return;
      try {
        await stampThreadRoots(engine, rows);
      } catch (e) {
        // The parents could not be read: stamp nothing (an unstamped reply is
        // still counted by the threads read), and let the after-insert
        // reconcile write the root. The write itself is not refused for it.
        for (const r of rows) r[COMMENT_THREAD_ROOT_COLUMN] = null;
        logger.warn(
          `[audit] comment thread root: the parent of a new reply could not be read, so its thread root is left for ` +
            `the after-insert reconcile to write. Cause: ${e instanceof Error ? e.message : String(e)}`,
        );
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
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        if (hasOwn(data, COMMENT_PARTICIPANTS_COLUMN)) delete (data as Row)[COMMENT_PARTICIPANTS_COLUMN];
        if (hasOwn(data, COMMENT_THREAD_ROOT_COLUMN)) delete (data as Row)[COMMENT_THREAD_ROOT_COLUMN];
      }
    },
    { object: COMMENT_OBJECT, packageId: PACKAGE_ID },
  );

  // ── After a reply, a participation change, or a delete: reconcile the discussion ──
  engine.registerHook(
    'afterInsert',
    async (ctx: any) => {
      const row = storedHookRow(ctx).result;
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
