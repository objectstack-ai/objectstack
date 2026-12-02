// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The list page's comments column, its read (objectstack#39085): the comment
 * threads on the records the list's filter selects, a page at a time, through
 * the data source's threads door (`queryCommentThreads`,
 * `POST /api/v1/comments/threads/query`).
 *
 * The scope is the list's effective filter as the list reports it
 * (`ListView`'s `onEffectiveFilterChange`): the saved view's filter AND the
 * reader's unsaved filter-bar and panel choices. The search box is not in it
 * (the maintainer's ruling on the card). A filter the list cannot lower is
 * never read without: the column shows its cannot-scope state instead.
 *
 * One request per page: the first page when the scope or the column's filter
 * changes, the next on 「加载更多」, and the loaded pages again (one request,
 * up to the door's 50) when a comment anywhere is written
 * (`useDataInvalidation('sys_comment')`), so a reply raises a count and a
 * thread resolved under 「显示已解决」 off drops out. Cards held past the
 * 50th are kept as they were by that re-read (it cannot cover them), and a
 * failed re-read keeps every card: a reader's own write never drops the card
 * they are in.
 */

import { useEffect, useRef, useState } from 'react';
import { useDataInvalidation } from '@object-ui/react';
import { isCommentAuthor } from '@object-ui/collaboration';
import type { CommentThreadFilter, ViewCommentsState, ViewCommentThreadItem } from '@object-ui/plugin-detail';
import type { ListEffectiveFilter } from '@object-ui/plugin-list';
import type { CommentThreadsQueryRequest, CommentThreadsQueryResponse, DataSource, FeedItem } from '@object-ui/types';
import { commentResolutionOf, rowMentionsUser } from './useRecordDiscussion.js';

/** The door's page size when the request names none, and its ceiling. */
export const VIEW_COMMENTS_PAGE_SIZE = 25;
export const VIEW_COMMENTS_MAX_PAGE_SIZE = 50;

type ServedThread = CommentThreadsQueryResponse['threads'][number];

const NO_RESOLVER_NAMES: ReadonlyMap<string, string> = new Map();

/**
 * One served thread as a card draws it. The comment row is mapped the way the
 * record page maps its own (`useRecordDiscussion`): the stored author name and
 * avatar, the resolution, whether the viewer wrote it or is mentioned in it.
 */
export function viewCommentThreadOf(
  served: ServedThread,
  viewerId: string | undefined,
  unknownName: string,
): ViewCommentThreadItem | null {
  const row = served.comment as Record<string, unknown>;
  const id = row.id;
  if ((typeof id !== 'string' || id === '') && typeof id !== 'number') return null;
  const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);
  const comment: FeedItem = {
    id,
    type: 'comment',
    actor: text(row.author_name) ?? unknownName,
    actorAvatarUrl: text(row.author_avatar_url),
    body: typeof row.body === 'string' ? row.body : '',
    createdAt: typeof row.created_at === 'string' ? row.created_at : '',
    updatedAt: text(row.updated_at),
    replyCount: served.replyCount,
    edited: row.is_edited === true,
    authoredByViewer: isCommentAuthor(text(row.author_id) ?? null, viewerId ?? null),
    ...commentResolutionOf(row, NO_RESOLVER_NAMES),
    mentionsViewer: rowMentionsUser(row.mentions, viewerId),
  };
  return {
    id: String(id),
    recordId: served.record.id,
    recordName: served.record.name,
    comment,
    replyCount: served.replyCount,
    repliers: served.repliers.map((replier) => ({
      id: replier.id,
      name: replier.name ?? unknownName,
      avatarUrl: replier.avatarUrl ?? undefined,
    })),
  };
}

/**
 * The column's state for a refused or failed read.
 *
 * - The server does not answer the door (a route it does not mount: 404, 405
 *   or 501 with no code of the door's own): `unavailable`.
 * - Refused to this reader (401, 403, `FEEDS_DISABLED`): `denied`.
 * - A filter the server will not run (400, `INVALID_FILTER`): `unscoped`.
 * - Anything else (5xx, the network): `failed`, with a retry.
 */
export function viewCommentsStateOfError(err: unknown): ViewCommentsState {
  const e = err as { httpStatus?: unknown; status?: unknown; statusCode?: unknown; code?: unknown; message?: unknown } | null;
  let status = [e?.httpStatus, e?.status, e?.statusCode].find((s): s is number => typeof s === 'number');
  if (status === undefined) {
    const m = /HTTP (\d{3})\b/.exec(String(e?.message ?? ''));
    if (m) status = Number(m[1]);
  }
  const code = typeof e?.code === 'string' ? e.code.toUpperCase() : '';
  if (code === 'NOT_IMPLEMENTED' || code === 'ROUTE_NOT_FOUND' || code === 'NOT_FOUND') return 'unavailable';
  if (code === 'FEEDS_DISABLED' || code === 'PERMISSION_DENIED' || code === 'FORBIDDEN' || code === 'UNAUTHORIZED') return 'denied';
  if (code === 'INVALID_FILTER' || code === 'VALIDATION_ERROR') return 'unscoped';
  if (status === 401 || status === 403) return 'denied';
  if (status === 400) return 'unscoped';
  if ((status === 404 || status === 405 || status === 501) && code !== 'OBJECT_NOT_FOUND') return 'unavailable';
  return 'failed';
}

export interface ViewCommentThreadsInput {
  /** The data source; its `queryCommentThreads` is the door read. */
  dataSource: DataSource | null | undefined;
  /** The list's object. */
  objectName: string | undefined;
  /** The list's effective filter, or `null` until the list has reported it. */
  scope: ListEffectiveFilter | null;
  /** The column's filter menu. */
  filter: CommentThreadFilter;
  /** The signed-in user's id. */
  viewerId: string | undefined;
  /** The name a comment with no stored author name is drawn under. */
  unknownName: string;
}

export interface ViewCommentThreads {
  threads: ViewCommentThreadItem[];
  state: ViewCommentsState;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreFailed: boolean;
  loadMore: () => void;
  retry: () => void;
}

interface Held {
  /** The request the threads answer, by content. */
  key: string;
  threads: ViewCommentThreadItem[];
  nextCursor: string | null;
  state: ViewCommentsState;
  loadingMore: boolean;
  loadMoreFailed: boolean;
}

const NO_THREADS: ViewCommentThreadItem[] = [];

/** Appends `incoming` to `prev`, a thread already held kept once, in place. */
function appendThreads(prev: readonly ViewCommentThreadItem[], incoming: readonly ViewCommentThreadItem[]): ViewCommentThreadItem[] {
  const seen = new Set(prev.map((thread) => thread.id));
  return [...prev, ...incoming.filter((thread) => !seen.has(thread.id))];
}

/**
 * Reads the column's threads. Mounted only while the column is open, so a
 * closed column reads nothing.
 */
export function useViewCommentThreads({
  dataSource,
  objectName,
  scope,
  filter,
  viewerId,
  unknownName,
}: ViewCommentThreadsInput): ViewCommentThreads {
  const door = dataSource?.queryCommentThreads ? dataSource : null;
  const showResolved = filter.showResolved === true;
  const onlyMine = filter.onlyMine === true;
  // The request, by content (AGENTS.md #10: never a memo's identity).
  const key = door && objectName && scope?.kind === 'filter'
    ? JSON.stringify([objectName, scope.filter ?? null, showResolved, onlyMine])
    : null;
  const commentWrites = useDataInvalidation('sys_comment');
  const [retries, setRetries] = useState(0);
  const [held, setHeld] = useState<Held | null>(null);
  const heldRef = useRef(held);
  heldRef.current = held;
  // The latest first-page read: an answer to any earlier one is dropped.
  const readSeq = useRef(0);
  const requestOf = (cursor: string | undefined, limit: number): CommentThreadsQueryRequest => {
    const request: CommentThreadsQueryRequest = { object: objectName as string, limit };
    if (scope?.kind === 'filter' && scope.filter !== undefined) request.filter = scope.filter;
    if (showResolved) request.showResolved = true;
    if (onlyMine) request.onlyMine = true;
    if (cursor) request.cursor = cursor;
    return request;
  };
  const requestOfRef = useRef(requestOf);
  requestOfRef.current = requestOf;
  const mapThreads = (served: readonly ServedThread[]): ViewCommentThreadItem[] =>
    served.map((thread) => viewCommentThreadOf(thread, viewerId, unknownName)).filter((t): t is ViewCommentThreadItem => t !== null);
  const mapRef = useRef(mapThreads);
  mapRef.current = mapThreads;

  useEffect(() => {
    if (!key || !door?.queryCommentThreads) return undefined;
    const seq = ++readSeq.current;
    const prev = heldRef.current;
    // The same request again (a comment was written, a retry): the pages
    // loaded so far, in one request, keeping them on screen meanwhile.
    const again = prev?.key === key && prev.state === 'ready';
    const limit = again
      ? Math.min(Math.max(prev.threads.length, VIEW_COMMENTS_PAGE_SIZE), VIEW_COMMENTS_MAX_PAGE_SIZE)
      : VIEW_COMMENTS_PAGE_SIZE;
    if (!again) {
      setHeld({ key, threads: NO_THREADS, nextCursor: null, state: 'loading', loadingMore: false, loadMoreFailed: false });
    }
    // Past the door's ceiling a re-read cannot cover every card held: the
    // cards after the first `limit` stay as they were, with the cursor that
    // follows them, so a reader writing in a card past the 50th keeps it.
    const kept = again && prev.threads.length > limit ? prev.threads.slice(limit) : null;
    const keptCursor = kept && prev ? prev.nextCursor : null;
    door.queryCommentThreads(requestOfRef.current(undefined, limit)).then(
      (answer) => {
        if (seq !== readSeq.current) return;
        const fresh = mapRef.current(answer?.threads ?? []);
        setHeld({
          key,
          threads: kept ? appendThreads(fresh, kept) : fresh,
          nextCursor: kept ? keptCursor : answer?.nextCursor ?? null,
          state: 'ready',
          loadingMore: false,
          loadMoreFailed: false,
        });
      },
      (err: unknown) => {
        if (seq !== readSeq.current) return;
        // A failed re-read leaves the cards on screen as they were; a
        // load-more it superseded is released, so 「加载更多」 can be pressed
        // again.
        if (again) {
          setHeld((h) => (h && h.key === key && h.loadingMore ? { ...h, loadingMore: false } : h));
          return;
        }
        setHeld({ key, threads: NO_THREADS, nextCursor: null, state: viewCommentsStateOfError(err), loadingMore: false, loadMoreFailed: false });
      },
    );
    return undefined;
    // `door` is read for its presence: the data source's identity moves with
    // the scope's key only when it changes the answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, commentWrites, retries, !!door]);

  const current = held && held.key === key ? held : null;
  const state: ViewCommentsState = scope?.kind === 'unlowerable'
    ? 'unscoped'
    : !door
      ? 'unavailable'
      : current?.state ?? 'loading';

  const loadMore = () => {
    const now = heldRef.current;
    if (!now || now.key !== key || now.state !== 'ready' || !now.nextCursor || now.loadingMore || !door?.queryCommentThreads) return;
    const seq = readSeq.current;
    const forKey = now.key;
    setHeld({ ...now, loadingMore: true, loadMoreFailed: false });
    door.queryCommentThreads(requestOf(now.nextCursor, VIEW_COMMENTS_PAGE_SIZE)).then(
      (answer) => {
        if (seq !== readSeq.current) return;
        setHeld((latest) => latest && latest.key === forKey
          ? {
            ...latest,
            threads: appendThreads(latest.threads, mapRef.current(answer?.threads ?? [])),
            nextCursor: answer?.nextCursor ?? null,
            loadingMore: false,
            loadMoreFailed: false,
          }
          : latest);
      },
      () => {
        if (seq !== readSeq.current) return;
        setHeld((latest) => latest && latest.key === forKey ? { ...latest, loadingMore: false, loadMoreFailed: true } : latest);
      },
    );
  };

  return {
    threads: state === 'ready' && current ? current.threads : NO_THREADS,
    state,
    hasMore: state === 'ready' && !!current?.nextCursor,
    loadingMore: state === 'ready' && !!current?.loadingMore,
    loadMoreFailed: state === 'ready' && !!current?.loadMoreFailed,
    loadMore,
    retry: () => setRetries((n) => n + 1),
  };
}
