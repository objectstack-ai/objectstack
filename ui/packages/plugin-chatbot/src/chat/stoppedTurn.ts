/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useCallback, useRef } from 'react';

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
}

export function useStoppedTurn(
  chatRef: { readonly current: StoppableChat | null },
  onStopped: ((stopped: StoppedTurn) => void) | undefined,
): StoppedTurnWiring {
  const sentTurnRef = useRef<string | null>(null);
  const stopRequestedRef = useRef(false);
  const onStoppedRef = useRef(onStopped);
  onStoppedRef.current = onStopped;

  const recordSent = useCallback((body: Record<string, unknown>) => {
    sentTurnRef.current = sentTurnOf(body);
    // A new request: a Stop pressed before an earlier one left (which never
    // reaches `onFinish`) is not this request's.
    stopRequestedRef.current = false;
  }, []);

  const onFinish = useCallback(({ isAbort }: { isAbort: boolean }) => {
    const requested = stopRequestedRef.current;
    stopRequestedRef.current = false;
    if (!isAbort || !requested) return;
    onStoppedRef.current?.({ turnId: sentTurnRef.current });
  }, []);

  const stop = useCallback(() => {
    const chat = chatRef.current;
    if (!chat) return;
    if (chat.status === 'submitted' || chat.status === 'streaming') stopRequestedRef.current = true;
    void chat.stop();
  }, [chatRef]);

  return { recordSent, onFinish, stop };
}
