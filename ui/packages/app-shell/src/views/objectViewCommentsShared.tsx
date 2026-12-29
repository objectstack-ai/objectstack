// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the comment surfaces away from the record page share: the list page's
 * desktop column (`objectViewCommentsColumn.tsx`) and phone page
 * (`objectViewCommentsPage.tsx`), and an attachment's comments
 * (`AttachmentComments.tsx`, objectstack#46129). One copy each of the mention roster and of
 * the record discussion a thread is drawn from, so the surfaces cannot
 * drift apart in what they read or offer.
 *
 * Private to this package, and loaded only with a surface that is opened.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DiscussionContextProvider, useRecordWritesWithheld, type DiscussionContextValue } from '@object-ui/react';
import type { ConfirmationHandler } from '@object-ui/core';
import type { TranslateFn } from '@object-ui/i18n';
import type { DataSource } from '@object-ui/types';
import { useRecordDiscussion, type MentionSuggestion } from './useRecordDiscussion.js';

/** The signed-in user, as the list page's comment surfaces know them. */
export interface ViewCommentsUser {
  id: string;
  name: string;
  avatar?: string;
}

/**
 * The people a comment can mention: the signed-in user first, then up to 50
 * of the directory, read once per surface and only when a comment write
 * wants it, as the record page reads it.
 */
export function useMentionRoster(dataSource: DataSource, currentUser: ViewCommentsUser) {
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

export type MentionRoster = ReturnType<typeof useMentionRoster>;

export interface ViewRecordDiscussionProps {
  /** The record whose discussion is read. */
  recordId: string;
  dataSource: DataSource;
  /** The list's object. */
  objectName: string;
  /** The object name the write verdicts are asked for. */
  verdictObjectName: string;
  /** The record those verdicts are asked of, when it is not `recordId` (`useRecordDiscussion`). */
  verdictRecordId?: string;
  /** Whether a new top-level comment can be written here. The list's surfaces do not offer it. */
  composes?: boolean;
  /** The served object definitions the write gates read each object's policy from. */
  objects: readonly unknown[] | undefined;
  currentUser: ViewCommentsUser;
  confirmHandler: ConfirmationHandler;
  authFetch: typeof fetch;
  roster: MentionRoster;
  t: TranslateFn;
  /**
   * What is drawn inside the discussion. `engage` is the discussion's
   * engagement signal: call it once the reader begins to act on a comment, so
   * the comment's write verdicts are asked then and not before.
   */
  children: (engage: () => void) => ReactNode;
}

/**
 * A record's discussion, read and written by the record page's own unit
 * (`useRecordDiscussion`) and handed to its children as the record page hands
 * it (`DiscussionContextProvider`). `onAddComment` is handed on only where
 * the surface `composes`: neither list surface writes a new top-level comment. The comments and their
 * reactions are read as one answer, once the deployment's reaction store is
 * known, and read again on a retry or for another record.
 */
export function ViewRecordDiscussion({
  recordId,
  dataSource,
  objectName,
  verdictObjectName,
  verdictRecordId,
  composes = false,
  objects,
  currentUser,
  confirmHandler,
  authFetch,
  roster,
  t,
  children,
}: ViewRecordDiscussionProps) {
  const discussion = useRecordDiscussion({
    dataSource,
    objectName,
    recordId,
    verdictObjectName,
    verdictRecordId,
    currentUser,
    // Every surface is offered only where the object's discussion is on.
    feedsEnabled: true,
    objects,
    t,
    confirmHandler,
    authFetch,
    mentionRosterFor: roster.rosterFor,
    verdictsWanted: true,
    // A file's comments on a record page follow the page's record (objectstack#46763).
    readOnly: useRecordWritesWithheld(),
  });
  const { reactionStore, readComments } = discussion;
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
  }, [reactionStore, reads, recordId]);
  const verdict = discussion.commentsVerdict;
  return (
    <DiscussionContextProvider
      items={discussion.items as DiscussionContextValue['items']}
      loading={reading}
      commentsDenied={verdict === 'refused'}
      // A read the row budget declined could not be loaded either; no Retry,
      // which would send the same read.
      commentsFailed={verdict === 'failed' || verdict === 'declined'}
      onRetryFeed={verdict === 'failed' ? () => setReads((n) => n + 1) : undefined}
      onAddComment={composes ? (discussion.onAddComment as DiscussionContextValue['onAddComment']) : undefined}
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
      {children(discussion.engageComments)}
    </DiscussionContextProvider>
  );
}
