/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { TURN_END_PART_TYPE } from '@objectstack/spec/ai';
import { holdsTurnEnd, resumeSentOf, type ResumedAnswer, type SentTurn } from './conversationWindow';

/**
 * objectstack#40046 — tell the host which turn the person's Stop ended, so it
 * can look for that turn's answer in the store.
 *
 * The server keeps working after a Stop: it stores the final answer before it
 * streams it, so an answer the person stopped can still land in the
 * conversation a few seconds later. The AI SDK's `stop()` never reaches
 * `onError` (ai@7 `AbstractChat.makeRequest` treats the abort as expected and
 * ends the request through `onFinish({ isAbort: true })`), so a host that
 * reconciles only on errors never looks, the person sees no answer, asks
 * again, and the thread holds two.
 *
 * Only the person's Stop reports: the SDK also calls `stop()` itself when the
 * chat unmounts, and that is no turn the person ended.
 *
 * The report waits for the render that shows the chat idle. The SDK calls
 * `onFinish` right after it sets the status to ready, before React has
 * re-rendered, so a host reading `isLoading` at that moment still reads the
 * stopped request as running and takes the chat for busy. Reported from an
 * effect once `isLoading` is false (`useReportStoppedTurn`), the host sees
 * what the person sees. A new request before then drops the report: the
 * thread has moved on.
 */
export interface StoppedTurn {
  /**
   * The turn the stopped request was sent for, exactly as the request named
   * it: a resume's `resume.turnId`, otherwise the top-level `turnId` that
   * `withTurnId` stamped. `null` when the request named none.
   */
  turnId: string | null;
  /**
   * Set when the request was a resume (Continue), or a Retry or Regenerate
   * after one: whether `messages`, the conversation as read from the store,
   * hold the answer THAT resume gave. A resumed turn keeps its turn id and its
   * earlier answer, so the turn id alone finds the answer the person had before
   * pressing Continue.
   */
  resumedAnswerIn?: (messages: readonly StoredMessage[]) => boolean;
  /**
   * Set on a Retry or Regenerate of a turn that Continue carried on, which has
   * more than one answer. The server gives the last one alone, as text, so when
   * the request has ended, in whatever way, the store holds the turn and the
   * screen does not: a host draws the conversation as it reads it.
   */
  carriedOn?: true;
}

/** A message of the conversation as read from the store, in the chat runtime's parts. */
interface StoredMessage {
  turnId?: string | null;
  parts: ReadonlyArray<{ type: string; text?: unknown; data?: unknown }>;
}

/** Text to compare: the live stream and the store space and split one answer differently. */
const wordsOf = (text: unknown): string => String(text ?? '').replace(/\s+/g, '');

/** The answer a request carries on, or `undefined` for one that is no resume. */
export function resumedAnswerOf(
  body: Record<string, unknown> | undefined,
  messages: ReadonlyArray<StoredMessage & { role: string }>,
): ResumedAnswer | undefined {
  if (typeof body?.resume !== 'object' || body.resume === null) return undefined;
  const resumed: ResumedAnswer = { words: '', endedWords: '' };
  const answer = messages.slice(messages.map((message) => message.role).lastIndexOf('user') + 1);
  for (const part of answer.flatMap((message) => message.parts)) {
    if (part.type === 'text') resumed.words += wordsOf(part.text);
    if (part.type === TURN_END_PART_TYPE) {
      resumed.turnEnd = part.data;
      resumed.endedWords = resumed.words;
    }
  }
  return resumed;
}

/**
 * Whether the stored conversation ends on the answer a resume gave: the turn
 * holds an end it did not have when Continue was pressed (`holdsTurnEnd`, the
 * rule the conversation window reads by), and that end closes words the answer
 * did not have either. The second half is needed because the server also
 * rewrites the end in place, on the earlier answer: when it takes the resume,
 * and when the person stops it. The words are compared up to the last end on
 * the screen as well: the text an earlier resume left when it broke off is on
 * the screen alone, never in the stored answer. An end after a tool step closes
 * no answer.
 */
function holdsResumedAnswer(messages: readonly StoredMessage[], sent: SentTurn): boolean {
  const { resumed } = sent;
  const last = messages[messages.length - 1];
  if (!resumed || !last || last.turnId !== sent.turnId) return false;
  let words = '';
  let ended: { words: string; turnEnd: unknown } | undefined;
  for (const part of last.parts) {
    if (part.type === 'text') words += wordsOf(part.text);
    else if (part.type.startsWith('tool-') || part.type === 'dynamic-tool') words = '';
    else if (part.type === TURN_END_PART_TYPE) ended = { words, turnEnd: part.data };
  }
  return (
    ended !== undefined &&
    holdsTurnEnd([{ turnId: last.turnId, turnEnd: ended.turnEnd }], sent) &&
    ended.words !== '' &&
    !resumed.words.endsWith(ended.words) &&
    !resumed.endedWords.endsWith(ended.words)
  );
}

/** The turn a request body names, read the way the server reads it. */
export function sentTurnOf(body: Record<string, unknown> | undefined): string | null {
  const resume = body?.resume;
  if (typeof resume === 'object' && resume !== null) {
    const resumed = (resume as { turnId?: unknown }).turnId;
    return typeof resumed === 'string' && resumed.length > 0 ? resumed : null;
  }
  const turnId = body?.turnId;
  return typeof turnId === 'string' && turnId.length > 0 ? turnId : null;
}

interface StoppableChat {
  status?: string;
  stop: () => unknown;
}

export interface StoppedTurnWiring {
  /** Call with each request as it is sent (`prepareSendMessagesRequest`). */
  recordSent: (sent: SentTurn, carriedOn: boolean) => void;
  /** The turn of the last request sent. */
  sentTurnRef: { readonly current: StoppedTurn };
  /** Pass as `useChat({ onFinish })`. */
  onFinish: (event: { isAbort: boolean; isError?: boolean }) => void;
  /** The person's Stop: hand out in place of the SDK's own `stop`. */
  stop: () => void;
  /** Bumped when a report is waiting; read by `useReportStoppedTurn`. */
  pending: number;
  /** Makes the waiting report, if any (refs only, so its identity never matters). */
  reportRef: { readonly current: () => void };
}

export function useStoppedTurn(
  chatRef: { readonly current: StoppableChat | null },
  onStopped: ((stopped: StoppedTurn) => void) | undefined,
  onRerunEnd?: (turn: StoppedTurn) => void,
): StoppedTurnWiring {
  const sentTurnRef = useRef<StoppedTurn>({ turnId: null });
  const stopRequestedRef = useRef(false);
  const waitingRef = useRef<{ turn: StoppedTurn; stopped: boolean } | null>(null);
  const [pending, setPending] = useState(0);
  const onStoppedRef = useRef(onStopped);
  onStoppedRef.current = onStopped;
  const onRerunEndRef = useRef(onRerunEnd);
  onRerunEndRef.current = onRerunEnd;

  const recordSent = useCallback((sent: SentTurn, carriedOn: boolean) => {
    const resume = resumeSentOf(sent);
    sentTurnRef.current = {
      turnId: sent.turnId,
      ...(resume ? { resumedAnswerIn: (messages) => holdsResumedAnswer(messages, resume) } : {}),
      ...(carriedOn ? { carriedOn } : {}),
    };
    // A new request: a Stop pressed before an earlier one left (which never
    // reaches `onFinish`) is not this request's, and a Stop still waiting to
    // be reported is about a thread that has moved on.
    stopRequestedRef.current = false;
    waitingRef.current = null;
  }, []);

  const onFinish = useCallback(({ isAbort, isError }: { isAbort: boolean; isError?: boolean }) => {
    const requested = stopRequestedRef.current;
    stopRequestedRef.current = false;
    const turn = sentTurnRef.current;
    // An error is reported by `onError`, which names the turn too.
    if (isAbort ? !requested : isError || !turn.carriedOn) return;
    waitingRef.current = { turn, stopped: isAbort };
    setPending((n) => n + 1);
  }, []);

  const reportRef = useRef(() => {
    const waiting = waitingRef.current;
    waitingRef.current = null;
    if (waiting) (waiting.stopped ? onStoppedRef : onRerunEndRef).current?.(waiting.turn);
  });

  const stop = useCallback(() => {
    const chat = chatRef.current;
    if (!chat) return;
    if (chat.status === 'submitted' || chat.status === 'streaming') stopRequestedRef.current = true;
    void chat.stop();
  }, [chatRef]);

  return { recordSent, sentTurnRef, onFinish, stop, pending, reportRef };
}

/**
 * Make a waiting report from the first render that shows the chat idle (see
 * the module note). Call after `isLoading` is known.
 */
export function useReportStoppedTurn(wiring: Pick<StoppedTurnWiring, 'pending' | 'reportRef'>, isLoading: boolean): void {
  const { pending, reportRef } = wiring;
  useEffect(() => {
    if (!isLoading) reportRef.current();
  }, [isLoading, pending, reportRef]);
}
