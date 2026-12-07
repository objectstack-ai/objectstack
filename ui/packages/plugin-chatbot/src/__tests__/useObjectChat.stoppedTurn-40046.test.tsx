/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40046 — the person's Stop reports the turn it ended, through
 * the real chat runtime.
 *
 * - The AI SDK's Stop never reaches `onError`: it ends the request through
 *   `onFinish({ isAbort: true })`. So `onStopped` is the only way a host
 *   hears of it, and it names the turn the stopped request was sent for.
 * - The stop the SDK makes itself on unmount reports nothing.
 * - A Regenerate after a Stop re-sends the stopped turn's id, so the server's
 *   per-turn dedup (ADR-0013 D1) answers from the store when the stopped
 *   answer was stored, instead of storing a second answer to the same
 *   question.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { sentTurnOf } from '../chat/stoppedTurn';
import { useObjectChat } from '../useObjectChat';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const API = 'https://example.test/api/v1/ai/agents/ask/chat';
const enc = new TextEncoder();
const sse = (chunk: unknown) => enc.encode(`data: ${JSON.stringify(chunk)}\n\n`);

/** A stream that starts an answer and then stalls until the request is aborted. */
function stallingStream(signal: AbortSignal | undefined): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(sse({ type: 'start' }));
      controller.enqueue(sse({ type: 'text-start', id: 't1' }));
      controller.enqueue(sse({ type: 'text-delta', id: 't1', delta: 'Looking at the deals' }));
      signal?.addEventListener('abort', () => {
        controller.error(new DOMException('The operation was aborted.', 'AbortError'));
      });
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
  });
}

function stubFetch() {
  const fetchMock = vi.fn(async (_url: unknown, init?: { signal?: AbortSignal }) => stallingStream(init?.signal));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const sentBody = (fetchMock: ReturnType<typeof stubFetch>, call: number) =>
  JSON.parse(((fetchMock.mock.calls[call] as unknown[])[1] as { body: string }).body) as {
    turnId?: string;
    messages: Array<{ id: string; role: string }>;
  };

describe('the turn a request names (objectstack#40046)', () => {
  it('a send names its top-level turn id, a resume the turn it resumes', () => {
    expect(sentTurnOf({ turnId: 'u1' })).toBe('u1');
    expect(sentTurnOf({ resume: { turnId: 'u0' } })).toBe('u0');
    expect(sentTurnOf({ resume: { turnId: 'u0' }, turnId: 'u1' })).toBe('u0');
    expect(sentTurnOf({})).toBeNull();
    expect(sentTurnOf(undefined)).toBeNull();
  });
});

describe('Stop through the chat runtime (objectstack#40046)', () => {
  it('reports the stopped turn to onStopped and never to onError', async () => {
    const fetchMock = stubFetch();
    const onStopped = vi.fn();
    const onError = vi.fn();
    const { result } = renderHook(() => useObjectChat({ api: API, conversationId: 'c1', onStopped, onError }));

    act(() => result.current.sendMessage('How many deals closed this month?'));
    await waitFor(() => expect(result.current.messages.some((m) => m.role === 'assistant')).toBe(true));
    const turnId = sentBody(fetchMock, 0).turnId;
    expect(turnId).toBeTruthy();

    act(() => result.current.stop());
    await waitFor(() => expect(onStopped).toHaveBeenCalledTimes(1));
    expect(onStopped).toHaveBeenCalledWith({ turnId });
    expect(onError).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });

  it('a Regenerate after Stop re-sends the stopped turn\'s id', async () => {
    const fetchMock = stubFetch();
    const { result } = renderHook(() => useObjectChat({ api: API, conversationId: 'c1', onStopped: vi.fn() }));

    act(() => result.current.sendMessage('How many deals closed this month?'));
    await waitFor(() => expect(result.current.messages.some((m) => m.role === 'assistant')).toBe(true));
    act(() => result.current.stop());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => {
      void result.current.reload();
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const first = sentBody(fetchMock, 0);
    const retry = sentBody(fetchMock, 1);
    expect(retry.turnId).toBe(first.turnId);
    // The same question, not a second user message.
    expect(retry.messages.filter((m) => m.role === 'user')).toHaveLength(1);
    // Let the second request settle inside this test, not the next one.
    act(() => result.current.stop());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });

  it('CONTROL: the stop the SDK makes on unmount reports nothing', async () => {
    stubFetch();
    const onStopped = vi.fn();
    const { result, unmount } = renderHook(() => useObjectChat({ api: API, conversationId: 'c1', onStopped }));

    act(() => result.current.sendMessage('How many deals closed this month?'));
    await waitFor(() => expect(result.current.isLoading).toBe(true));
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onStopped).not.toHaveBeenCalled();
  });
});
