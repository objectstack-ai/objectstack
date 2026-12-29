/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
// Type-only, so it is erased and pulls no barrel closure into the hook.
import type { StoppedTurn } from '@object-ui/plugin-chatbot';
import { fetchConversation, toUIMessages } from './useChatConversation.js';
import { isReconcilableCompletedTurn, isStoredAnswerOfTurn } from '../console/ai/reconcileTurn.js';

/**
 * objectstack#40046 — how long after the person's Stop the console keeps
 * looking for the stopped turn's answer in the store: the wait before each
 * look, the first one at once, so the looks run at about 0, 2, 7, 17, 37
 * and 77 seconds after the Stop. The server finishes the model call it is in
 * and stores the answer before it would have streamed it, so the answer can
 * land well after the Stop; after the last look it stops asking.
 */
export const STOP_RECONCILE_DELAYS_MS: readonly number[] = [0, 2_000, 5_000, 10_000, 20_000, 40_000];

/**
 * ADR-0013 D2 — shared "reconcile a stream-transport failure instead of
 * blindly retrying" wiring, used by every chat surface (AiChatPage and the
 * console floating chatbot) so the behaviour is identical.
 *
 * objectstack#40245 — with live rounds the stream can drop while the answer is
 * being written; the server finishes that round and stores it afterwards. So
 * when the first look after an error finds no answer, the banner shows and the
 * same looks a Stop runs go on for the turn the stored thread ends on: its
 * answer, once stored, replaces the banner. When that first look fails, as it
 * does while the connection is down, they go on for the turn the broken request
 * named, by the rule a Stop reads by.
 *
 * The agent runtime persists the final assistant reply BEFORE it streams it
 * (framework `service-ai`), so a network drop AFTER the turn completed leaves a
 * complete reply server-side while the client only sees a stream error. On
 * error we GET the conversation and, if the turn actually finished
 * (`isReconcilableCompletedTurn`), re-hydrate the thread with the persisted
 * messages and suppress the scary "Response failed / Retry" banner — the
 * failure becomes a non-event. A genuinely-incomplete turn still surfaces
 * Retry, whose re-send is idempotent under D1 (same `turnId`).
 *
 * The AI SDK's Stop never reaches `onError` (objectstack#40046), so the same
 * reconcile is wired to the person's Stop as well: `handleChatStop` looks for
 * the stopped turn's answer in the store, a few times while the server may
 * still be finishing it, and shows it once it is there. It takes only an
 * answer the server stamped with the stopped turn's id, and gives up as soon
 * as another request runs (`busyRef`) or a new turn is sent.
 *
 * objectstack#44342 — after a Continue, both take only the answer that Continue
 * gave (`StoppedTurn.resumedAnswerIn`): the store still holds the turn's
 * earlier answer, and showing it would take the text streamed since off the
 * screen. A Retry or Regenerate of such a turn (`StoppedTurn.carriedOn`) is
 * given its last answer alone, so once it has ended, in whatever way, the
 * thread is drawn as the store holds it, with that answer or without it yet.
 * A message sent before that read is in drops it: the thread is then read again
 * when the next request has ended, until a read is drawn.
 */
export interface ReconcileOnError {
  /** True when the last stream error was reconciled away (turn had completed). */
  errorSuppressed: boolean;
  /** Wire as `useObjectChat({ onError })`. */
  handleChatError: (err: Error, turn?: StoppedTurn) => Promise<void>;
  /**
   * Assign `ref.current = setMessages` from `useObjectChat` (API mode) so the
   * thread can be re-hydrated from the server on a reconcilable failure.
   */
  setMessagesRef: React.MutableRefObject<((m: unknown[]) => void) | undefined>;
  /**
   * Wire as `useObjectChat({ onStopped })`: after the person's Stop, show the
   * stopped turn's answer once the server has stored it (objectstack#40046).
   * And as `onRerunEnd`: the same looks draw a carried-on turn (objectstack#44342).
   */
  handleChatStop: (stopped: StoppedTurn) => void;
  /**
   * Assign `ref.current = isLoading` from `useObjectChat`: while another
   * request runs, a look after a Stop applies nothing and ends the looking.
   */
  busyRef: React.MutableRefObject<boolean>;
  /**
   * Call from an effect with `isLoading` and the turn the thread ends on. An
   * answered request reaches no handler above, so this hears its end: a thread
   * still short of the store is read again (objectstack#44342).
   */
  handleChatLoading: (isLoading: boolean, turnId: string | null) => void;
  /**
   * Call when a fresh turn is sent, to clear any prior suppression. It also
   * ends any looking for a stopped turn's answer: the thread has moved on.
   */
  resetSuppression: () => void;
}

/** Whether a read is drawn as it is, answer or none: the request that ended was of a turn Continue carried on. */
const drawnAsStored = (ui: readonly { turnId?: string | null }[], turn: StoppedTurn | undefined): boolean =>
  turn?.carriedOn === true && ui[ui.length - 1]?.turnId === turn.turnId;

export function useReconcileOnError(opts: {
  /** The agent chat endpoint, e.g. `${apiBase}/agents/:name/chat`. */
  chatApi?: string;
  /** Active conversation id (no reconciliation possible without one). */
  conversationId?: string;
}): ReconcileOnError {
  const { chatApi, conversationId } = opts;
  const [errorSuppressed, setErrorSuppressed] = useState(false);
  const setMessagesRef = useRef<((m: unknown[]) => void) | undefined>(undefined);

  // objectstack#40046 — the looks after a Stop, and (#40245) after a dropped
  // stream. One run at a time: each Stop, error, send, conversation switch or
  // unmount bumps the run, and a look belonging to an older run applies nothing
  // and schedules nothing.
  const busyRef = useRef(false);
  const lookRunRef = useRef(0);
  const lookTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const endLooking = useCallback(() => {
    lookRunRef.current += 1;
    if (lookTimerRef.current !== undefined) clearTimeout(lookTimerRef.current);
    lookTimerRef.current = undefined;
  }, []);

  // objectstack#44342 — set while the thread is short of the store, after a
  // Retry of a carried-on turn: the last turn that ended since. A drawn read clears it.
  const shortOfStoreRef = useRef<StoppedTurn | undefined>(undefined);
  const noteEnded = useCallback((turn: StoppedTurn | undefined) => {
    if (turn?.turnId && (turn.carriedOn || shortOfStoreRef.current)) shortOfStoreRef.current = turn;
  }, []);

  /** Look for the turn's stored answer from look number `from` on, and show it once it is there. */
  const lookForAnswer = useCallback(
    (aiBase: string, conversation: string, turn: StoppedTurn, from: number, onShown?: () => void) => {
      endLooking();
      const run = lookRunRef.current;
      const schedule = (attempt: number): void => {
        const delay = STOP_RECONCILE_DELAYS_MS[attempt];
        if (delay === undefined) return;
        if (delay > 0) lookTimerRef.current = setTimeout(() => void look(attempt), delay);
        else void look(attempt);
      };
      const look = async (attempt: number): Promise<void> => {
        lookTimerRef.current = undefined;
        if (run !== lookRunRef.current || busyRef.current) return;
        try {
          const ui = toUIMessages((await fetchConversation(aiBase, conversation))?.messages);
          if (run !== lookRunRef.current || busyRef.current) return;
          const answered = isStoredAnswerOfTurn(ui, turn.turnId, turn.resumedAnswerIn);
          if ((answered || drawnAsStored(ui, turn)) && setMessagesRef.current) {
            setMessagesRef.current(ui);
            shortOfStoreRef.current = undefined;
            if (answered) {
              onShown?.();
              return;
            }
          }
        } catch {
          /* not there yet as far as we can tell: look again */
        }
        if (run === lookRunRef.current) schedule(attempt + 1);
      };
      schedule(from);
    },
    [endLooking],
  );

  const handleChatError = useCallback(
    async (_err: Error, sent?: StoppedTurn) => {
      endLooking();
      const run = lookRunRef.current;
      // A request rejected BEFORE any reply streamed (429 rate-limit, 5xx, or a
      // network failure — tagged `notSent` by sendAwareFetch) never reached the
      // server: there is no completed turn to reconcile and NOTHING to suppress.
      // Surfacing it is the whole point — the composer shows the error + restores
      // the input (useObjectChat already rolled back the optimistic user bubble).
      // Without this guard, a 429 after a few turns looked like a completed turn
      // (the thread still ends with the PREVIOUS assistant reply) and got
      // silently reconciled away — the reported "message vanished, no error".
      // A refused Retry of a carried-on turn has taken its answers off the
      // screen: they are drawn again, and the error stays. So with a refused
      // message, when the thread was short of the store before it.
      const refused = (_err as { notSent?: boolean })?.notSent === true;
      const turn = refused && !sent?.carriedOn ? shortOfStoreRef.current : sent;
      noteEnded(turn);
      if (refused && !turn) {
        setErrorSuppressed(false);
        return;
      }
      const aiBase = chatApi?.replace(/\/agents\/[^/]+\/chat$/, '');
      if (!conversationId || !aiBase) {
        setErrorSuppressed(false);
        return;
      }
      // The turn whose answer to look for next. It is the one the request named
      // when this read fails too, as it does while the connection is down.
      let unanswered = turn;
      try {
        const conv = await fetchConversation(aiBase, conversationId);
        const ui = toUIMessages(conv?.messages);
        // A resume that broke off, or a Retry of a carried-on turn, names its turn; a first run is asked as ever.
        const named = refused || turn?.resumedAnswerIn || turn?.carriedOn ? turn : undefined;
        // Another request runs since: this read is not drawn into it.
        if (run !== lookRunRef.current || busyRef.current) return;
        const completed = named
          ? isStoredAnswerOfTurn(ui, named.turnId, named.resumedAnswerIn)
          : isReconcilableCompletedTurn(ui);
        if ((completed || drawnAsStored(ui, named)) && setMessagesRef.current) {
          // No assertion here: `toUIMessages` returns `HydratedUIMessage[]`, which
          // widens to the sink's `unknown[]` on its own. Asserting would erase the
          // diagnostic on this exact seam if either side is ever tightened
          // (objectui#8379; the class of objectui#4424 / #8342).
          setMessagesRef.current(ui);
          shortOfStoreRef.current = undefined;
          if (completed) {
            setErrorSuppressed(!refused);
            return;
          }
        }
        unanswered = named ?? { turnId: ui[ui.length - 1]?.turnId ?? null };
      } catch {
        /* fall through to the normal error banner */
      }
      // The turn has no answer yet: the server may still be finishing it.
      if (unanswered?.turnId && run === lookRunRef.current) {
        lookForAnswer(aiBase, conversationId, unanswered, 1, () => setErrorSuppressed(!refused));
      }
      setErrorSuppressed(false);
    },
    [conversationId, chatApi, endLooking, noteEnded, lookForAnswer],
  );

  const handleChatStop = useCallback(
    (stopped: StoppedTurn) => {
      endLooking();
      noteEnded(stopped);
      const aiBase = chatApi?.replace(/\/agents\/[^/]+\/chat$/, '');
      if (!stopped.turnId || !conversationId || !aiBase) return;
      lookForAnswer(aiBase, conversationId, stopped, 0);
    },
    [conversationId, chatApi, endLooking, noteEnded, lookForAnswer],
  );

  // The run of looks as a request began: still that one when it has ended, no handler heard the end.
  const runAtSendRef = useRef<number | undefined>(undefined);
  const handleChatLoading = useCallback(
    (isLoading: boolean, turnId: string | null) => {
      if (isLoading) {
        runAtSendRef.current ??= lookRunRef.current;
        return;
      }
      const unheard = runAtSendRef.current === lookRunRef.current;
      runAtSendRef.current = undefined;
      if (unheard && shortOfStoreRef.current) handleChatStop({ turnId });
    },
    [handleChatStop],
  );

  // A conversation switch or an unmount ends the looking. Refs only, so the
  // effect keys on the conversation and never on a callback's identity.
  useEffect(
    () => () => {
      lookRunRef.current += 1;
      if (lookTimerRef.current !== undefined) clearTimeout(lookTimerRef.current);
      lookTimerRef.current = undefined;
    },
    [conversationId, chatApi],
  );

  const resetSuppression = useCallback(() => {
    setErrorSuppressed(false);
    endLooking();
  }, [endLooking]);

  return { errorSuppressed, handleChatError, setMessagesRef, handleChatStop, busyRef, handleChatLoading, resetSuppression };
}
