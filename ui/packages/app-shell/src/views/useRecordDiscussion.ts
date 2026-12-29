/**
 * The record discussion unit: one record's comments, read and written as the
 * record page has always read and written them, mountable by any page that
 * shows a record's discussion.
 *
 * It owns, per record (keyed `object:recordId`, the `thread_id` the rows are
 * stored under):
 *   - the discussion rows a `DiscussionContextProvider` is handed (`items`),
 *     with a merge door (`mergeRows`) for rows its host reads itself, such as
 *     the record page's activity, so both kinds keep one chronological slice;
 *   - the comment read (`readComments`): the `sys_comment` rows, their
 *     reactions on whichever store the deployment has, reply counts,
 *     resolutions and resolver names, mapped to feed items, and how the read
 *     ended (`commentsVerdict`);
 *   - the writes: post, reply, edit, delete, resolve / reopen and react, each
 *     handed out only where its row of the affordance-to-grant map allows it;
 *   - the two record verdicts the panel asks: may the viewer moderate
 *     comments here, and may they update a comment they did not write.
 *
 * WHEN it reads is the host's call: the unit issues no request on mount. The
 * record page reads the comments inside its own feed effect, beside the
 * activity, so the requests a record page sends on open are the ones it sent
 * before the unit existed, in the same order.
 *
 * Every piece of state lives in the hook instance, so two mounts (two records
 * on one page) share nothing.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { extractMentions, useRecordVerdict } from '@object-ui/plugin-detail';
import { isRefusedFeedRead } from '@object-ui/plugin-detail/core';
import { answeredLoadFailure, classifyLoadError, notifyDataChanged, useMetadata, usePreviewMode } from '@object-ui/react';
import { resolveAffordance, type AffordanceGrantPrincipal, type ConfirmationHandler, type SchemaLike } from '@object-ui/core';
import { usePermissions } from '@object-ui/permissions';
import { isCommentAuthor } from '@object-ui/collaboration';
import type { TranslateFn } from '@object-ui/i18n';
import type { DataSource, FeedItem, Mention, Reaction } from '@object-ui/types';
import { useObjectPresence } from '../hooks/useObjectPresence.js';
import type { RecordPageComments } from './recordPagePayload.js';
import { useDesignModeActive } from '../layout/designMode.js';

/**
 * The discussion feed of a record that has none. A module-level constant, not
 * a fresh `[]` per render: `feedItems` is handed straight to
 * `DiscussionContextProvider` as a prop, so a new array identity every render
 * would defeat every memo downstream of it. Read-only by convention — every
 * write path below produces a NEW array.
 *
 * ⚠️ That identity carries MORE weight since objectui#8983, not less. Both
 * chatter surfaces now read their rows off that one provider and run them
 * through `applyFeedConfig` inside a `useMemo` keyed on the array identity
 * (`record-chatter.tsx`), so a fresh `[]` per render would re-run the feed
 * pipeline on every render of a record with no comments.
 */
const EMPTY_FEED: FeedItem[] = [];

/** One `@`-mention picker entry: a `sys_user` row of the directory read, by id and display label. */
export type MentionSuggestion = { id: string; label: string; avatarUrl?: string };

/**
 * How each of a record's two feed reads ended, per source.
 *
 *   - `answered`: the read answered, even with zero rows (a bare 404, a table
 *     this deployment does not provision, answers empty), or it was refused
 *     for a reason no retry or grant changes (the object withholds its API, a
 *     400 other than the row budget's). The panel draws the rows, or its empty
 *     state.
 *   - `refused`: the server REFUSED it (objectui#11195): 401 / 403, or a
 *     permission envelope, judged by plugin-detail's `isRefusedFeedRead`. The
 *     panel says the reader may not see that half. Never retried.
 *   - `failed`: it FAILED (objectstack#29188): a 5xx or a network failure
 *     (`feedReadVerdictOf`). The panel says it could not load that
 *     half and offers a Retry, which re-reads only the failed sources.
 *   - `declined`: the server declined the read for the deployment's row
 *     budget (`400 QUERY_ROW_BUDGET_EXCEEDED`): on a deployment with a row
 *     budget and no page size, a read that names no page is the whole set,
 *     and a set longer than the budget is refused whole; with a page size,
 *     the page that would walk past the budget is refused
 *     ({@link readEveryPage}), and the pages before it are not the set
 *     either. That is not "no
 *     rows": the panel says it could not load that half, as it does for
 *     `failed`, and offers no Retry, which would send the same read.
 */
export type FeedReadVerdict = 'answered' | 'refused' | 'failed' | 'declined';
export type FeedSource = 'activity' | 'comments';

/** The server's code for a read past the deployment's row budget (`OS_DATA_QUERY_ROW_BUDGET`). */
const ROW_BUDGET_REFUSAL_CODE = 'QUERY_ROW_BUDGET_EXCEEDED';

/**
 * A feed read's rejection, as a {@link FeedReadVerdict}. `failed` is a 5xx or
 * a rejection with no status at all (the request never got an answer):
 * `classifyLoadError`'s `network`, less the 4xx statuses it also folds there.
 * A 404 (a system table this deployment does not serve) stays the empty
 * answer it has always been. `declined` is the row budget's refusal, named by
 * its code (`QUERY_ROW_BUDGET_EXCEEDED`, the server's read limits); any other
 * `400` stays `answered`.
 */
export function feedReadVerdictOf(err: unknown): FeedReadVerdict {
  if (isRefusedFeedRead(err)) return 'refused';
  if (answeredLoadFailure(err)?.code === ROW_BUDGET_REFUSAL_CODE) return 'declined';
  if (classifyLoadError(err) !== 'network') return 'answered';
  const e = err as { httpStatus?: unknown; status?: unknown; statusCode?: unknown; message?: unknown } | null;
  let status = [e?.httpStatus, e?.status, e?.statusCode].find((v): v is number => typeof v === 'number');
  if (status === undefined) {
    const m = /HTTP (\d{3})\b/.exec(String(e?.message ?? ''));
    if (m) status = Number(m[1]);
  }
  return status === undefined || status >= 500 ? 'failed' : 'answered';
}

/**
 * Union two feed slices by row id, oldest first.
 *
 * Both reads that fill the feed (`sys_comment`, `sys_activity`) land through
 * here, and so does the re-read that follows a navigation back to a record we
 * already have rows for. Union-by-id (rather than replace) is what lets an
 * OPTIMISTIC row — a comment the user just posted, written with the same id it
 * was `create`d under — survive the refetch: if the row has persisted the
 * server copy wins on the same key (no duplicate), and if it has not, the local
 * row is still there.
 */
function mergeFeedRows(prev: readonly FeedItem[], incoming: readonly FeedItem[]): FeedItem[] {
  const byId = new Map<string, FeedItem>();
  for (const item of [...prev, ...incoming]) byId.set(String(item.id), item);
  return Array.from(byId.values()).sort((a, b) => {
    const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
    const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
    return ta - tb;
  });
}

/**
 * The user ids a `sys_comment` row's stored `mentions` name: a JSON id list,
 * as this page writes it, or a list of ids or `{ id }` objects, as #36071's
 * `threadsInvolvingUser` reads it. Anything unreadable names nobody.
 */
function rowMentionIds(raw: unknown): string[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((entry) => (entry != null && typeof entry === 'object' ? (entry as { id?: unknown }).id : entry))
    .filter((id) => id != null && id !== '')
    .map(String);
}

/** Whether a `sys_comment` row's stored `mentions` name `userId` (objectstack#36075, 「只看我参与的」). */
export function rowMentionsUser(raw: unknown, userId: string | undefined): boolean {
  return !!userId && rowMentionIds(raw).includes(userId);
}

/** The people a comment names, where this page knows their names, for its text to draw whole (objectstack#43734). */
function namedMentions(ids: readonly string[], namesById: ReadonlyMap<string, string>): Mention[] {
  return ids.flatMap((id) => {
    const name = namesById.get(id);
    return name ? [{ type: 'user' as const, id, name }] : [];
  });
}

/**
 * The resolution of a `sys_comment` row as the feed carries it
 * (objectstack#36071, #36075): `resolved` only where the row carries
 * `is_resolved` (a deployment that stores none offers no resolve control),
 * the resolver's id and when, and the resolver's name where this page knows
 * it — the viewer, or an author of the same discussion (`namesById`).
 */
export function commentResolutionOf(
  row: Record<string, unknown>,
  namesById: ReadonlyMap<string, string>,
): Pick<FeedItem, 'resolved' | 'resolvedById' | 'resolvedByName' | 'resolvedAt'> {
  if (row.parent_id != null && row.parent_id !== '') return {};
  if (!Object.prototype.hasOwnProperty.call(row, 'is_resolved')) return {};
  const resolved = row.is_resolved === true;
  if (!resolved) return { resolved: false };
  const by = row.resolved_by;
  const byId = by != null && typeof by === 'object' ? (by as { id?: unknown }).id : by;
  const resolvedById = byId != null && byId !== '' ? String(byId) : undefined;
  const expandedName = by != null && typeof by === 'object' ? (by as { name?: unknown }).name : undefined;
  return {
    resolved: true,
    resolvedById,
    resolvedByName:
      typeof expandedName === 'string' && expandedName !== ''
        ? expandedName
        : resolvedById
          ? namesById.get(resolvedById)
          : undefined,
    resolvedAt: typeof row.resolved_at === 'string' ? row.resolved_at : undefined,
  };
}

/** The top-level comment a comment's thread is resolved on: its topmost held ancestor. */
function threadRootIdOf(items: readonly FeedItem[], itemId: string | number): string | number {
  const byId = new Map(items.map((item) => [String(item.id), item]));
  let current = byId.get(String(itemId));
  const seen = new Set<string>();
  while (current && current.parentId != null && !seen.has(String(current.id))) {
    seen.add(String(current.id));
    const parent = byId.get(String(current.parentId));
    if (!parent) break;
    current = parent;
  }
  return current ? current.id : itemId;
}

/**
 * The user ids a feed row's reaction holds in `sys_comment.reactions`. Every
 * reaction on a row carries them: the read keeps each emoji's stored list as
 * `userIds`, and a toggle keeps it. A reaction without them is refused, never
 * written as a list made up from its count, because such a list replaces the
 * stored id of every other user who gave that emoji (objectui#11019).
 */
function storedUserIds(reaction: Reaction): string[] {
  if (!Array.isArray(reaction.userIds)) {
    throw new Error(`The ${reaction.emoji} reaction carries no stored user ids, so it cannot be written.`);
  }
  return reaction.userIds;
}

/**
 * A feed row's reactions with `userId`'s `emoji` reaction toggled: their id is
 * added to that emoji's stored ids when they have not given it, and taken out
 * when they have. Every other id, on that emoji and on every other emoji, is
 * kept as stored, and an emoji left with no ids is dropped, the way the read
 * shows an emoji the stored map does not carry. Pure (it returns a new array
 * and never touches `reactions`) because it runs in the click handler and its
 * result goes both on screen and into the write.
 */
function toggleOwnReaction(
  reactions: readonly Reaction[] | undefined,
  emoji: string,
  userId: string,
): Reaction[] {
  const next = [...(reactions ?? [])];
  const idx = next.findIndex(r => r.emoji === emoji);
  if (idx < 0) {
    next.push({ emoji, count: 1, reacted: true, userIds: [userId] });
    return next;
  }
  const ids = storedUserIds(next[idx]);
  const userIds = ids.includes(userId) ? ids.filter(id => id !== userId) : [...ids, userId];
  if (userIds.length === 0) {
    next.splice(idx, 1);
  } else {
    next[idx] = { ...next[idx], count: userIds.length, reacted: userIds.includes(userId), userIds };
  }
  return next;
}

/**
 * The stored `sys_comment.reactions` shape, `{ emoji: userIds[] }`, of a feed
 * row's reactions: each emoji's stored ids, as the read kept them and the
 * toggle changed them. Two people reacting at the same moment still means the
 * later write wins; this only stops a write from rebuilding the lists.
 */
function storedReactions(reactions: readonly Reaction[]): Record<string, string[]> {
  const stored: Record<string, string[]> = {};
  for (const r of reactions) stored[r.emoji] = storedUserIds(r);
  return stored;
}

/**
 * One reaction click on a feed row: the reaction set it put on screen, which
 * is the set its write stores, and how that write went.
 */
interface ReactionStep {
  reactions: FeedItem['reactions'];
  outcome: 'stored' | 'pending' | 'failed';
}

/** A feed row's reaction clicks whose writes have not all answered yet. */
interface ReactionLedger {
  /** Oldest first. `steps[0]` is always `stored`: the set the server holds for certain. */
  steps: ReactionStep[];
  /** The set this ledger last put on the row. */
  shown: FeedItem['reactions'];
}

/**
 * The object that stores a comment's reactions, one row per (comment, emoji,
 * user), each row the reactor's own record (objectstack-ai/objectstack#22566,
 * ruling A amended on objectstack-ai/objectstack#22505; objectui#12078).
 *
 * A member adds a reaction by creating their row (`comment_id`, `emoji`; the
 * server stamps `user_id` from the session) and takes it back by removing that
 * row through the unreact door ({@link COMMENT_REACTION_REMOVE_PATH}). Nobody's
 * write touches anyone else's reaction, so two members reacting
 * at the same moment both stay stored, which a whole-set write to
 * `sys_comment.reactions` could not do: the later write replaced the earlier.
 *
 * A deployment whose framework predates the object has no such object, and
 * there the chatter keeps the `sys_comment.reactions` column path (see
 * `reactionStore` in the view). That column is retired by
 * objectstack-ai/objectstack#22573, after this.
 */
const COMMENT_REACTION_OBJECT = 'sys_comment_reaction';
/** The provider's batched names read (`MetadataProvider`'s `batch: true` hand-off beside `views: false`). */
type ReadNamesInOneRequest = (scope: { names: readonly string[]; views: false; batch: true }) => {
  objects: readonly unknown[];
  settled: boolean;
};

/**
 * The unreact door, `DELETE` + `/:id` of a `sys_comment_reaction` row
 * (objectstack-ai/objectstack#26161): it removes the caller's own reaction
 * row and refuses anyone else's (`403 PERMISSION_DENIED`). A take-back goes
 * through it and not through the data door's `delete`, because that one needs
 * an object-level `delete` grant, which no every-member set may carry
 * (ADR-0090 D5): a member who reacts on the every-member grants alone could
 * add a reaction and never take it back. The door reads no body and refuses
 * any query parameter.
 */
const COMMENT_REACTION_REMOVE_PATH = '/api/v1/comments/reactions';

/**
 * The comment doors (objectstack#36186, #36191), each `+ /:id` of a
 * `sys_comment` row: `PUT …/resolution` with `{ resolved }` resolves or reopens
 * the thread of a top-level comment for anyone who can read it, writing
 * `is_resolved` alone; `DELETE` removes the caller's own comment, refuses
 * anyone else's (`403 PERMISSION_DENIED`) and keeps one others replied under
 * (`409 DELETE_RESTRICTED`). They exist because the data door cannot serve a
 * rank-and-file member either write: the platform's row floor admits their
 * update of their own rows alone, and no every-member set may carry the
 * `delete` grant (ADR-0090 D5).
 */
const COMMENT_DOOR_PATH = '/api/v1/comments';

/** The object the record feed's comments and replies are rows of. */
const COMMENT_OBJECT = 'sys_comment';

/**
 * Whether a served `sys_comment` definition still declares the retired
 * `reactions` column: the one deployment the column store writes to. The
 * column left `sys_comment` in the release that added
 * {@link COMMENT_REACTION_OBJECT} (`sys-comment-reactions-column-retired`), so
 * a definition that declares it is a framework without that object, and one
 * that does not refuses a write naming it (`400 INVALID_FIELD`). No definition
 * (none served, or not read yet) is not evidence of the column.
 */
function declaresReactionsColumn(definition: unknown): boolean {
  const fields = (definition as { fields?: unknown } | null | undefined)?.fields;
  if (Array.isArray(fields)) return fields.some((f) => (f as { name?: unknown } | null)?.name === 'reactions');
  return !!fields && typeof fields === 'object' && Object.prototype.hasOwnProperty.call(fields, 'reactions');
}

/**
 * Which writes the record feed may offer: its comment and reply composers, the
 * author's Edit and Delete on their own comment (objectui#12268), and its
 * reaction control on either store (objectui#12082).
 *
 * Each is a row of the affordance-to-grant map (`resolveAffordance` in
 * `@object-ui/core`), asked of the object it writes, with that object's schema
 * as the registry serves it: the object's managed-object policy, the server's
 * effective API operation set for it, AND the caller's grant on it. The grant
 * is not a platform default the panel could assume: the `everyone` baseline
 * names neither object, and an application grants them in its own sets, so a
 * member whose sets do not was offered a composer whose post the server
 * refused. With no permission provider mounted every grant reads open, as
 * before.
 *
 * A composer or control whose row is closed is withheld: the panel draws each
 * from its handler's presence (`RecordActivityTimeline`'s
 * `showCommentInput`, the reply input and the reaction picker).
 */
function resolveFeedWriteGates(
  objects: readonly unknown[] | undefined,
  perms: AffordanceGrantPrincipal | null | undefined,
): {
  comment: boolean;
  commentEdit: boolean;
  commentDelete: boolean;
  commentDeleteOwn: boolean;
  reactionAdd: boolean;
  reactionRemove: boolean;
  reactionColumn: boolean;
} {
  const source = (objectName: string) => ({
    objectSchema: ((objects ?? []).find((o) => (o as { name?: unknown } | null)?.name === objectName) ??
      null) as SchemaLike | null,
    objectName,
    perms,
  });
  return {
    comment: resolveAffordance('feedComment', source(COMMENT_OBJECT)).allowed,
    // objectui#12268: the author's Edit and Delete on their own comment, each
    // under its own grant on `sys_comment`.
    commentEdit: resolveAffordance('feedCommentEdit', source(COMMENT_OBJECT)).allowed,
    commentDelete: resolveAffordance('feedCommentDelete', source(COMMENT_OBJECT)).allowed,
    // objectstack#36191: without the delete grant, the author's Delete is the
    // own-comment delete door, asked under the grant the comment was posted under.
    commentDeleteOwn: resolveAffordance('feedCommentDeleteOwn', source(COMMENT_OBJECT)).allowed,
    reactionAdd: resolveAffordance('feedReactionAdd', source(COMMENT_REACTION_OBJECT)).allowed,
    reactionRemove: resolveAffordance('feedReactionRemove', source(COMMENT_REACTION_OBJECT)).allowed,
    reactionColumn: resolveAffordance('feedReactionColumn', source(COMMENT_OBJECT)).allowed,
  };
}

/**
 * How many comment ids one `sys_comment_reaction` read carries in its
 * `comment_id` `$in`. A record's comment read has no page size (it reads the
 * whole thread), so a busy thread is read in pages of this many ids, the pages
 * in parallel. The bound is the URL: the data door's `find` is a GET carrying
 * the filter in its query string, about 45 bytes per UUID-shaped id, so a page
 * of 100 ids is a URL of about 4.6 KB, well under the request-line limits of
 * Node's HTTP server (16 KB for all headers) and of common proxies (8 KB).
 */
const REACTION_READ_COMMENT_IDS = 100;

/**
 * The most pages {@link readEveryPage} reads for one query. A read ends when
 * an answer no longer says `hasMore` or holds no rows; this bound ends it when
 * a server keeps saying `hasMore` on every page (one that ignores `$skip`
 * answers the same page forever). It is far past any discussion a page draws:
 * at the smallest page sizes deployments set, thousands of rows.
 */
const DISCUSSION_READ_MAX_PAGES = 100;

/**
 * Every row of one list read, oldest first: the first answer, then, while an
 * answer says there is more (`hasMore`), the next page.
 *
 * A deployment with a data page size (`OS_DATA_DEFAULT_PAGE_SIZE` /
 * `OS_DATA_MAX_PAGE_SIZE`) answers a read that names no page with its first
 * page and `hasMore`. So the next page is read, each the size the first page
 * was (never over the deployment's maximum) and starting where the rows read
 * so far end. With no page size the first answer is the whole set, read once.
 * The order is `created_at` and then `id`, so rows that share a timestamp keep
 * one order across pages and a page boundary between them neither repeats nor
 * skips a row.
 *
 * A later page that fails (a 5xx, a network failure) or is refused (401 /
 * 403) fails the whole read, as the first page's would: a set missing rows it
 * cannot name is not the set. So does a later page the deployment's row
 * budget (`OS_DATA_QUERY_ROW_BUDGET`) declines, as the record page payload's
 * discussion read does (`readWholeStream` in `@objectstack/rest`): the budget
 * bounds how deep one read walks (`$skip` plus the rows it returns), and the
 * server refuses, never clamps, a page that walks past it. The budget is not
 * served to this client, so the refusal itself locates it: the refused page
 * is asked again with a smaller `$top`, halving between the largest `$top`
 * answered and the smallest refused, which ends the last page at the budget.
 * A thread that ends inside that cut page is read whole; one with rows past
 * it is the server's refusal of the read that would walk there, which the
 * caller records `declined`, never the rows read so far passed off as the
 * thread. Any other later `400` (a reason no retry changes) ends the paging,
 * and the pages read stand; so does reaching {@link DISCUSSION_READ_MAX_PAGES},
 * said once on the console. `onCut` is called when the paging ends in one of
 * these two ways, with rows left unread. A FIRST page the row budget declines
 * rejects too.
 */
async function readEveryPage(
  dataSource: Pick<DataSource<Record<string, unknown>>, 'find'>,
  object: string,
  $filter: Record<string, unknown>,
  onCut?: () => void,
): Promise<Array<Record<string, unknown>>> {
  type Answer = Awaited<ReturnType<typeof dataSource.find>>;
  const query = { $filter, $orderby: { created_at: 'asc' as const, id: 'asc' as const } };
  const first = await dataSource.find(object, query);
  const rows: Array<Record<string, unknown>> = Array.isArray(first?.data) ? [...first.data] : [];
  if (first?.hasMore !== true || rows.length === 0) return rows;
  const pageSize = rows.length;
  const readPage = ($top: number) => dataSource.find(object, { ...query, $top, $skip: rows.length });
  for (let pages = 1; ; pages++) {
    if (pages >= DISCUSSION_READ_MAX_PAGES) {
      console.warn(
        `[record discussion] ${object}: stopped after ${pages} pages (${rows.length} rows) with the server still answering hasMore`,
      );
      onCut?.();
      break;
    }
    let page: Answer;
    try {
      page = await readPage(pageSize);
    } catch (err) {
      const verdict = feedReadVerdictOf(err);
      if (verdict === 'answered') {
        onCut?.();
        break;
      }
      if (verdict !== 'declined') throw err;
      // The row budget refused this page: `$skip + $top` is past it. Find the
      // largest `$top` it answers (`answeredTop`); `refusedTop` is the
      // smallest it refused, and `refusal` that refusal.
      let answeredTop = 0;
      let answered: Answer | undefined;
      let refusedTop = pageSize;
      let refusal: unknown = err;
      while (refusedTop - answeredTop > 1) {
        const $top = Math.floor((answeredTop + refusedTop) / 2);
        let probe: Answer;
        try {
          probe = await readPage($top);
        } catch (probeErr) {
          if (feedReadVerdictOf(probeErr) !== 'declined') throw probeErr;
          refusedTop = $top;
          refusal = probeErr;
          continue;
        }
        answeredTop = $top;
        answered = probe;
        const data = Array.isArray(probe?.data) ? probe.data : [];
        // The thread ends inside this page: nothing past it to walk.
        if (probe?.hasMore !== true || data.length < $top) break;
      }
      // No row of this page fits: the page before said there are rows here,
      // and the read that walks to them is refused.
      if (!answered) throw refusal;
      const data: Array<Record<string, unknown>> = Array.isArray(answered.data) ? answered.data : [];
      rows.push(...data);
      // Rows past the budget: the read that walks there is refused.
      if (answered.hasMore === true && data.length > 0) throw refusal;
      break;
    }
    const data: Array<Record<string, unknown>> = Array.isArray(page?.data) ? page.data : [];
    rows.push(...data);
    if (page?.hasMore !== true || data.length === 0) break;
  }
  return rows;
}

/**
 * The reaction rows of `commentIds`: one `sys_comment_reaction` read per page
 * of {@link REACTION_READ_COMMENT_IDS} ids, never one read per comment, each
 * read paged on `hasMore` ({@link readEveryPage}): a deployment's page size
 * bounds the rows one answer holds, not the reactions a batch of comments has.
 * Rows come oldest first, so each comment's emoji keep the order they were
 * first given in.
 *
 * The pages are one logical read, as the record page payload reads them
 * (`readReactions` in `@objectstack/rest`, which counts every id chunk's rows
 * against the deployment's row budget, `OS_DATA_QUERY_ROW_BUDGET`): the
 * budget bounds the thread's reaction rows together, not each page's. Each
 * page is its own query to the data door, which counts from its own offset 0,
 * so the door judged each page alone. When more than one page answered rows,
 * the door is asked its own rule of the whole walk: a read of the last such
 * page at `$skip` one short of every row read and `$top` 1, which the door
 * refuses, never runs, exactly when the rows together are past the budget
 * (its window, `$skip` plus `$top`, is their count). The budget is not served
 * to this client and is never inferred here: its refusal rejects the read, as
 * a page past it does, and the caller shows the comments without reactions,
 * as the payload's refused `reactions` part does. The row that read answers is
 * not used. A refusal for any other reason (a `400` that is not the budget's)
 * leaves the rows read standing, as a later page's does in
 * {@link readEveryPage}; a failure rejects.
 */
async function readCommentReactionRows(
  dataSource: Pick<DataSource<Record<string, unknown>>, 'find'>,
  commentIds: readonly string[],
): Promise<Array<Record<string, unknown>>> {
  const pages: string[][] = [];
  for (let i = 0; i < commentIds.length; i += REACTION_READ_COMMENT_IDS) {
    pages.push(commentIds.slice(i, i + REACTION_READ_COMMENT_IDS));
  }
  const filters = pages.map((ids) => ({ comment_id: { $in: ids } }));
  const answers = await Promise.all(
    filters.map(($filter) => readEveryPage(dataSource, COMMENT_REACTION_OBJECT, $filter)),
  );
  const rows = answers.flat();
  const answering = answers.map((answer, i) => (answer.length > 0 ? i : -1)).filter((i) => i >= 0);
  if (answering.length > 1) {
    try {
      await dataSource.find(COMMENT_REACTION_OBJECT, {
        $filter: filters[answering[answering.length - 1]],
        $orderby: { created_at: 'asc', id: 'asc' },
        $top: 1,
        $skip: rows.length - 1,
      });
    } catch (err) {
      if (feedReadVerdictOf(err) !== 'answered') throw err;
    }
  }
  return rows;
}

/**
 * A record's whole discussion from `sys_comment` (`thread_id` is the
 * record's `object:id` key), oldest first, as one `{ data }` answer: every
 * comment, including the newest and every thread that starts past the
 * deployment's first page (a surface that opens a thread by its id judges it
 * gone from these rows), read page by page as {@link readEveryPage} says.
 * `cut` when the paging ended before the last comment: a comment missing from
 * such an answer may still exist.
 */
async function readRecordComments(
  dataSource: Pick<DataSource<Record<string, unknown>>, 'find'>,
  threadId: string,
): Promise<{ data: unknown[]; cut: boolean }> {
  let cut = false;
  const data = await readEveryPage(dataSource, COMMENT_OBJECT, { thread_id: threadId }, () => { cut = true; });
  return { data, cut };
}

/**
 * Reaction rows grouped per comment into the `{ emoji: userIds[] }` shape the
 * `sys_comment.reactions` column stores, so both stores reach the screen
 * through one aggregator. `own` keeps the row id of each of `userId`'s own
 * reactions, per comment and emoji: the id a second click deletes.
 */
function groupReactionRows(
  rows: ReadonlyArray<Record<string, unknown>>,
  userId: string,
): { stored: Map<string, Record<string, string[]>>; own: Map<string, Map<string, string>> } {
  const stored = new Map<string, Record<string, string[]>>();
  const own = new Map<string, Map<string, string>>();
  for (const row of rows) {
    const commentId = String(row.comment_id);
    const emoji = String(row.emoji);
    const reactor = String(row.user_id);
    const byEmoji = stored.get(commentId) ?? {};
    (byEmoji[emoji] ??= []).push(reactor);
    stored.set(commentId, byEmoji);
    if (reactor === userId) {
      const mine = own.get(commentId) ?? new Map<string, string>();
      mine.set(emoji, String(row.id));
      own.set(commentId, mine);
    }
  }
  return { stored, own };
}

/** Whether `userId`'s id is among the stored ids of a row's `emoji` reaction. */
function holdsOwnReaction(reactions: readonly Reaction[] | undefined, emoji: string, userId: string): boolean {
  return (reactions ?? []).some((r) => r.emoji === emoji && storedUserIds(r).includes(userId));
}

/**
 * One (comment, emoji)'s reaction-record writes by the signed-in user, run one
 * after another: a click that takes a reaction back needs the id of the row an
 * earlier click is still creating.
 */
interface ReactionRecordQueue {
  tail: Promise<void>;
  /** Writes queued and not yet answered. */
  pending: number;
  /** Whether the newest click on this key showed the signed-in user's reaction. */
  shown: boolean;
}

/** What a page hands the discussion unit. */
export interface RecordDiscussionInput {
  dataSource: any;
  /** The object the record belongs to. */
  objectName: string | undefined;
  /** The record's own id (no composite suffix). */
  recordId: string | undefined;
  /**
   * The object definition's name the record verdicts are asked of:
   * `undefined` until the definition has loaded, and nothing is asked.
   */
  verdictObjectName: string | undefined;
  /**
   * The record whose editors moderate these comments, when it is not the
   * record discussed: an attachment's comments are moderated by whoever may
   * edit the record the file is on (objectstack#46129). `verdictObjectName`
   * then names that record's object. Absent: `recordId`.
   */
  verdictRecordId?: string;
  /** The signed-in user, as the page resolves it (`resolveActionUser`). */
  currentUser: { id: string; name: string; avatar?: string };
  /** The object's `enable.feeds`: off, no comment is posted, replied to or resolved. */
  feedsEnabled: boolean;
  /** The served object definitions the write gates read each object's policy from. */
  objects: readonly unknown[] | undefined;
  t: TranslateFn;
  /** The page's destructive-action confirm, asked before a comment is deleted. */
  confirmHandler: ConfirmationHandler;
  /** The authenticated fetch the comment doors are called through. */
  authFetch: typeof fetch;
  /** The roster a write resolves its text's mentions through. */
  mentionRosterFor: (text: string) => Promise<MentionSuggestion[]>;
  /** Whether a surface showing the comments is open: the record verdicts are asked only then. */
  verdictsWanted: boolean;
  /**
   * The viewer may only read the record (objectstack#46763): the thread is
   * read, and no write of it is handed out.
   */
  readOnly?: boolean;
}

export function useRecordDiscussion({
  dataSource,
  objectName,
  recordId: pureRecordId,
  verdictObjectName,
  verdictRecordId = pureRecordId,
  currentUser,
  feedsEnabled,
  objects,
  t,
  confirmHandler,
  authFetch,
  mentionRosterFor,
  verdictsWanted,
  readOnly = false,
}: RecordDiscussionInput) {
  const perms = usePermissions();
  // Nor in the app's Design mode, where nothing on the page is saved (objectstack#46438).
  const inDesignMode = useDesignModeActive();
  const previewing = usePreviewMode() || inDesignMode;
  const writesWithheld = previewing || readOnly;
  // The discussion rows, stored PER RECORD (objectui#3268): every write,
  // fetched or optimistic, goes into the slice of the record it belongs to,
  // and a mount reads only its current record's slice.
  const [feedItemsByRecord, setFeedItemsByRecord] = useState<Record<string, FeedItem[]>>({});
  // objectstack#36075, #43734 — the names of resolvers and mentioned people
  // this page read by id (`sys_user`), and the ids it asked for, so a re-read
  // of the discussion asks no user twice.
  const peopleNamesRef = useRef<Map<string, string>>(new Map());
  const peopleIdsAskedRef = useRef<Set<string>>(new Set());
  // How the comment read ended (refused, objectui#11195; failed,
  // objectstack#29188), stored under the same per-record key as the rows, so a
  // refusal or a failure on record A never reaches record B's panel.
  const [commentsVerdictByRecord, setCommentsVerdictByRecord] = useState<Record<string, FeedReadVerdict>>({});
  const feedRecordKey = objectName && pureRecordId ? `${objectName}:${pureRecordId}` : null;
  const feedItems = (feedRecordKey ? feedItemsByRecord[feedRecordKey] : undefined) ?? EMPTY_FEED;

  // ── Where a comment's reactions are stored (objectui#12078) ─────────────
  //
  // `records`: one `sys_comment_reaction` row per member, emoji and comment,
  // read in one batched `$in` read and written as the member's own row
  // (COMMENT_REACTION_OBJECT). `column`: the `sys_comment.reactions` JSON
  // column, read off each comment and written back whole — kept ONLY where the
  // deployment has no `sys_comment_reaction` (a framework that predates
  // objectstack-ai/objectstack#22566, such as cloud's v17 pin), so reactions
  // there keep working exactly as before rather than reading empty and failing
  // every write. The object registry answers which, through the shell's one
  // presence reading; per its contract only an earned `absent` changes the
  // path, and every uncertain answer takes the records path. `null` until the
  // registry has answered, and the feed read waits for it: comments and their
  // reactions are read as one answer.
  //
  // A caller whose loaded grants hold no read on the object is not asked about
  // it: the metadata door serves an object's definition only to a caller its
  // read check admits (ADR-0106 as amended by ruling record 6787890900), and
  // the object declares no `schemaReadDelegate`, so that read could only
  // answer absent (a 404 on every record page). It takes the path that answer
  // takes. With no permission provider every grant reads open, as before.
  //
  // Neither answer tells an undeployed object from a refused one: the door
  // answers both as absent, and a caller's grants name neither. What does is
  // `sys_comment`'s own definition, which this caller reads: the release that
  // added `sys_comment_reaction` retired the `reactions` column in the same
  // step (`sys-comment-reactions-column-retired`), so a framework without the
  // object still declares the column, and one with it does not. So the column
  // path is taken only where `sys_comment` declares `reactions`. Anywhere else
  // the object is there and this caller may not read it: `none`, no reaction
  // is read or offered. The column write there answered `400 INVALID_FIELD`
  // on every click, and the caller's own reaction row is refused too.
  const reactionReadRefused = perms.isLoaded && !perms.can(COMMENT_REACTION_OBJECT, 'read');
  // objectstack#41809 — where the provider's object scopes are read, asked in
  // the batched `?names=` presence read (`batch: true`), which a record route
  // asks this name in beside its lookup targets (`appObjectScope.ts`): this
  // joins that request instead of reading the object by name. The read leaves
  // out an absent object and a refused one alike, both absent here, as the
  // by-name read's 404 was. Anywhere else the shell's presence reading answers.
  const { readObjectScope, getTypeStatus } = useMetadata();
  const batchedReaction = !reactionReadRefused && !!readObjectScope && getTypeStatus?.('object') === 'idle';
  const shellReactionPresence = useObjectPresence(reactionReadRefused || batchedReaction ? '' : COMMENT_REACTION_OBJECT);
  const reactionScope = batchedReaction
    ? (readObjectScope as unknown as ReadNamesInOneRequest)({ names: [COMMENT_REACTION_OBJECT], views: false, batch: true })
    : undefined;
  const reactionPresence = reactionScope
    ? {
        settled: reactionScope.settled,
        presence: reactionScope.objects.some((o) => (o as { name?: unknown } | null)?.name === COMMENT_REACTION_OBJECT) ? 'present' : 'absent',
      }
    : shellReactionPresence;
  const reactionObjectUnread =
    reactionReadRefused || (reactionPresence.settled && reactionPresence.presence === 'absent');
  const commentPresence = useObjectPresence(reactionObjectUnread ? COMMENT_OBJECT : '');
  const reactionStore: 'records' | 'column' | 'none' | null = !reactionObjectUnread
    ? reactionPresence.settled
      ? 'records'
      : null
    : !commentPresence.settled
      ? null
      : declaresReactionsColumn(commentPresence.definition)
        ? 'column'
        : 'none';
  /**
   * The signed-in user's own reaction rows, per comment (`[thread, comment]`)
   * and emoji: the row id a click that takes the reaction back deletes. Filled
   * by the read, and by each create and delete as it answers.
   */
  const ownReactionRowsRef = useRef(new Map<string, Map<string, string>>());
  /**
   * The comments the newest answered read of each record held, and that read's
   * number: one a later read no longer holds was removed on the server
   * (objectstack#45464). One this page posted and no read has held yet stays.
   */
  const readCommentIdsRef = useRef(new Map<string, { run: number; ids: ReadonlySet<string> }>());
  const commentsRunRef = useRef(0);

  /**
   * Read this record's comments into its slice: from `served` (the page
   * payload's discussion, comments and reaction rows in one answer) when the
   * host has one, else straight from `sys_comment`. The request is issued
   * when this is called, so the host decides the order of its reads. Settles
   * once the rows and the read's verdict are recorded; it never rejects (a
   * refused or failed read is the verdict, not an error). `null` with no data
   * source or no record: nothing to read.
   */
  const readComments = (served: Promise<RecordPageComments> | null): Promise<void> | null => {
    if (!dataSource || !objectName || !pureRecordId) return null;
    const threadId = `${objectName}:${pureRecordId}`;
    const run = ++commentsRunRef.current;
    // An answered read clears a refusal or a failure, so a grant the member
    // receives, or a server that recovered, shows on the next read. Returning
    // `prev` for an unchanged verdict keeps the map's identity when nothing
    // moved.
    const recordVerdict = (verdict: FeedReadVerdict) => {
      setCommentsVerdictByRecord(prev =>
        (prev[threadId] ?? 'answered') === verdict ? prev : { ...prev, [threadId]: verdict });
    };

    // M10.10: Fetch persisted comments from sys_comment. Field names
    // are snake_case to match the object's schema (`sys_comment` in
    // `@objectstack/plugin-audit`): thread_id, author_id, author_name,
    // author_avatar_url, body, parent_id, is_edited, edited_at, created_at,
    // updated_at — and `reactions` (JSON string) only on the `column` store
    // below, a framework that predates `sys_comment_reaction`.
    //
    // Either store reaches the screen as `{ emoji: string[] }` (one array of
    // user-ids per emoji). The aggregator below counts entries and flags the
    // currently-signed-in user, and keeps each emoji's stored ids as
    // `userIds`: a reaction click changes only the clicker's own id
    // (objectui#11019).
    const toReactions = (stored: Record<string, string[]> | undefined): FeedItem['reactions'] => {
      if (!stored) return undefined;
      return Object.entries(stored).map(([emoji, ids]) => {
        const userIds = Array.isArray(ids) ? ids : [];
        return { emoji, count: userIds.length, reacted: userIds.includes(currentUser.id), userIds };
      });
    };
    // The `column` store: the JSON in `sys_comment.reactions`.
    const parseReactions = (raw: unknown): FeedItem['reactions'] => {
      if (!raw) return undefined;
      let parsed: Record<string, string[]> | undefined;
      if (typeof raw === 'string') {
        try { parsed = JSON.parse(raw); } catch { return undefined; }
      } else if (typeof raw === 'object') {
        parsed = raw as Record<string, string[]>;
      }
      return toReactions(parsed);
    };

    const commentsRead: Promise<{ data?: any[]; reactionRows?: Array<Record<string, unknown>> | null }> =
      served ?? readRecordComments(dataSource, threadId);
    return commentsRead
      .then(async (res: any) => {
        recordVerdict('answered');
        const last = readCommentIdsRef.current.get(threadId);
        if (!last || last.run < run) {
          const ids = new Set<string>((res?.data ?? []).map((c: { id: unknown }) => String(c.id)));
          // An answer that ended early removes nothing.
          if (res?.cut) last?.ids.forEach((id) => ids.add(id));
          readCommentIdsRef.current.set(threadId, { run, ids });
          const removed = new Set(Array.from(last?.ids ?? []).filter((id) => !ids.has(id)));
          if (removed.size > 0) {
            setFeedItemsByRecord(prev => ({
              ...prev,
              [threadId]: (prev[threadId] ?? EMPTY_FEED).filter((item) => item.type !== 'comment' || !removed.has(String(item.id))),
            }));
          }
        }
        if (!res?.data?.length) return;
        // The `records` store (objectui#12078): ONE batched read of the
        // comments' reaction rows (split past REACTION_READ_COMMENT_IDS ids,
        // each read paged on `hasMore`), never one read per comment, grouped here into the column's
        // shape. The column is not read on this path: a reaction stored only
        // there is not shown (the maintainer ruled no migration of it,
        // objectstack-ai/objectstack#22505). A failed reaction read does not
        // take the comments down with it; they show without reactions.
        let records: ReturnType<typeof groupReactionRows> | null = null;
        if (reactionStore === 'records') {
          const commentIds: string[] = res.data.map((c: { id: unknown }) => String(c.id));
          try {
            // From the payload, the reactions of these very comments; a
            // refused reaction read there is `null`, as a failed one here.
            const rows = served
              ? res.reactionRows
              : await readCommentReactionRows(dataSource, commentIds);
            records = rows ? groupReactionRows(rows, currentUser.id) : null;
          } catch {
            records = null;
          }
          if (records) {
            for (const commentId of commentIds) {
              ownReactionRowsRef.current.set(
                JSON.stringify([threadId, commentId]),
                records.own.get(commentId) ?? new Map<string, string>(),
              );
            }
          }
        }
        // objectui#12144: each comment's reply count is its children in the
        // rows this read returned. `sys_comment` stores no count: its object
        // definition says to count `parent_id` children at read time. With
        // threading on, the timeline shows a comment's replies only under a
        // `replyCount` above zero, so without this a stored reply was shown
        // nowhere. Counted the way the timeline groups replies: by the row's
        // `parent_id`, when it has one. A reply whose parent is not among
        // these rows counts toward no item here.
        const replyCounts = new Map<unknown, number>();
        for (const c of res.data as Array<{ parent_id?: unknown }>) {
          if (c.parent_id) replyCounts.set(c.parent_id, (replyCounts.get(c.parent_id) ?? 0) + 1);
        }
        // objectstack#36075 — a resolver this page can name: the viewer, or an
        // author of this discussion (their stored `author_name`).
        const namesById = new Map<string, string>();
        for (const c of res.data as Array<{ author_id?: unknown; author_name?: unknown }>) {
          if (c.author_id != null && typeof c.author_name === 'string' && c.author_name !== '') {
            namesById.set(String(c.author_id), c.author_name);
          }
        }
        if (currentUser.id && currentUser.name) namesById.set(String(currentUser.id), currentUser.name);
        for (const [id, name] of peopleNamesRef.current) if (!namesById.has(id)) namesById.set(id, name);
        const mentionIdsByComment = new Map<string, string[]>(
          (res.data as Array<{ id?: unknown; mentions?: unknown }>).map((c) => [String(c.id), rowMentionIds(c.mentions)]),
        );
        const mapped: FeedItem[] = res.data.map((c: any) => ({
          id: c.id,
          type: 'comment' as const,
          actor: c.author_name ?? t('detail.unknownUser', { defaultValue: 'Unknown' }),
          actorAvatarUrl: c.author_avatar_url ?? undefined,
          body: c.body ?? '',
          createdAt: c.created_at,
          updatedAt: c.updated_at,
          parentId: c.parent_id ?? undefined,
          replyCount: replyCounts.get(c.id),
          // objectui#12268: a comment its author edited reads as edited, from
          // the row's own `is_edited`; and the viewer's own comment offers its
          // author's Edit and Delete. Whose it is, is the one rule
          // `CommentThread` gates on (`isCommentAuthor`), asked here so the
          // feed never derives it.
          edited: c.is_edited === true,
          authoredByViewer: isCommentAuthor(c.author_id, currentUser.id),
          // objectstack#36075 — the thread's resolution (#36071) and whether
          // the row mentions the viewer (「只看我参与的」).
          ...commentResolutionOf(c, namesById),
          mentionsViewer: rowMentionsUser(c.mentions, currentUser.id),
          mentions: namedMentions(mentionIdsByComment.get(String(c.id)) ?? [], namesById),
          reactions:
            reactionStore === 'records'
              ? toReactions(records?.stored.get(String(c.id)))
              : reactionStore === 'column'
                ? parseReactions(c.reactions)
                : undefined,
        }));
        // Into THIS record's slice — `threadId` is the key the effect closed
        // over, so a response that arrives after the user navigated away
        // updates the record it was fetched for, never the one on screen.
        setFeedItemsByRecord(prev => ({
          ...prev,
          [threadId]: mergeFeedRows(prev[threadId] ?? EMPTY_FEED, mapped),
        }));
        // objectstack#36075, #43734 — a resolver or a mentioned person the page
        // cannot name (neither the viewer nor an author here) is read by id:
        // ONE `sys_user` read of exactly those ids, after the discussion is
        // drawn, so it never waits on it. A refused or failed read leaves the
        // mark at 「已解决」 and a mention its first word highlighted.
        const unnamedPeople = Array.from(new Set([
          ...mapped
            .filter((item) => item.resolved === true && !item.resolvedByName && item.resolvedById != null)
            .map((item) => String(item.resolvedById)),
          ...[...mentionIdsByComment.values()].flat().filter((id) => !namesById.has(id)),
        ])).filter((id) => !peopleIdsAskedRef.current.has(id));
        if (unnamedPeople.length > 0) {
          for (const id of unnamedPeople) peopleIdsAskedRef.current.add(id);
          void Promise.resolve(dataSource.find('sys_user', {
            $filter: { id: { $in: unnamedPeople } },
            $top: unnamedPeople.length,
            $select: ['id', 'name'],
          }))
            .then((usersRes: any) => {
              const users: any[] = Array.isArray(usersRes) ? usersRes : usersRes?.data || [];
              const names = new Map<string, string>();
              for (const u of users) {
                if (u?.id != null && typeof u.name === 'string' && u.name !== '') names.set(String(u.id), u.name);
              }
              for (const [id, name] of names) peopleNamesRef.current.set(id, name);
              if (names.size === 0) return;
              setFeedItemsByRecord(prev => {
                const held = prev[threadId];
                if (!held) return prev;
                let named = false;
                const next = held.map((item) => {
                  const name = item.resolved === true && !item.resolvedByName && item.resolvedById != null
                    ? names.get(String(item.resolvedById))
                    : undefined;
                  const mentioned = namedMentions(mentionIdsByComment.get(String(item.id)) ?? [], names);
                  if (!name && mentioned.length === 0) return item;
                  named = true;
                  return {
                    ...item,
                    ...(name ? { resolvedByName: name } : {}),
                    ...(mentioned.length > 0 ? { mentions: [...(item.mentions ?? []), ...mentioned] } : {}),
                  };
                });
                return named ? { ...prev, [threadId]: next } : prev;
              });
            })
            .catch(() => undefined);
        }
      })
      // A refused comment read is the same panel's other half (objectui#11195):
      // the panel says the member may not see the comments, instead of "No
      // comments yet". A failed one (5xx, network) says the comments could not
      // be loaded, with a Retry (objectstack#29188); a declined one (the row
      // budget) says so too, with no Retry.
      .catch((err: unknown) => { recordVerdict(feedReadVerdictOf(err)); });
  };

  /**
   * Merge rows the host read itself (the record page's `sys_activity` rows)
   * into a record's slice, by id and oldest first, as the comment read merges.
   * Written under `threadId`, the record the rows were read for.
   */
  const mergeRows = useCallback((threadId: string, rows: readonly FeedItem[]) => {
    setFeedItemsByRecord(prev => ({
      ...prev,
      [threadId]: mergeFeedRows(prev[threadId] ?? EMPTY_FEED, rows),
    }));
  }, []);

  /**
   * Note: comment-mention → notification fan-out lives on the server
   * (`@objectstack/plugin-audit` registers a `sys_comment` afterInsert hook
   * that parses the `mentions` JSON and calls `messaging.emit('collab.mention')`
   * — ADR-0030 single ingress — which materializes one `sys_inbox_message` per
   * recipient that the bell then reads). The client's only job is to ensure
   * `sys_comment.mentions` carries the real id list (see handleAddComment
   * /handleAddReply below). Deployments without the messaging pipeline will not
   * deliver bell notifications, which is the expected degradation.
   */

  /**
   * The feed's writes this caller may be offered, read from the
   * affordance-to-grant map (objectui#12082; `resolveFeedWriteGates` above).
   * Booleans, so the handlers below key on what they read, not on an object.
   */
  const feedGates = resolveFeedWriteGates(objects, perms);
  const reactionRemoveGranted = feedGates.reactionRemove;

  /**
   * A comment is on the panel only once the server has it (objectui#10899,
   * maintainer ruling on cloud#2431: a failed comment write is never rendered
   * as sent).
   *
   * Both writers used to append an OPTIMISTIC row, then fire the `create` and
   * swallow its rejection. On a tenant with no `sys_comment` the write answered
   * 404 while the panel showed the comment and 「讨论 (1)」 — and the comment was
   * gone on reload, with nothing ever saying it had not been saved. Now the row
   * is appended after the `create` resolves; while it is in flight the composer
   * shows its own submitting state. A rejected write raises a localized error
   * and REJECTS back to the composer, which keeps the draft
   * (`RecordActivityTimeline` / `ThreadedReplies` treat a rejection as "not
   * written"), so the user can retry without retyping.
   *
   * The row keeps its client-minted id — the same id the `create` persists — so
   * the next re-read merges the stored copy onto it by id, and it still goes
   * into the slice of the record it was written ON (objectui#3268).
   */
  const commentWriteFailed = useCallback(
    (err: unknown): Error => {
      toast.error(
        t('detail.commentFailed', {
          defaultValue: 'Your comment was not posted. Nothing was saved — please try again.',
        }),
      );
      return err instanceof Error ? err : new Error(String(err));
    },
    [t],
  );

  /**
   * Say in one sentence who a comment write's mentions will not reach (ruling A
   * on objectstack#27703). The server withholds the notification of a mentioned
   * user the mention gate refuses and answers their ids to the author's own
   * write as `withheldMentions`; without this the author believes they were
   * told. The ids map to names through the picker's suggestions, the list the
   * write's own `mentions` were extracted from. No reason is given: the
   * disclosure is one bit per user the author named.
   */
  const tellMentionsWithheld = useCallback(
    (ids: string[], suggestions: ReadonlyArray<{ id: string; label: string }>) => {
      const names = ids.map(id => suggestions.find(s => s.id === id)?.label || id);
      toast.warning(
        t('detail.mentionsWithheld', {
          defaultValue: '{{names}} will not be notified of this comment.',
          names: names.join(t('validation.formInvalidJoiner', { defaultValue: ', ' })),
        }),
      );
    },
    [t],
  );

  const handleAddComment = useCallback(
    async (text: string) => {
      if (!dataSource || !feedRecordKey) {
        throw commentWriteFailed(new Error('No data source to write sys_comment through'));
      }
      const newItem: FeedItem = {
        id: crypto.randomUUID(),
        type: 'comment',
        actor: currentUser.name,
        actorAvatarUrl: 'avatar' in currentUser ? (currentUser as any).avatar : undefined,
        body: text,
        createdAt: new Date().toISOString(),
        // Written under the viewer's own id (the server stamps the session's),
        // asked through the same rule as a read row (objectui#12268).
        authoredByViewer: isCommentAuthor(currentUser.id, currentUser.id),
      };
      // Persist to backend (M10.10: snake_case fields per sys_comment schema)
      const threadId = `${objectName}:${pureRecordId}`;
      const roster = await mentionRosterFor(text);
      const mentionIds = extractMentions(text, roster);
      let stored: unknown;
      try {
        stored = await dataSource.create('sys_comment', {
          id: newItem.id,
          thread_id: threadId,
          author_id: currentUser.id,
          author_name: currentUser.name,
          author_avatar_url: 'avatar' in currentUser ? (currentUser as any).avatar : undefined,
          body: text,
          mentions: JSON.stringify(mentionIds),
          created_at: newItem.createdAt,
        }, { onMentionsWithheld: (ids: string[]) => tellMentionsWithheld(ids, roster) });
      } catch (err) {
        throw commentWriteFailed(err);
      }
      // objectstack#36075 — a new thread is unresolved (the platform says so,
      // #36071): resolvable at once where the stored row, or any comment of
      // this discussion, shows the deployment stores resolution.
      const key = feedRecordKey;
      const storesResolution =
        (!!stored && typeof stored === 'object' && Object.prototype.hasOwnProperty.call(stored, 'is_resolved'))
        || (feedItemsByRecord[key] ?? EMPTY_FEED).some(item => typeof item.resolved === 'boolean');
      if (storesResolution) newItem.resolved = false;
      setFeedItemsByRecord(prev => ({
        ...prev,
        [key]: [...(prev[key] ?? EMPTY_FEED), newItem],
      }));
    },
    [currentUser, dataSource, objectName, pureRecordId, feedRecordKey, feedItemsByRecord, mentionRosterFor, commentWriteFailed, tellMentionsWithheld],
  );

  const handleAddReply = useCallback(
    async (parentId: string | number, text: string) => {
      if (!dataSource || !feedRecordKey) {
        throw commentWriteFailed(new Error('No data source to write sys_comment through'));
      }
      const newItem: FeedItem = {
        id: crypto.randomUUID(),
        type: 'comment',
        actor: currentUser.name,
        actorAvatarUrl: 'avatar' in currentUser ? (currentUser as any).avatar : undefined,
        body: text,
        createdAt: new Date().toISOString(),
        parentId,
        authoredByViewer: isCommentAuthor(currentUser.id, currentUser.id),
      };
      const threadId = `${objectName}:${pureRecordId}`;
      const roster = await mentionRosterFor(text);
      const mentionIds = extractMentions(text, roster);
      try {
        await dataSource.create('sys_comment', {
          id: newItem.id,
          thread_id: threadId,
          author_id: currentUser.id,
          author_name: currentUser.name,
          author_avatar_url: 'avatar' in currentUser ? (currentUser as any).avatar : undefined,
          body: text,
          mentions: JSON.stringify(mentionIds),
          created_at: newItem.createdAt,
          parent_id: parentId,
        }, { onMentionsWithheld: (ids: string[]) => tellMentionsWithheld(ids, roster) });
      } catch (err) {
        throw commentWriteFailed(err);
      }
      // Same record-scoped write as `handleAddComment` — the reply and the
      // parent's bumped `replyCount` both belong to THIS record's slice
      // (objectui#3268), and both land only once the reply is stored.
      const key = feedRecordKey;
      setFeedItemsByRecord(prev => {
        const updated = [...(prev[key] ?? EMPTY_FEED), newItem];
        // objectstack#36071 — a reply into a resolved thread reopens it (the
        // platform does so on the stored row); the panel shows it reopened.
        const rootId = threadRootIdOf(updated, parentId);
        return {
          ...prev,
          [key]: updated.map(item => {
            let next = item.id === parentId
              ? { ...item, replyCount: (item.replyCount ?? 0) + 1 }
              : item;
            if (next.id === rootId && next.resolved === true) {
              next = { ...next, resolved: false, resolvedById: undefined, resolvedByName: undefined, resolvedAt: undefined };
            }
            return next;
          }),
        };
      });
    },
    [currentUser, dataSource, objectName, pureRecordId, feedRecordKey, mentionRosterFor, commentWriteFailed, tellMentionsWithheld],
  );

  /**
   * The author's Edit on their own comment or reply (objectui#12268).
   *
   * The panel offers it on a `comment` row the read marked `authoredByViewer`,
   * and only while the caller holds the update grant on `sys_comment`
   * (`feedGates.commentEdit`). The server's rule stays the authority: the
   * platform's comment access hooks let the author, or a user who may edit the
   * parent record, update a comment, and refuse anyone else.
   *
   * Same shape as the composers above (objectui#10899): the row's text changes
   * only after the server has stored it. A refused write raises a localized
   * error and REJECTS back to the editor, which keeps the draft, and the row
   * keeps its old text.
   *
   * The write sends the new text and nothing that marks the comment edited:
   * the platform stamps `is_edited` and `edited_at` itself when the body
   * changes, and both fields are read-only to the client (ruling A on
   * objectstack-ai/objectstack#23124). The row reads as edited from the
   * stored record the update answers with, the same field the next read
   * shows it from, so the mark never says what the row does not. `mentions`
   * is rewritten from the new text, so the row's id list stays the text's.
   */
  const handleEditComment = useCallback(
    async (itemId: string | number, text: string) => {
      const editFailed = (err: unknown): Error => {
        toast.error(
          t('detail.commentEditFailed', {
            defaultValue: 'Your edit was not saved. The comment keeps its previous text.',
          }),
        );
        return err instanceof Error ? err : new Error(String(err));
      };
      if (!dataSource || !feedRecordKey) {
        throw editFailed(new Error('No data source to write sys_comment through'));
      }
      const key = feedRecordKey;
      // A `sys_comment` id only: any other row is refused without a write, as
      // the reaction handler refuses one (objectui#11035).
      const row = (feedItemsByRecord[key] ?? EMPTY_FEED).find(item => item.id === itemId);
      if (!row || row.type !== 'comment') return;
      let stored: { is_edited?: unknown } | null | undefined;
      const roster = await mentionRosterFor(text);
      try {
        stored = await dataSource.update(COMMENT_OBJECT, String(itemId), {
          body: text,
          mentions: JSON.stringify(extractMentions(text, roster)),
        }, { onMentionsWithheld: (ids: string[]) => tellMentionsWithheld(ids, roster) });
      } catch (err) {
        throw editFailed(err);
      }
      const edited = stored?.is_edited === true;
      setFeedItemsByRecord(prev => ({
        ...prev,
        [key]: (prev[key] ?? EMPTY_FEED).map(item =>
          item.id === itemId ? { ...item, body: text, edited } : item,
        ),
      }));
    },
    [dataSource, feedRecordKey, feedItemsByRecord, mentionRosterFor, t, tellMentionsWithheld],
  );

  /**
   * The author's Delete on their own comment or reply (objectui#12268), offered
   * on the same rows under the delete grant (`feedGates.commentDelete`), and,
   * for a viewer without it, under the comment grant through the own-comment
   * delete door (`feedGates.commentDeleteOwn`, objectstack#36191): that door
   * removes the viewer's own comment alone and keeps one others replied under,
   * so the panel offers it on exactly those rows (`ownCommentDeletesOnly`).
   * With the grant, the data door's delete is used as before, a moderator's
   * delete of another member's comment included.
   *
   * It asks first, through the console's ordinary destructive-action confirm:
   * this page's own `confirmHandler`, the `ActionConfirmDialog` the record's
   * Delete opens, painted destructive. A cancel settles `false` and nothing is
   * sent. The row leaves the panel only once the server has deleted it, with a
   * "Comment deleted" toast (objectstack#36070); a refused delete raises a localized error and leaves the row where it was.
   * A deleted reply takes one off its parent's `replyCount`, the count
   * `handleAddReply` adds one to.
   */
  const handleDeleteComment = useCallback(
    async (itemId: string | number) => {
      if (!dataSource || !feedRecordKey) return;
      const key = feedRecordKey;
      const row = (feedItemsByRecord[key] ?? EMPTY_FEED).find(item => item.id === itemId);
      if (!row || row.type !== 'comment') return;
      const confirmed = await confirmHandler(
        t('detail.deleteCommentConfirm', {
          defaultValue: 'Are you sure you want to delete this comment?',
        }),
        {
          title: t('detail.deleteComment', { defaultValue: 'Delete comment' }),
          confirmText: t('objectActions.deleteConfirmButton', { defaultValue: 'Delete' }),
          destructive: true,
        },
      );
      if (!confirmed) return;
      try {
        if (feedGates.commentDelete) {
          if ((await dataSource.delete(COMMENT_OBJECT, String(itemId))) === false) {
            throw new Error('The comment was not deleted.');
          }
        } else {
          const res = await authFetch(
            `${import.meta.env.VITE_SERVER_URL || ''}${COMMENT_DOOR_PATH}/${encodeURIComponent(String(itemId))}`,
            { method: 'DELETE', credentials: 'include' },
          );
          if (!res.ok) throw new Error(`The comment was not deleted (HTTP ${res.status}).`);
          // objectstack#36423 — the own-comment door is not the data source,
          // so no mutation event carries this delete: announce it, for a
          // reader that counts this record's threads (a board card's footer).
          notifyDataChanged({ objectName: COMMENT_OBJECT, recordId: String(itemId) });
        }
      } catch (err) {
        toast.error(
          t('detail.commentDeleteFailed', {
            defaultValue: 'The comment was not deleted. Please try again.',
          }),
        );
        throw err instanceof Error ? err : new Error(String(err));
      }
      const parentId = row.parentId;
      setFeedItemsByRecord(prev => ({
        ...prev,
        [key]: (prev[key] ?? EMPTY_FEED)
          .filter(item => item.id !== itemId)
          .map(item =>
            parentId != null && item.id === parentId
              ? { ...item, replyCount: Math.max(0, (item.replyCount ?? 0) - 1) }
              : item,
          ),
      }));
      // The row is gone; say so, so the reader knows the delete went through
      // and the comment did not just scroll away (objectstack#36070).
      toast.success(t('detail.commentDeleted', { defaultValue: 'Comment deleted' }));
    },
    [dataSource, feedRecordKey, feedItemsByRecord, confirmHandler, t, feedGates.commentDelete, authFetch],
  );

  /**
   * Resolve or reopen a thread (objectstack#36071, #36075 item 7), by its
   * top-level comment, through the platform's resolution door
   * (`PUT /api/v1/comments/:id/resolution` with `{ resolved }`,
   * objectstack#36186). The door admits whoever can read the thread and may
   * post a comment on it (maintainer ruling record 7063285032: the same gate
   * as posting) and writes `is_resolved` alone, so a
   * rank-and-file member resolves a colleague's thread too: on the data door
   * the platform's row floor refuses their update of a row they did not
   * create. The platform stamps who and when; the row changes only once the
   * server has stored it, from the stored resolution the door answers with,
   * and a refused write raises a localized error and leaves the thread as it
   * was.
   */
  const handleResolveComment = useCallback(
    async (itemId: string | number, resolved: boolean) => {
      if (!dataSource || !feedRecordKey) return;
      const key = feedRecordKey;
      const row = (feedItemsByRecord[key] ?? EMPTY_FEED).find(item => item.id === itemId);
      if (!row || row.type !== 'comment' || row.parentId != null) return;
      let stored: Record<string, unknown> | null | undefined;
      try {
        const res = await authFetch(
          `${import.meta.env.VITE_SERVER_URL || ''}${COMMENT_DOOR_PATH}/${encodeURIComponent(String(itemId))}/resolution`,
          {
            method: 'PUT',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ resolved }),
          },
        );
        if (!res.ok) throw new Error(`The thread was not updated (HTTP ${res.status}).`);
        // objectstack#36423 — the resolution door is not the data source
        // either (see the own-comment delete): announce the stored write.
        notifyDataChanged({ objectName: COMMENT_OBJECT, recordId: String(itemId) });
        const envelope = (await res.json().catch(() => null)) as { data?: unknown } | null;
        stored = envelope && typeof envelope.data === 'object' ? (envelope.data as Record<string, unknown> | null) : null;
      } catch (err) {
        toast.error(
          t('detail.commentResolveFailed', { defaultValue: 'The thread was not updated. Please try again.' }),
        );
        throw err instanceof Error ? err : new Error(String(err));
      }
      // The stored row's word where it answers with one; the viewer resolved it.
      const names = new Map<string, string>();
      if (currentUser.id && currentUser.name) names.set(String(currentUser.id), currentUser.name);
      const fromStored =
        stored && typeof stored === 'object' && Object.prototype.hasOwnProperty.call(stored, 'is_resolved')
          ? commentResolutionOf({ ...stored, parent_id: null }, names)
          : null;
      const next: Pick<FeedItem, 'resolved' | 'resolvedById' | 'resolvedByName' | 'resolvedAt'> = fromStored
        ?? (resolved
          ? {
              resolved: true,
              resolvedById: currentUser.id ? String(currentUser.id) : undefined,
              resolvedByName: currentUser.name || undefined,
              resolvedAt: new Date().toISOString(),
            }
          : { resolved: false });
      setFeedItemsByRecord(prev => ({
        ...prev,
        [key]: (prev[key] ?? EMPTY_FEED).map(item =>
          item.id === itemId
            ? { ...item, resolved: next.resolved, resolvedById: next.resolvedById, resolvedByName: next.resolvedByName, resolvedAt: next.resolvedAt }
            : item,
        ),
      }));
    },
    [currentUser, dataSource, feedRecordKey, feedItemsByRecord, t, authFetch],
  );

  // objectstack#36075 item 6 — may the viewer edit and delete OTHER people's
  // comments here? The server admits a comment's author, or a caller whose
  // by-id update of the record is admitted (`comment-access-hooks.ts`,
  // "Parent EDIT"): the explain engine's record verdict for `update`, the
  // question `recordWriteAllowed` asks. Asked three-state and offered only on
  // a definite allow: failing open here would offer every member a delete of
  // their colleagues' words that the server refuses. The page's own edit
  // gates (approval lock, `userActions.edit`, its predicates) are not the
  // server's comment rule, so they do not join. Asked once the panel is open:
  // where `userActions.edit: false` keeps the page from asking it, opening the
  // record still sends no explain for it (objectui#13045); elsewhere the page's
  // own question answers this one from the same cache.
  const moderatesComments = useRecordVerdict(
    verdictObjectName,
    verdictRecordId,
    'update',
    verdictsWanted,
  ) === true;

  // objectstack#36075 — may the viewer update a comment they did NOT write?
  // The platform's row floor (`owner_only_writes`) lets a rank-and-file member
  // update only the rows they created, and it runs before the comment rules
  // (the parent-editor rule above), so a member's Edit of a colleague's
  // comment is refused; ✓ goes through the resolution door instead
  // (objectstack#36186) and does not ask this. The explain engine answers the
  // floor: ONE probe, `update` of the first top-level comment here the viewer
  // did not write; the floor answers the same for every such row. Edit on
  // others' rows is offered only on its definite allow (pending, a refusal, an error, no explain service,
  // or a stale answer offer them on the viewer's own rows alone). Asked when
  // the reader first reaches into the open panel (pointer or focus), so
  // opening the record, and opening the panel, still read nothing more
  // (objectstack#28470, objectui#13045).
  const [commentsEngagedFor, setCommentsEngagedFor] = useState<string | null>(null);
  const engageComments = useCallback(() => {
    if (feedRecordKey) setCommentsEngagedFor((prev) => (prev === feedRecordKey ? prev : feedRecordKey));
  }, [feedRecordKey]);
  const commentsEngaged = feedRecordKey != null && commentsEngagedFor === feedRecordKey;
  const foreignRootCommentId = useMemo(() => {
    const root = feedItems.find(
      (item) => item.type === 'comment' && item.parentId == null && item.authoredByViewer !== true,
    );
    return root ? String(root.id) : undefined;
  }, [feedItems]);
  const updatesOthersComments = useRecordVerdict(
    COMMENT_OBJECT,
    foreignRootCommentId,
    'update',
    verdictsWanted && commentsEngaged && foreignRootCommentId != null,
  ) === true;

  /**
   * A reaction click shows at once and is stored in the background, and a
   * reaction whose write fails does not stay shown as applied (objectui#10899,
   * the same family as the comment writers above).
   *
   * The toggle is computed HERE, in the handler, from the row on screen, and
   * the write is issued here too. It used to be issued from inside the state
   * updater, which React may call twice (StrictMode does in development, so
   * one click sent two `update`s; the StrictMode row of
   * `RecordDetailView.reactionWriteFailure-10899.test.tsx` pins one), and to
   * end in `.catch(() => {})`, so a refused write left the reaction on screen
   * as applied, with no message, until a reload.
   *
   * Each write stores the row's WHOLE reaction set as of its click, so after
   * several quick clicks the server holds the set of the newest write it
   * accepted. The rollback follows that: every click records the set it
   * showed, and once a write is refused the row shows the newest recorded set
   * whose write was not refused. A refused click is therefore taken back only
   * when no later click, whose write carries it too, can still store it. Two
   * simpler rollbacks each break a real case: undoing one click at a time (the
   * inverse toggle) takes back a reaction a later write did store, and
   * restoring the pre-click set only while the row is unchanged leaves the
   * first of two refused clicks on screen. The rollback is also skipped when
   * the row no longer shows what this ledger put there, because a re-read
   * replaced it and the server copy is the truth.
   *
   * The error is raised only when a rollback takes back something the user
   * sees; a refused write whose click a later write stored lost nothing.
   *
   * The set a write stores is the row's stored ids as the read kept them, with
   * only the clicker's id added or taken out of the clicked emoji
   * (`toggleOwnReaction`, objectui#11019), so every other user's reaction is
   * written back as it was read. Two people reacting at the same moment still
   * means the later write wins.
   *
   * All of the above is the `column` store, which runs only where the
   * deployment has no `sys_comment_reaction`. On the `records` store
   * (objectui#12078) a click writes nothing but the clicker's own row: it
   * creates that row, or removes it through the unreact door, so no write can replace another member's
   * reaction and two members reacting at once both stay stored. The writes of
   * one comment and emoji run one after another (a take-back removes the row an
   * earlier click is still creating). Once the last of them answers, the row
   * must show the clicker's reaction exactly when the server holds their row;
   * if it does not, a write was refused, and the clicker's own id on that emoji
   * is put back as stored and the same error is raised. As on the column store,
   * that is skipped when a re-read already replaced what the click showed.
   */
  const reactionLedgersRef = useRef(new Map<string, ReactionLedger>());
  const reactionQueuesRef = useRef(new Map<string, ReactionRecordQueue>());

  const handleToggleReaction = useCallback(
    (itemId: string | number, emoji: string) => {
      // No data source to store through, or no record: not a write failure.
      if (!dataSource || !feedRecordKey) return;
      // Reactions are toggled from the panel of the record on screen, so they
      // apply to that record's slice only (objectui#3268) — an id collision
      // with a row cached for another record cannot reach across.
      const key = feedRecordKey;
      const row = (feedItemsByRecord[key] ?? EMPTY_FEED).find(item => item.id === itemId);
      // Only a `sys_comment` row carries reactions, and those are the feed's
      // `comment` rows. The panel offers the control on comment rows only;
      // this refuses any other id without a write, so a `sys_activity` id can
      // never key a `sys_comment` update or a reaction row (objectui#11035).
      if (!row || row.type !== 'comment') return;

      if (reactionStore === 'records') {
        const userId = currentUser.id;
        const want = !holdsOwnReaction(row.reactions, emoji, userId);
        // The control is offered on the add row (`feedReactionAdd`, where it is
        // handed over below); taking a reaction back is the removal of the
        // caller's own row through the unreact door, its own row of the map
        // (`feedReactionRemove`, which reads no `delete` grant). A click that
        // would take back with that row closed writes nothing and shows
        // nothing changed, rather than showing a take-back the server then
        // refuses (objectui#12082).
        if (!want && !reactionRemoveGranted) return;
        const commentKey = JSON.stringify([key, String(itemId)]);
        const writeKey = JSON.stringify([key, String(itemId), emoji]);
        const ownRows = () => {
          let mine = ownReactionRowsRef.current.get(commentKey);
          if (!mine) {
            mine = new Map<string, string>();
            ownReactionRowsRef.current.set(commentKey, mine);
          }
          return mine;
        };
        const shown = toggleOwnReaction(row.reactions, emoji, userId);
        setFeedItemsByRecord(prev => ({
          ...prev,
          [key]: (prev[key] ?? EMPTY_FEED).map(item => (item.id === itemId ? { ...item, reactions: shown } : item)),
        }));

        let queue = reactionQueuesRef.current.get(writeKey);
        if (!queue) {
          queue = { tail: Promise.resolve(), pending: 0, shown: want };
          reactionQueuesRef.current.set(writeKey, queue);
        }
        const q = queue;
        q.pending += 1;
        q.shown = want;
        // Each write decides when its turn comes, from the row the server
        // holds by then: a click whose wish is already stored writes nothing.
        const write = async () => {
          const rowId = ownRows().get(emoji);
          if (want && rowId === undefined) {
            const created: { id?: unknown } | undefined = await dataSource.create(COMMENT_REACTION_OBJECT, {
              comment_id: String(itemId),
              emoji,
            });
            if (created?.id == null || created.id === '') {
              throw new Error(`The ${emoji} reaction was stored without an id, so it cannot be taken back.`);
            }
            ownRows().set(emoji, String(created.id));
          } else if (!want && rowId !== undefined) {
            const res = await authFetch(
              `${import.meta.env.VITE_SERVER_URL || ''}${COMMENT_REACTION_REMOVE_PATH}/${encodeURIComponent(rowId)}`,
              { method: 'DELETE', credentials: 'include' },
            );
            if (!res.ok) throw new Error(`The ${emoji} reaction was not removed (HTTP ${res.status}).`);
            ownRows().delete(emoji);
          }
        };
        q.tail = q.tail
          .then(write)
          // A refused write leaves the server's row as it was; the check
          // below reads that, so the rejection itself carries nothing more.
          .catch(() => {})
          .then(() => {
            q.pending -= 1;
            if (q.pending > 0) return;
            reactionQueuesRef.current.delete(writeKey);
            const stored = ownRows().has(emoji);
            if (stored === q.shown) return;
            setFeedItemsByRecord(prev => {
              const rows = prev[key];
              const current = rows?.find(item => item.id === itemId);
              if (!rows || !current || holdsOwnReaction(current.reactions, emoji, userId) !== q.shown) return prev;
              return {
                ...prev,
                [key]: rows.map(item =>
                  item === current ? { ...item, reactions: toggleOwnReaction(item.reactions, emoji, userId) } : item,
                ),
              };
            });
            toast.error(
              t('detail.reactionFailed', {
                defaultValue: 'Your reaction was not saved. Please try again.',
              }),
            );
          });
        return;
      }
      if (reactionStore !== 'column') return;

      const rowKey = JSON.stringify([key, String(itemId)]);
      let ledger = reactionLedgersRef.current.get(rowKey);
      if (!ledger || ledger.shown !== row.reactions) {
        ledger = { steps: [{ reactions: row.reactions, outcome: 'stored' }], shown: row.reactions };
        reactionLedgersRef.current.set(rowKey, ledger);
      }
      const step: ReactionStep = {
        reactions: toggleOwnReaction(row.reactions, emoji, currentUser.id),
        outcome: 'pending',
      };
      ledger.steps.push(step);
      ledger.shown = step.reactions;
      setFeedItemsByRecord(prev => ({
        ...prev,
        [key]: (prev[key] ?? EMPTY_FEED).map(item =>
          item.id === itemId ? { ...item, reactions: step.reactions } : item,
        ),
      }));

      const settle = (outcome: 'stored' | 'failed') => {
        const live = reactionLedgersRef.current.get(rowKey);
        const at = live ? live.steps.indexOf(step) : -1;
        // A re-read restarted the row, or a newer stored write superseded this one.
        if (!live || at < 0) return;
        step.outcome = outcome;
        // A stored write holds the row's whole set as of its click.
        if (outcome === 'stored') live.steps.splice(0, at);
        if (!live.steps.some(s => s.outcome === 'pending')) reactionLedgersRef.current.delete(rowKey);
        // `steps[0]` is stored, so there is always a newest set not refused.
        const target = [...live.steps].reverse().find(s => s.outcome !== 'failed') as ReactionStep;
        if (target.reactions === live.shown) return;
        const from = live.shown;
        live.shown = target.reactions;
        setFeedItemsByRecord(prev => {
          const rows = prev[key];
          if (!rows?.some(item => item.id === itemId && item.reactions === from)) return prev;
          return {
            ...prev,
            [key]: rows.map(item =>
              item.id === itemId && item.reactions === from ? { ...item, reactions: target.reactions } : item,
            ),
          };
        });
        toast.error(
          t('detail.reactionFailed', {
            defaultValue: 'Your reaction was not saved. Please try again.',
          }),
        );
      };

      dataSource
        .update('sys_comment', String(itemId), {
          reactions: JSON.stringify(storedReactions(step.reactions ?? [])),
        })
        .then(
          () => settle('stored'),
          () => settle('failed'),
        );
    },
    [authFetch, currentUser.id, dataSource, feedRecordKey, feedItemsByRecord, reactionStore, reactionRemoveGranted, t],
  );

  // objectui#12082: each write is handed out only where its row of the
  // affordance-to-grant map allows it, and the panel draws the composer, the
  // reply input and the reaction picker from the handler's presence. The
  // reaction control is the add row on the records store (its take-back asks
  // the remove row per click), and the column row where the deployment stores
  // reactions in a column. objectstack#27055: `enable.feeds: false` withholds
  // the comment writes (the server refuses them, 403 FEEDS_DISABLED). Studio's
  // page editor withholds every one: some go through `authFetch`, which its
  // read-only data source does not reach. So does a reader the record is open to
  // for reading alone (`readOnly`, objectstack#46763).
  const commentsOffered = !writesWithheld && feedsEnabled && feedGates.comment;
  return {
    /** This mount's record key (`object:recordId`), or `null` with no record. */
    key: feedRecordKey,
    /** The record's discussion rows, oldest first. */
    items: feedItems,
    /** How this record's comment read ended; `undefined` before it has. */
    commentsVerdict: feedRecordKey ? commentsVerdictByRecord[feedRecordKey] : undefined,
    /** Where the deployment stores reactions; `null` until the registry has answered, and no comment read may run before. */
    reactionStore,
    readComments,
    mergeRows,
    /** The reader reached into an open comment surface (pointer or focus): asks the foreign-comment verdict. */
    engageComments,
    moderatesComments,
    updatesOthersComments,
    onAddComment: commentsOffered ? handleAddComment : undefined,
    onAddReply: commentsOffered ? handleAddReply : undefined,
    // objectui#12268: the author's Edit and Delete, each under its own grant;
    // the panel offers them only on the rows the read marked `authoredByViewer`.
    onEditComment: !writesWithheld && feedGates.commentEdit ? handleEditComment : undefined,
    // objectstack#36191: under the delete grant, the data door's delete;
    // without it, the own-comment delete door, which removes the viewer's own
    // comment alone and keeps one others replied under.
    onDeleteComment:
      !writesWithheld && (feedGates.commentDelete || feedGates.commentDeleteOwn) ? handleDeleteComment : undefined,
    ownCommentDeletesOnly: !feedGates.commentDelete,
    // objectstack#36071 / #36075 / #36186 — resolve and reopen go through the
    // resolution door, which admits whoever can read the thread and may post a
    // comment on it (ruling 7063285032: the same gate as posting), so ✓ is
    // offered on every thread under the comment grant and wherever the rows
    // say the deployment stores resolution.
    onResolveComment: commentsOffered ? handleResolveComment : undefined,
    onToggleReaction:
      !writesWithheld &&
      (reactionStore === 'records'
        ? feedGates.reactionAdd
        : reactionStore === 'column' && feedGates.reactionColumn)
        ? handleToggleReaction
        : undefined,
  };
}

/** What the discussion unit gives its page. */
export type RecordDiscussion = ReturnType<typeof useRecordDiscussion>;
