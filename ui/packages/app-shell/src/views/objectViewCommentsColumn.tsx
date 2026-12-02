// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The list page's comments column (objectstack#39085): a 380px column at the
 * page's right that narrows the list, holding the comment threads on the
 * records the list's filter selects (`useViewCommentThreads`), newest first,
 * one card each (`ViewCommentsPanel`).
 *
 * Loaded on its own (`ObjectView` imports it lazily) and mounted only while
 * the column is open: a closed column costs the list page no code and no
 * request.
 *
 * A card expanded in place is the record's live discussion: the record page's
 * own unit (`useRecordDiscussion`), read for that record, drawn as the record
 * page's comment panel draws a thread, with the same reply, resolve and
 * reopen, react, edit and delete, each offered exactly where the record page
 * offers it. Its writes announce themselves on the data bus as the record
 * page's do, so the column re-reads its threads and the grid its comment dots.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { Button, ObjectIconTile } from '@object-ui/components';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { DiscussionContextProvider, type DiscussionContextValue } from '@object-ui/react';
import {
  CommentHoverActions,
  CommentThread,
  DEFAULT_COMMENT_THREAD_FILTER,
  ViewCommentsPanel,
  useRecordComments,
  type CommentThreadFilter,
  type ViewCommentThreadItem,
} from '@object-ui/plugin-detail';
import type { ListEffectiveFilter } from '@object-ui/plugin-list';
import type { ConfirmationHandler } from '@object-ui/core';
import type { TranslateFn } from '@object-ui/i18n';
import type { DataSource } from '@object-ui/types';
import { useRecordDiscussion, type MentionSuggestion } from './useRecordDiscussion.js';
import { useViewCommentThreads } from './useViewCommentThreads.js';

/** The signed-in user, as the page knows them. */
export interface ViewCommentsUser {
  id: string;
  name: string;
  avatar?: string;
}

export interface ObjectViewCommentsColumnProps {
  dataSource: DataSource;
  /** The list's object. */
  objectName: string;
  /** The object's definition: its name, icon and colour. */
  objectDef: { name?: string; icon?: string; color?: string } | null | undefined;
  /** The served object definitions the write gates read each object's policy from. */
  objects: readonly unknown[] | undefined;
  /** The list's effective filter, or `null` until the list has reported it. */
  scope: ListEffectiveFilter | null;
  currentUser: ViewCommentsUser;
  confirmHandler: ConfirmationHandler;
  t: TranslateFn;
  /** Closes the column (its ✕, and Esc inside it). */
  onClose: () => void;
  /** Opens a record the way the list opens it. */
  onOpenRecord: (recordId: string) => void;
}

/**
 * The people a comment can mention: the signed-in user first, then up to 50
 * of the directory, read once per column and only when a comment write wants
 * it, as the record page reads it.
 */
function useMentionRoster(dataSource: DataSource, currentUser: ViewCommentsUser) {
  const [suggestions, setSuggestions] = useState<MentionSuggestion[]>([]);
  const readRef = useRef<Promise<MentionSuggestion[]> | null>(null);
  const self: MentionSuggestion = { id: currentUser.id, label: currentUser.name || currentUser.id, avatarUrl: currentUser.avatar };
  const selfRef = useRef(self);
  selfRef.current = self;
  const read = (): Promise<MentionSuggestion[]> => {
    if (readRef.current) return readRef.current;
    const me = selfRef.current;
    readRef.current = (async () => {
      try {
        type UserRow = { id?: unknown; name?: string | null; email?: string | null; image?: string | null };
        const res: unknown = await dataSource.find('sys_user', { $top: 50, $select: ['id', 'name', 'email', 'image'] });
        const rows: UserRow[] = Array.isArray(res) ? res : ((res as { data?: UserRow[] } | null)?.data ?? []);
        const fetched = rows
          .map((u) => ({ id: String(u.id), label: u.name || u.email || String(u.id), avatarUrl: u.image || undefined }))
          .filter((s) => s.label && s.id !== me.id);
        return [me, ...fetched];
      } catch {
        return [me];
      }
    })();
    return readRef.current;
  };
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    void read().then((roster) => {
      if (live) setSuggestions(roster);
    });
    return () => {
      live = false;
    };
    // `read` holds its one read in a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);
  const rosterFor = async (text: string): Promise<MentionSuggestion[]> => {
    if (suggestions.length > 0 || !text.includes('@')) return suggestions;
    setWanted(true);
    return read();
  };
  return { suggestions, want: () => setWanted(true), rosterFor };
}

type MentionRoster = ReturnType<typeof useMentionRoster>;

export function ObjectViewCommentsColumn({
  dataSource,
  objectName,
  objectDef,
  objects,
  scope,
  currentUser,
  confirmHandler,
  t,
  onClose,
  onOpenRecord,
}: ObjectViewCommentsColumnProps) {
  // The filter menu: resolved threads hidden, 「只看我参与的」 off, held while
  // the column is open.
  const [filter, setFilter] = useState<CommentThreadFilter>(DEFAULT_COMMENT_THREAD_FILTER);
  const unknownName = t('detail.unknownUser', { defaultValue: 'Unknown' });
  const read = useViewCommentThreads({ dataSource, objectName, scope, filter, viewerId: currentUser.id, unknownName });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const roster = useMentionRoster(dataSource, currentUser);
  const authFetch = useMemo(() => createAuthenticatedFetch(), []);
  // The names a card highlights as one `@` mention: the people the column
  // draws, and the viewer.
  const mentionLabels = [
    currentUser.name,
    ...read.threads.flatMap((thread) => [thread.comment.actor, ...thread.repliers.map((replier) => replier.name)]),
    ...roster.suggestions.map((suggestion) => suggestion.label),
  ];
  // Closed from inside (✕, Esc), the focus goes back to the comments icon
  // that opened the column, the nearest one round it (the page's header).
  const columnRef = useRef<HTMLDivElement>(null);
  const close = () => {
    const el = columnRef.current;
    const hadFocus = !!el && el.contains(document.activeElement);
    let button: HTMLElement | null = null;
    for (let node = el?.parentElement; node && !button; node = node.parentElement) {
      button = node.querySelector<HTMLElement>('[data-comments-button]');
    }
    onClose();
    if (hadFocus) button?.focus();
  };
  return (
    <div ref={columnRef} className="relative flex min-h-0 w-[380px] shrink-0 border-l border-border" data-view-comments-column="">
      <ViewCommentsPanel
        threads={read.threads}
        state={read.state}
        filter={filter}
        onFilterChange={setFilter}
        onRetry={read.retry}
        hasMore={read.hasMore}
        loadingMore={read.loadingMore}
        loadMoreFailed={read.loadMoreFailed}
        onLoadMore={read.loadMore}
        onClose={close}
        objectIcon={<ObjectIconTile icon={objectDef?.icon} color={objectDef?.color} size="xs" />}
        onOpenRecord={onOpenRecord}
        expandedIds={expanded}
        onExpand={(id) => setExpanded((prev) => (prev.has(id) ? prev : new Set(prev).add(id)))}
        mentionLabels={mentionLabels}
        renderExpanded={(thread) => (
          <ViewCommentThreadLive
            thread={thread}
            dataSource={dataSource}
            objectName={objectName}
            verdictObjectName={objectDef?.name ?? objectName}
            objects={objects}
            currentUser={currentUser}
            confirmHandler={confirmHandler}
            authFetch={authFetch}
            roster={roster}
            t={t}
          />
        )}
      />
    </div>
  );
}

/**
 * An expanded card: the record's discussion, read for this record, and the
 * card's thread drawn from it with the record page's actions.
 */
function ViewCommentThreadLive({
  thread,
  dataSource,
  objectName,
  verdictObjectName,
  objects,
  currentUser,
  confirmHandler,
  authFetch,
  roster,
  t,
}: {
  thread: ViewCommentThreadItem;
  dataSource: DataSource;
  objectName: string;
  verdictObjectName: string;
  objects: readonly unknown[] | undefined;
  currentUser: ViewCommentsUser;
  confirmHandler: ConfirmationHandler;
  authFetch: typeof fetch;
  roster: MentionRoster;
  t: TranslateFn;
}) {
  const discussion = useRecordDiscussion({
    dataSource,
    objectName,
    recordId: thread.recordId,
    verdictObjectName,
    currentUser,
    // The column is offered only where the object's discussion is on.
    feedsEnabled: true,
    objects,
    t,
    confirmHandler,
    authFetch,
    mentionRosterFor: roster.rosterFor,
    verdictsWanted: true,
  });
  const { reactionStore, readComments } = discussion;
  // The comments and their reactions are read as one answer, once the
  // deployment's reaction store is known.
  const [reading, setReading] = useState(true);
  const [reads, setReads] = useState(0);
  const readRef = useRef(readComments);
  readRef.current = readComments;
  useEffect(() => {
    if (reactionStore === null) return undefined;
    let live = true;
    setReading(true);
    const settled = readRef.current(null);
    if (!settled) {
      setReading(false);
      return undefined;
    }
    void settled.then(() => {
      if (live) setReading(false);
    });
    return () => {
      live = false;
    };
  }, [reactionStore, reads, thread.recordId]);
  const verdict = discussion.commentsVerdict;
  return (
    <div onPointerEnter={discussion.engageComments} onFocusCapture={discussion.engageComments} data-view-comment-live={thread.id}>
      <DiscussionContextProvider
        items={discussion.items as DiscussionContextValue['items']}
        loading={reading}
        commentsDenied={verdict === 'refused'}
        commentsFailed={verdict === 'failed'}
        onRetryFeed={verdict === 'failed' ? () => setReads((n) => n + 1) : undefined}
        onAddReply={discussion.onAddReply as DiscussionContextValue['onAddReply']}
        onEditComment={discussion.onEditComment}
        onDeleteComment={discussion.onDeleteComment}
        ownCommentDeletesOnly={discussion.ownCommentDeletesOnly}
        onResolveComment={discussion.onResolveComment}
        moderatesComments={discussion.moderatesComments}
        updatesOthersComments={discussion.updatesOthersComments}
        onToggleReaction={discussion.onToggleReaction as DiscussionContextValue['onToggleReaction']}
        mentionSuggestions={roster.suggestions}
        onMentionSuggestionsWanted={roster.want}
      >
        <LiveThread rootId={thread.id} t={t} />
      </DiscussionContextProvider>
    </div>
  );
}

/** The card's thread out of the record's discussion, with its read's states. */
function LiveThread({ rootId, t }: { rootId: string; t: TranslateFn }) {
  const comments = useRecordComments();
  const live = comments.threads.find((candidate) => String(candidate.root.id) === rootId);
  let note: ReactNode = null;
  if (comments.denied) {
    note = t('detail.viewCommentsDenied');
  } else if (comments.failed) {
    note = (
      <>
        {t('detail.viewCommentsLoadFailed')}
        {comments.onRetry && (
          <Button size="sm" variant="outline" className="ml-2 h-7" onClick={comments.onRetry} data-view-comment-live-retry="">
            {t('detail.retryLoadFeed')}
          </Button>
        )}
      </>
    );
  }
  if (note) {
    return <p className="py-2 text-xs text-muted-foreground" data-view-comment-live-note="">{note}</p>;
  }
  if (!live) {
    // Still reading, or gone (deleted since the column read it): the
    // column's own re-read drops a gone thread's card.
    return comments.loading ? (
      <div className="flex justify-center py-3 text-muted-foreground" data-view-comment-live-loading="">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      </div>
    ) : null;
  }
  return (
    <CommentThread
      thread={live}
      comments={comments}
      mode="expand"
      // Expanded from the card: the replies open with it.
      openSignal={rootId}
      renderActions={(actions) => (
        <CommentHoverActions
          onReply={actions.onReply}
          onReact={actions.onReact}
          onResolve={actions.onResolve}
          resolved={actions.resolved}
          onEdit={actions.onEdit}
          onDelete={actions.onDelete}
        />
      )}
    />
  );
}

export default ObjectViewCommentsColumn;
