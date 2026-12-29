/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40046 — the whole chain with real render timing: the person's
 * Stop through the real chat runtime → `onStopped` → `handleChatStop` → the
 * stored answer shown. Wired as the console's chat pane wires it
 * (`busyRef.current = isLoading` in render).
 *
 * The SDK ends a stopped request with `onFinish` right after it sets the
 * status to ready, before React has re-rendered: at that moment the host's
 * `isLoading` still reads true. A report made then is a report the host takes
 * for a busy chat, and it looks for nothing.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { useObjectChat } from '@object-ui/plugin-chatbot';
import { useReconcileOnError } from '../useReconcileOnError';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const API = 'https://x.test/api/v1/ai/agents/ask/chat';
const STORED_ANSWER = 'Four deals were closed this month.';
const enc = new TextEncoder();
const sse = (chunk: unknown) => enc.encode(`data: ${JSON.stringify(chunk)}\n\n`);

/** The chat POST stalls until aborted; the conversation GET answers with the stopped turn stored. */
function stubServer() {
  let sentTurnId: string | undefined;
  const gets: string[] = [];
  const fetchMock = vi.fn(async (input: unknown, init?: { body?: string; signal?: AbortSignal }) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith('/chat')) {
      sentTurnId = (JSON.parse(String(init?.body)) as { turnId?: string }).turnId;
      const signal = init?.signal;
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
    gets.push(url);
    return new Response(
      JSON.stringify({
        id: 'c1',
        messages: [
          { id: 'r1', role: 'user', content: 'How many deals closed this month?', turnId: sentTurnId },
          { id: 'r2', role: 'assistant', content: STORED_ANSWER, turnId: sentTurnId },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  return { gets };
}

/** The chat pane's wiring, in small. */
function usePane() {
  const reconcile = useReconcileOnError({ chatApi: API, conversationId: 'c1' });
  const chat = useObjectChat({
    api: API,
    conversationId: 'c1',
    onError: reconcile.handleChatError,
    onStopped: reconcile.handleChatStop,
  });
  useEffect(() => {
    reconcile.setMessagesRef.current = chat.setMessages;
  }, [chat.setMessages, reconcile.setMessagesRef]);
  reconcile.busyRef.current = chat.isLoading;
  return chat;
}

describe('Stop → onStopped → handleChatStop (objectstack#40046)', () => {
  it('shows the stopped turn\'s stored answer, once', async () => {
    const { gets } = stubServer();
    const { result } = renderHook(() => usePane());

    act(() => result.current.sendMessage('How many deals closed this month?'));
    await waitFor(() => expect(result.current.messages.some((m) => m.role === 'assistant')).toBe(true));
    act(() => result.current.stop());

    await waitFor(() => expect(gets).toHaveLength(1), { timeout: 3000 });
    await waitFor(() =>
      expect(result.current.messages.map((m) => [m.role, m.content])).toEqual([
        ['user', 'How many deals closed this month?'],
        ['assistant', STORED_ANSWER],
      ]),
    );
    expect(result.current.isLoading).toBe(false);
  });
});
