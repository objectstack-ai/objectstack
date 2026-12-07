/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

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
  /** Call with each request body as it is sent (`prepareSendMessagesRequest`). */
  recordSent: (body: Record<string, unknown>) => void;
  /** Pass as `useChat({ onFinish })`. */
  onFinish: (event: { isAbort: boolean }) => void;
  /** The person's Stop: hand out in place of the SDK's own `stop`. */
  stop: () => void;
  /** Bumped when a Stop is waiting to be reported; read by `useReportStoppedTurn`. */
  pending: number;
  /** Reports the waiting Stop, if any (refs only, so its identity never matters). */
  reportRef: { readonly current: () => void };
}

export function useStoppedTurn(
  chatRef: { readonly current: StoppableChat | null },
  onStopped: ((stopped: StoppedTurn) => void) | undefined,
): StoppedTurnWiring {
  const sentTurnRef = useRef<string | null>(null);
  const stopRequestedRef = useRef(false);
  const waitingRef = useRef<StoppedTurn | null>(null);
  const [pending, setPending] = useState(0);
  const onStoppedRef = useRef(onStopped);
  onStoppedRef.current = onStopped;

  const recordSent = useCallback((body: Record<string, unknown>) => {
    sentTurnRef.current = sentTurnOf(body);
    // A new request: a Stop pressed before an earlier one left (which never
    // reaches `onFinish`) is not this request's, and a Stop still waiting to
    // be reported is about a thread that has moved on.
    stopRequestedRef.current = false;
    waitingRef.current = null;
  }, []);

  const onFinish = useCallback(({ isAbort }: { isAbort: boolean }) => {
    const requested = stopRequestedRef.current;
    stopRequestedRef.current = false;
    if (!isAbort || !requested) return;
    waitingRef.current = { turnId: sentTurnRef.current };
    setPending((n) => n + 1);
  }, []);

  const reportRef = useRef(() => {
    const waiting = waitingRef.current;
    waitingRef.current = null;
    if (waiting) onStoppedRef.current?.(waiting);
  });

  const stop = useCallback(() => {
    const chat = chatRef.current;
    if (!chat) return;
    if (chat.status === 'submitted' || chat.status === 'streaming') stopRequestedRef.current = true;
    void chat.stop();
  }, [chatRef]);

  return { recordSent, onFinish, stop, pending, reportRef };
}

/**
 * Report a waiting Stop from the first render that shows the chat idle (see
 * the module note). Call after `isLoading` is known.
 */
export function useReportStoppedTurn(wiring: Pick<StoppedTurnWiring, 'pending' | 'reportRef'>, isLoading: boolean): void {
  const { pending, reportRef } = wiring;
  useEffect(() => {
    if (!isLoading) reportRef.current();
  }, [isLoading, pending, reportRef]);
}
