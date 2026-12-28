/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the chat keeps when its thread is taken off or replaced.
 *
 * - objectstack#45716: a Retry or Regenerate takes the last answer off before it
 *   is sent. The thread as it stood is kept until the request is answered, so a
 *   refusal puts it back as it was: no read of the store, which may be what is
 *   down, and nothing of a live answer lost.
 * - objectstack#45717: the drafts a turn saved are listed by a live part of its
 *   answer (`data-draft-review`) that the store does not hold. The list is kept
 *   by turn and drawn under that turn's last answer whenever the thread holds
 *   none of its own. It is added to what is drawn, never to the messages the
 *   next request sends.
 */
import { useCallback, useRef, useState } from 'react';
import { DRAFT_REVIEW_PART_TYPE, type DraftReviewListParsed } from '@objectstack/spec/ai';
import { extractDraftReview } from './mapMessages';

/** A streamed data part, as `useChat({ onData })` gives it. */
interface StreamedPart {
  type: string;
  data?: unknown;
}

/** The members of a drawn message that say where a turn's draft review goes. */
interface DrawnMessage {
  role: string;
  turnId?: string | null;
  streaming?: boolean;
  draftReview?: DraftReviewListParsed;
}

/**
 * Put each kept draft review under its turn's last answer, unless an answer of
 * the turn brings one itself. While `rerunTurnId`'s Retry or Regenerate streams,
 * its new answer goes without: the list may be about to change.
 */
export function withDraftReviews<M extends DrawnMessage>(
  messages: M[],
  reviews: ReadonlyMap<string, DraftReviewListParsed>,
  rerunTurnId: string | null,
): M[] {
  if (reviews.size === 0) return messages;
  const lastAnswer = new Map<string, number>();
  const ownReview = new Set<string>();
  messages.forEach((message, index) => {
    if (message.role !== 'assistant' || !message.turnId) return;
    lastAnswer.set(message.turnId, index);
    if (message.draftReview) ownReview.add(message.turnId);
  });
  return messages.map((message, index) => {
    const { turnId } = message;
    const draftReview = turnId ? reviews.get(turnId) : undefined;
    if (!turnId || !draftReview || ownReview.has(turnId) || lastAnswer.get(turnId) !== index) return message;
    return message.streaming && turnId === rerunTurnId ? message : { ...message, draftReview };
  });
}

/** Holds what {@link withDraftReviews} draws and the thread a refused rerun puts back, for one chat. */
export function useKeptThread<M extends { role: string }>(): {
  /** Call as a Retry or Regenerate starts, with the thread as it stands and the turn it runs again. */
  noteRerun: (thread: M[], turnId: string | null) => void;
  /** Call as any other request starts. */
  noteSend: () => void;
  /** Call when the host replaces the thread: what stood before is not to come back. */
  noteReplaced: () => void;
  /**
   * The thread to draw after the service refused a request, given the thread on
   * screen; `undefined` leaves it. A refused message is taken off. A refused
   * rerun asked a question the server holds: its thread comes back, or, on a
   * turn Continue carried on, is left for the host to draw from the store.
   */
  afterRefusal: (thread: M[], carriedOn: boolean) => M[] | undefined;
  /** Call with each streamed data part and the turn its request ran. */
  noteStreamedPart: (part: StreamedPart, turnId: string | null) => void;
  /** Call with the messages about to be drawn. */
  draw: <D extends DrawnMessage>(messages: D[]) => D[];
} {
  const rerunRef = useRef<{ before?: M[] } | undefined>(undefined);
  const [rerunTurnId, setRerunTurnId] = useState<string | null>(null);
  const [reviews, setReviews] = useState<ReadonlyMap<string, DraftReviewListParsed>>(() => new Map());

  const noteRerun = useCallback((thread: M[], turnId: string | null) => {
    rerunRef.current = { before: thread };
    setRerunTurnId(turnId);
  }, []);
  const noteSend = useCallback(() => {
    rerunRef.current = undefined;
    setRerunTurnId(null);
  }, []);
  const noteReplaced = useCallback(() => {
    if (rerunRef.current) rerunRef.current = {};
  }, []);
  const afterRefusal = useCallback((thread: M[], carriedOn: boolean) => {
    if (carriedOn) return undefined;
    if (rerunRef.current) return rerunRef.current.before;
    return thread[thread.length - 1]?.role === 'user' ? thread.slice(0, -1) : undefined;
  }, []);
  const noteStreamedPart = useCallback((part: StreamedPart, turnId: string | null) => {
    if (part.type !== DRAFT_REVIEW_PART_TYPE || !turnId) return;
    const review = extractDraftReview([part]);
    setReviews((held) => {
      const next = new Map(held);
      if (review) next.set(turnId, review);
      else next.delete(turnId);
      return next;
    });
  }, []);

  return {
    noteRerun,
    noteSend,
    noteReplaced,
    afterRefusal,
    noteStreamedPart,
    draw: (messages) => withDraftReviews(messages, reviews, rerunTurnId),
  };
}
