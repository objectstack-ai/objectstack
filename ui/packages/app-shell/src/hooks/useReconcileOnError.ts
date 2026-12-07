/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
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
 */
export interface ReconcileOnError {
  /** True when the last stream error was reconciled away (turn had completed). */
  errorSuppressed: boolean;
  /** Wire as `useObjectChat({ onError })`. */
  handleChatError: (err: Error) => Promise<void>;
  /**
   * Assign `ref.current = setMessages` from `useObjectChat` (API mode) so the
   * thread can be re-hydrated from the server on a reconcilable failure.
   */
  setMessagesRef: React.MutableRefObject<((m: unknown[]) => void) | undefined>;
  /**
   * Wire as `useObjectChat({ onStopped })`: after the person's Stop, show the
   * stopped turn's answer once the server has stored it (objectstack#40046).
   */
  handleChatStop: (stopped: { turnId: string | null }) => void;
  /**
   * Assign `ref.current = isLoading` from `useObjectChat`: while another
   * request runs, a look after a Stop applies nothing and ends the looking.
   */
  busyRef: React.MutableRefObject<boolean>;
  /**
   * Call when a fresh turn is sent, to clear any prior suppression. It also
   * ends any looking for a stopped turn's answer: the thread has moved on.
   */
  resetSuppression: () => void;
}

export function useReconcileOnError(opts: {
  /** The agent chat endpoint, e.g. `${apiBase}/agents/:name/chat`. */
  chatApi?: string;
  /** Active conversation id (no reconciliation possible without one). */
  conversationId?: string;
}): ReconcileOnError {
  const { chatApi, conversationId } = opts;
  const [errorSuppressed, setErrorSuppressed] = useState(false);
  const setMessagesRef = useRef<((m: unknown[]) => void) | undefined>(undefined);

  const handleChatError = useCallback(
    async (_err: Error) => {
      // A request rejected BEFORE any reply streamed (429 rate-limit, 5xx, or a
      // network failure — tagged `notSent` by sendAwareFetch) never reached the
      // server: there is no completed turn to reconcile and NOTHING to suppress.
      // Surfacing it is the whole point — the composer shows the error + restores
      // the input (useObjectChat already rolled back the optimistic user bubble).
      // Without this guard, a 429 after a few turns looked like a completed turn
      // (the thread still ends with the PREVIOUS assistant reply) and got
      // silently reconciled away — the reported "message vanished, no error".
      if ((_err as { notSent?: boolean })?.notSent) {
        setErrorSuppressed(false);
        return;
      }
      const aiBase = chatApi?.replace(/\/agents\/[^/]+\/chat$/, '');
      if (!conversationId || !aiBase) {
        setErrorSuppressed(false);
        return;
      }
      try {
        const conv = await fetchConversation(aiBase, conversationId);
        const ui = toUIMessages(conv?.messages);
        if (isReconcilableCompletedTurn(ui) && setMessagesRef.current) {
          // No assertion here: `toUIMessages` returns `HydratedUIMessage[]`, which
          // widens to the sink's `unknown[]` on its own. Asserting would erase the
          // diagnostic on this exact seam if either side is ever tightened
          // (objectui#8379; the class of objectui#4424 / #8342).
          setMessagesRef.current(ui);
          setErrorSuppressed(true);
          return;
        }
      } catch {
        /* fall through to the normal error banner */
      }
      setErrorSuppressed(false);
    },
    [conversationId, chatApi],
  );

  // objectstack#40046 — the looks after a Stop. One run at a time: each Stop,
  // send, conversation switch or unmount bumps the run, and a look belonging
  // to an older run applies nothing and schedules nothing.
  const busyRef = useRef(false);
  const stopRunRef = useRef(0);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const endStopReconcile = useCallback(() => {
    stopRunRef.current += 1;
    if (stopTimerRef.current !== undefined) clearTimeout(stopTimerRef.current);
    stopTimerRef.current = undefined;
  }, []);

  const handleChatStop = useCallback(
    ({ turnId }: { turnId: string | null }) => {
      endStopReconcile();
      const aiBase = chatApi?.replace(/\/agents\/[^/]+\/chat$/, '');
      if (!turnId || !conversationId || !aiBase) return;
      const run = stopRunRef.current;
      const look = async (attempt: number): Promise<void> => {
        stopTimerRef.current = undefined;
        if (run !== stopRunRef.current || busyRef.current) return;
        try {
          const ui = toUIMessages((await fetchConversation(aiBase, conversationId))?.messages);
          if (run !== stopRunRef.current || busyRef.current) return;
          if (isStoredAnswerOfTurn(ui, turnId) && setMessagesRef.current) {
            setMessagesRef.current(ui);
            return;
          }
        } catch {
          /* not there yet as far as we can tell: look again */
        }
        if (run !== stopRunRef.current) return;
        const next = attempt + 1;
        if (next >= STOP_RECONCILE_DELAYS_MS.length) return;
        stopTimerRef.current = setTimeout(() => void look(next), STOP_RECONCILE_DELAYS_MS[next]);
      };
      const first = STOP_RECONCILE_DELAYS_MS[0] ?? 0;
      if (first > 0) stopTimerRef.current = setTimeout(() => void look(0), first);
      else void look(0);
    },
    [conversationId, chatApi, endStopReconcile],
  );

  // A conversation switch or an unmount ends the looking. Refs only, so the
  // effect keys on the conversation and never on a callback's identity.
  useEffect(
    () => () => {
      stopRunRef.current += 1;
      if (stopTimerRef.current !== undefined) clearTimeout(stopTimerRef.current);
      stopTimerRef.current = undefined;
    },
    [conversationId, chatApi],
  );

  const resetSuppression = useCallback(() => {
    setErrorSuppressed(false);
    endStopReconcile();
  }, [endStopReconcile]);

  return { errorSuppressed, handleChatError, setMessagesRef, handleChatStop, busyRef, resetSuppression };
}
