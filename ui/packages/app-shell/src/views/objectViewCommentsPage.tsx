// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The list page's comments on a phone (objectstack#39086): a page over the
 * list, two levels deep, addressed by the list route's `?comments=` so Back
 * and a reload behave (`objectViewComments.tsx` reads and writes it).
 *
 * Level 1 is the desktop column's list (`ViewCommentsPanel`), laid out as the
 * whole screen: the same read (`useViewCommentThreads`, the list's effective
 * filter and the filter menu's two toggles), the same cards, the filter in
 * the header, ✕ to leave, and no comment box (#39077 ruling 5: no new
 * top-level comment from a list). A card opens its thread as level 2 instead
 * of expanding in place.
 *
 * Level 2 is the record phone page's thread level (`CommentsPage` with a
 * thread named), inside the discussion of the record the thread is on, read
 * and written by the record page's own unit (`useRecordDiscussion`): the reply
 * box docked above the keyboard, a long press for the comment's actions, each
 * offered exactly where the record page offers it. No `onAddComment` is handed
 * to the discussion, so no box for a new thread appears at either level.
 *
 * Level 1 stays mounted under level 2 (inert), so Back from a thread returns
 * to the cards where they were scrolled, as the list stays mounted under the
 * page.
 *
 * Loaded on its own (`objectViewComments.tsx` imports it lazily) and mounted
 * only while the page is open.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { ObjectIconTile } from '@object-ui/components';
import { createAuthenticatedFetch } from '@object-ui/auth';
import {
  CommentsPage,
  DEFAULT_COMMENT_THREAD_FILTER,
  ViewCommentsPanel,
  useRecordComments,
  type CommentThreadFilter,
} from '@object-ui/plugin-detail';
import type { ListEffectiveFilter } from '@object-ui/plugin-list';
import type { ConfirmationHandler } from '@object-ui/core';
import type { TranslateFn } from '@object-ui/i18n';
import type { DataSource } from '@object-ui/types';
import { useViewCommentThreads } from './useViewCommentThreads.js';
import { useMentionRoster, ViewRecordDiscussion, type MentionRoster, type ViewCommentsUser } from './objectViewCommentsShared.js';

/** A thread the page opens: its top-level comment and the record it is on. */
export interface ViewCommentsPageThread {
  id: string;
  recordId: string;
}

export interface ObjectViewCommentsPageProps {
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
  /** The thread the URL names, by its top-level comment's id; `null`: level 1. */
  threadId: string | null;
  /** The record the URL names for that thread, when it names one. */
  threadRecordId: string | null;
  /** A card was opened: the host addresses its thread (it pushes a history entry). */
  onOpenThread: (thread: ViewCommentsPageThread) => void;
  /** From a thread back to the cards. */
  onBack: () => void;
  /** Leaves the page, back to the list (✕, and Esc on the cards). */
  onClose: () => void;
  /** Opens a record the way the list opens it. */
  onOpenRecord: (recordId: string) => void;
}

export function ObjectViewCommentsPage({
  dataSource,
  objectName,
  objectDef,
  objects,
  scope,
  currentUser,
  confirmHandler,
  t,
  threadId,
  threadRecordId,
  onOpenThread,
  onBack,
  onClose,
  onOpenRecord,
}: ObjectViewCommentsPageProps) {
  // The filter menu: resolved threads hidden, 「只看我参与的」 off, held while
  // the page is open (across both levels).
  const [filter, setFilter] = useState<CommentThreadFilter>(DEFAULT_COMMENT_THREAD_FILTER);
  const unknownName = t('detail.unknownUser', { defaultValue: 'Unknown' });
  const read = useViewCommentThreads({ dataSource, objectName, scope, filter, viewerId: currentUser.id, unknownName });
  const roster = useMentionRoster(dataSource, currentUser);
  const authFetch = useMemo(() => createAuthenticatedFetch(), []);
  const mentionLabels = [
    currentUser.name,
    ...read.threads.flatMap((thread) => [thread.comment.actor, ...thread.repliers.map((replier) => replier.name)]),
    ...roster.suggestions.map((suggestion) => suggestion.label),
  ];
  // The thread's record: the one the URL names, else the card's.
  const recordId = threadId
    ? threadRecordId ?? read.threads.find((thread) => thread.id === threadId)?.recordId ?? null
    : null;
  const thread = threadId && recordId ? { id: threadId, recordId } : null;
  const inThread = thread !== null;
  // The thread's header names its record, from the thread's card: a thread
  // opened from a link before its card is read keeps the generic title.
  const recordName = thread
    ? read.threads.find((card) => card.id === thread.id && card.recordId === thread.recordId)?.recordName || null
    : null;
  // A thread named with no record the page can find (a link without it,
  // and no card for it once the cards are read) shows the cards.
  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('detail.comments')}
        className="fixed inset-x-0 top-0 z-40 flex h-dvh flex-col bg-background pt-[env(safe-area-inset-top)] [&_header]:px-2 [&_header_button]:min-h-11 [&_header_button]:min-w-11"
        aria-hidden={inThread || undefined}
        inert={inThread || undefined}
        data-view-comments-page={inThread ? 'thread' : 'list'}
      >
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
          onClose={onClose}
          objectIcon={<ObjectIconTile icon={objectDef?.icon} color={objectDef?.color} size="xs" />}
          onOpenRecord={onOpenRecord}
          // A card opens its thread as a page of its own; none expands here.
          expandedIds={NONE_EXPANDED}
          onExpand={(id) => {
            const card = read.threads.find((candidate) => candidate.id === id);
            if (card) onOpenThread({ id: card.id, recordId: card.recordId });
          }}
          renderExpanded={() => null}
          mentionLabels={mentionLabels}
        />
      </div>
      {thread && (
        <ViewCommentThreadPage
          key={`${thread.recordId}\n${thread.id}`}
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
          recordName={recordName}
          onOpenRecord={onOpenRecord}
          onOpenThread={onOpenThread}
          onBack={onBack}
        />
      )}
    </>
  );
}

const NONE_EXPANDED: ReadonlySet<string> = new Set();

/**
 * Level 2: the record's discussion, read for the thread's record, and the
 * record phone page's thread level drawn from it. Its header names the record
 * (once the thread's card is read) and opens it.
 */
function ViewCommentThreadPage({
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
  recordName,
  onOpenRecord,
  onOpenThread,
  onBack,
}: {
  thread: ViewCommentsPageThread;
  dataSource: DataSource;
  objectName: string;
  verdictObjectName: string;
  objects: readonly unknown[] | undefined;
  currentUser: ViewCommentsUser;
  confirmHandler: ConfirmationHandler;
  authFetch: typeof fetch;
  roster: MentionRoster;
  t: TranslateFn;
  /** The thread's record's name, `null` until its card is read. */
  recordName: string | null;
  onOpenRecord: (recordId: string) => void;
  onOpenThread: (thread: ViewCommentsPageThread) => void;
  onBack: () => void;
}) {
  return (
    <ViewRecordDiscussion
      recordId={thread.recordId}
      dataSource={dataSource}
      objectName={objectName}
      verdictObjectName={verdictObjectName}
      objects={objects}
      currentUser={currentUser}
      confirmHandler={confirmHandler}
      authFetch={authFetch}
      roster={roster}
      t={t}
    >
      {(engage) => (
        <>
          <CommentsPage
            threadId={thread.id}
            // A thread of the same record the page's own list offers while the
            // named one is not (yet) read.
            onOpenThread={(rootId) => onOpenThread({ id: rootId, recordId: thread.recordId })}
            onBack={onBack}
            backLabel={t('detail.comments')}
            threadTitle={recordName ? { label: recordName, onPress: () => onOpenRecord(thread.recordId) } : undefined}
            onEngage={engage}
          />
          <ThreadGone
            threadId={thread.id}
            discussionId={`${objectName}:${thread.recordId}`}
            dataSource={dataSource}
            onGone={onBack}
          />
        </>
      )}
    </ViewRecordDiscussion>
  );
}

/**
 * The named thread is gone (deleted, here or elsewhere, or a stale link):
 * back to the cards, rather than the record's own list of threads.
 *
 * Gone is judged by the thread's own top-level comment, read by its id, and
 * asked only once the record's discussion is read without it: a discussion
 * the deployment serves only in part may lack a thread that exists. The
 * comment answers gone when no row comes back, or the row is not a top-level
 * comment of this record's discussion. A refused or failed read says nothing
 * about the thread, so the page stays.
 */
function ThreadGone({
  threadId,
  discussionId,
  dataSource,
  onGone,
}: {
  threadId: string;
  /** The record's discussion key, `object:recordId`, as `sys_comment.thread_id` stores it. */
  discussionId: string;
  dataSource: DataSource;
  onGone: () => void;
}) {
  const { threads, loading, denied, failed } = useRecordComments();
  const absent = !loading && !denied && !failed && !threads.some((candidate) => String(candidate.root.id) === threadId);
  const goneRef = useRef(onGone);
  goneRef.current = onGone;
  useEffect(() => {
    if (!absent) return undefined;
    let live = true;
    Promise.resolve(dataSource.findOne('sys_comment', threadId)).then(
      (row) => {
        if (live && !isThreadRoot(row, discussionId)) goneRef.current();
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [absent, threadId, discussionId, dataSource]);
  return null;
}

/** `row` is a top-level comment of the discussion `discussionId`. */
function isThreadRoot(row: unknown, discussionId: string): boolean {
  if (!row || typeof row !== 'object') return false;
  const { thread_id: discussion, parent_id: parent } = row as { thread_id?: unknown; parent_id?: unknown };
  return String(discussion) === discussionId && (parent == null || parent === '');
}

export default ObjectViewCommentsPage;
