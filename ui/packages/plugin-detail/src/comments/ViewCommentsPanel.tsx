/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { Button, cn, PAGE_BAR_HEIGHT } from '@object-ui/components';
import { useDisplayLocale } from '@object-ui/i18n';
import { Check, Loader2, MessageSquare, X } from 'lucide-react';
import type { FeedItem } from '@object-ui/types';
import { useDetailTranslation } from '../useDetailTranslation';
import { CommentAuthorAvatar } from '../CommentAuthorAvatar';
import { CommentsFilterMenu } from './CommentsFilterMenu';
import type { CommentThreadFilter } from './commentThreads';
import { formatCommentTime } from './commentTime';
import { splitCommentMentions } from './commentMentions';

/** One person who replied in a thread, as the threads read names them. */
export interface ViewCommentReplier {
  id: string;
  name: string;
  avatarUrl?: string;
}

/** One thread on a card of the list page's comments column. */
export interface ViewCommentThreadItem {
  /** The thread's top-level comment id. */
  id: string;
  /** The record the thread is on. */
  recordId: string;
  /** The record's display name, as the server names it to the reader. */
  recordName: string;
  /** The thread's top-level comment, as a feed item. */
  comment: FeedItem;
  /** How many replies the thread has, as the reader may read them. */
  replyCount: number;
  /** The latest distinct repliers, newest first. */
  repliers: ViewCommentReplier[];
}

/**
 * Where the column's read stands.
 *
 * - `loading`: the first page is on its way.
 * - `ready`: the threads are the answer (none is the empty state).
 * - `denied`: the server refused the read to this reader.
 * - `failed`: the read failed (5xx, network); `onRetry` reads it again.
 * - `unscoped`: the list's filter cannot be sent as a scope, so nothing is
 *   read rather than every record's threads.
 * - `unavailable`: the server does not answer the threads read.
 */
export type ViewCommentsState = 'loading' | 'ready' | 'denied' | 'failed' | 'unscoped' | 'unavailable';

export interface ViewCommentsPanelProps {
  /** The threads read so far, newest first. */
  threads: readonly ViewCommentThreadItem[];
  state: ViewCommentsState;
  /** The column's filter menu: 「显示已解决」 (off by default) and 「只看我参与的」. */
  filter: CommentThreadFilter;
  onFilterChange: React.Dispatch<React.SetStateAction<CommentThreadFilter>>;
  onRetry?: () => void;
  /** More threads are there to read. */
  hasMore?: boolean;
  /** The next page is on its way. */
  loadingMore?: boolean;
  /** The last next-page read failed: the load-more control asks again. */
  loadMoreFailed?: boolean;
  onLoadMore?: () => void;
  /** Closes the column (its ✕, and Esc while focus is inside it). */
  onClose?: () => void;
  /** The object's icon, drawn on every card. */
  objectIcon?: React.ReactNode;
  /** Opens a record the way the list opens it. */
  onOpenRecord?: (recordId: string) => void;
  /** The threads expanded in place, by id. */
  expandedIds: ReadonlySet<string>;
  /** Expands a thread in place. */
  onExpand: (id: string) => void;
  /**
   * Draws an expanded thread: its comment, replies and reply box, with the
   * record page's actions. The host reads the record's discussion for it.
   */
  renderExpanded: (thread: ViewCommentThreadItem) => React.ReactNode;
  /** Names the cards may mention, highlighted as one `@` name each. */
  mentionLabels?: readonly string[];
  className?: string;
}

/**
 * The list page's comments column (objectstack#39085): the comment threads on
 * the records the list's filter selects, newest first, one card per thread,
 * read a page at a time. A card names its record (which opens it), the
 * thread's first comment and 「N 条回复」; pressing it expands the thread in
 * place, where it is replied to, resolved, reacted to, edited and deleted as
 * on the record page. There is no box for a new thread here.
 *
 * Presentational: the host reads the threads and hands them in, with the
 * state of that read and the live thread for each expanded card.
 */
export const ViewCommentsPanel: React.FC<ViewCommentsPanelProps> = ({
  threads,
  state,
  filter,
  onFilterChange,
  onRetry,
  hasMore = false,
  loadingMore = false,
  loadMoreFailed = false,
  onLoadMore,
  onClose,
  objectIcon,
  onOpenRecord,
  expandedIds,
  onExpand,
  renderExpanded,
  mentionLabels,
  className,
}) => {
  const { t } = useDetailTranslation();
  const title = t('detail.comments');
  const filtering = filter.onlyMine || !filter.showResolved;

  let body: React.ReactNode;
  if (state === 'denied') {
    body = <ColumnNote kind="denied" text={t('detail.viewCommentsDenied')} />;
  } else if (state === 'unscoped') {
    body = <ColumnNote kind="unscoped" text={t('detail.viewCommentsUnscoped')} />;
  } else if (state === 'unavailable') {
    body = <ColumnNote kind="unavailable" text={t('detail.viewCommentsUnavailable')} />;
  } else if (state === 'failed') {
    body = (
      <ColumnNote kind="failed" text={t('detail.viewCommentsLoadFailed')}>
        {onRetry && (
          <Button size="sm" variant="outline" className="mt-2 h-7" onClick={onRetry} data-view-comments-retry="">
            {t('detail.retryLoadFeed')}
          </Button>
        )}
      </ColumnNote>
    );
  } else if (state === 'loading') {
    body = (
      <div className="flex flex-1 items-center justify-center py-10 text-muted-foreground" role="status" aria-label={t('detail.loading')}>
        <Loader2 className="h-4 w-4 animate-spin" />
      </div>
    );
  } else if (threads.length === 0 && filtering) {
    // The filter hides what there is, or there is nothing: say what the
    // filter asked, and offer every thread.
    body = (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center" data-comments-empty="filtered">
        <p className="text-sm text-muted-foreground">
          {filter.onlyMine ? t('detail.noCommentsInvolvingMe') : t('detail.noUnresolvedComments')}
        </p>
        <Button
          size="sm"
          variant="outline"
          className="h-7"
          onClick={() => onFilterChange({ showResolved: true, onlyMine: false })}
          data-comments-show-all=""
        >
          {t('detail.showAllComments')}
        </Button>
      </div>
    );
  } else if (threads.length === 0) {
    body = (
      <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-6 py-10 text-center" data-comments-empty="">
        <MessageSquare className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
        <p className="text-sm text-foreground">{t('detail.viewCommentsEmpty')}</p>
      </div>
    );
  } else {
    body = (
      <>
        <ul className="divide-y divide-border/60" data-view-comments-cards="">
          {threads.map((thread) => (
            <li key={thread.id}>
              <ViewCommentCard
                thread={thread}
                objectIcon={objectIcon}
                onOpenRecord={onOpenRecord}
                expanded={expandedIds.has(thread.id)}
                onExpand={() => onExpand(thread.id)}
                renderExpanded={renderExpanded}
                mentionLabels={mentionLabels}
              />
            </li>
          ))}
        </ul>
        {(hasMore || loadMoreFailed) && onLoadMore && (
          <div className="flex justify-center px-4 py-3">
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs"
              disabled={loadingMore}
              onClick={onLoadMore}
              data-view-comments-load-more=""
            >
              {loadingMore && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {loadMoreFailed ? t('detail.retryLoadFeed') : t('detail.viewCommentsLoadMore')}
            </Button>
          </div>
        )}
      </>
    );
  }

  return (
    <section
      aria-label={title}
      className={cn('flex h-full min-h-0 w-full flex-col bg-background', className)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !onClose) return;
        // A layer opened from here (a menu, the emoji picker) is portaled out
        // and closes on its own Esc; a field inside that takes the key (the
        // mention list, the inline editor) stops it before it gets here.
        if (!(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return;
        e.stopPropagation();
        onClose();
      }}
      data-view-comments-panel=""
      data-view-comments-state={state}
      data-owns-escape=""
    >
      <header className={cn('flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-4', PAGE_BAR_HEIGHT)}>
        <h2 className="text-sm font-medium text-foreground">{title}</h2>
        <div className="flex items-center gap-0.5">
          {state !== 'denied' && state !== 'unscoped' && state !== 'unavailable' && (
            <CommentsFilterMenu filter={filter} onFilterChange={onFilterChange} />
          )}
          {onClose && (
            <button
              type="button"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={t('detail.closeComments')}
              title={t('detail.closeComments')}
              onClick={onClose}
              data-comments-panel-close=""
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-comments-list="">
        {body}
      </div>
    </section>
  );
};

interface ViewCommentCardProps {
  thread: ViewCommentThreadItem;
  objectIcon?: React.ReactNode;
  onOpenRecord?: (recordId: string) => void;
  expanded: boolean;
  onExpand: () => void;
  renderExpanded: (thread: ViewCommentThreadItem) => React.ReactNode;
  mentionLabels?: readonly string[];
}

/**
 * One thread's card: the object's icon and the record's name, then the
 * thread's first comment (its author, when, the text with its mentions
 * highlighted) and 「N 条回复」 with the latest repliers' faces. The comment,
 * or 「N 条回复」, expands the thread in place; the record's name opens the
 * record and expands nothing.
 */
const ViewCommentCard: React.FC<ViewCommentCardProps> = ({
  thread,
  objectIcon,
  onOpenRecord,
  expanded,
  onExpand,
  renderExpanded,
  mentionLabels,
}) => {
  const { t } = useDetailTranslation();
  const locale = useDisplayLocale();
  const { comment, recordName, replyCount, repliers } = thread;
  const resolved = comment.resolved === true;
  const recordLabel = t('detail.viewCommentsOpenRecord', { name: recordName });
  const recordRow = (
    <div className="flex min-w-0 items-center gap-1.5" data-view-comment-record="">
      {objectIcon && <span className="flex shrink-0 items-center [&>*]:size-4">{objectIcon}</span>}
      {onOpenRecord ? (
        <button
          type="button"
          className="min-w-0 truncate rounded-sm text-left text-xs font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title={recordLabel}
          aria-label={recordLabel}
          onClick={() => onOpenRecord(thread.recordId)}
          data-view-comment-open-record={thread.recordId}
        >
          {recordName}
        </button>
      ) : (
        <span className="min-w-0 truncate text-xs font-medium text-foreground">{recordName}</span>
      )}
      {resolved && (
        <span className="ml-auto flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground" data-comment-resolved-mark="">
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          {t('detail.threadResolved')}
        </span>
      )}
    </div>
  );

  if (expanded) {
    return (
      <div className="px-4 pt-3" data-view-comment-card={thread.id} data-view-comment-expanded="true">
        {recordRow}
        {renderExpanded(thread)}
      </div>
    );
  }

  const parts = splitCommentMentions(comment.body ?? '', mentionLabels);
  return (
    <div className={cn('px-4 py-3', resolved && 'opacity-80')} data-view-comment-card={thread.id} data-view-comment-expanded="false">
      {recordRow}
      <button
        type="button"
        aria-expanded={false}
        className="mt-2 block w-full rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={onExpand}
        data-view-comment-expand=""
      >
        <span className="flex min-h-5 items-center gap-2">
          <CommentAuthorAvatar name={comment.actor} avatarUrl={comment.actorAvatarUrl} />
          <span className="truncate text-sm font-medium text-foreground">{comment.actor}</span>
          <span className="shrink-0 text-xs text-muted-foreground" aria-hidden="true">·</span>
          <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground" data-comment-when="">
            {formatCommentTime(comment.createdAt, t, locale)}
          </span>
        </span>
        {parts.length > 0 && (
          <span className="mt-0.5 line-clamp-3 block whitespace-pre-wrap break-words pl-7 text-sm leading-5 text-foreground" data-comment-body="">
            {parts.map((part, index) =>
              part.mention ? (
                <span key={index} className="rounded-sm bg-primary/10 px-0.5 font-medium text-primary" data-comment-mention="">
                  {part.text}
                </span>
              ) : (
                <React.Fragment key={index}>{part.text}</React.Fragment>
              ),
            )}
          </span>
        )}
      </button>
      {replyCount > 0 && (
        <button
          type="button"
          className="ml-7 mt-1.5 inline-flex h-6 items-center gap-1.5 rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={false}
          onClick={onExpand}
          data-comment-replies-summary=""
        >
          <span className="flex -space-x-1">
            {repliers.map((replier) => (
              <CommentAuthorAvatar
                key={replier.id}
                name={replier.name}
                avatarUrl={replier.avatarUrl}
                className="size-4 ring-1 ring-background"
              />
            ))}
          </span>
          {t('detail.replyCount', { count: replyCount })}
        </button>
      )}
    </div>
  );
};

const ColumnNote: React.FC<{ kind: Exclude<ViewCommentsState, 'loading' | 'ready'>; text: string; children?: React.ReactNode }> = ({
  kind,
  text,
  children,
}) => (
  <div
    className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center text-sm text-muted-foreground"
    data-comments-note={kind}
  >
    <p>{text}</p>
    {children}
  </div>
);
