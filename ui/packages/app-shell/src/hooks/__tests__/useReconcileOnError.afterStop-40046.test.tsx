/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40046 — after the person's Stop, the console looks for the
 * stopped turn's answer in the store and shows it once it is there, so the
 * person is not left asking again for an answer the server already stored.
 *
 * The store rows go through the real `toUIMessages` and the real
 * `isStoredAnswerOfTurn`; only the GET is stubbed.
 */
import { renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const API = 'https://x/api/v1/ai/agents/ask/chat';

const row = (id: string, role: string, content: string, turnId: string) => ({ id, role, content, turnId });
const EARLIER = [row('r1', 'user', 'how many open deals?', 'u0'), row('r2', 'assistant', 'Twelve.', 'u0')];
const STOPPED_ASKED = [...EARLIER, row('r3', 'user', 'and closed this month?', 'u1')];
const STOPPED_ANSWERED = [...STOPPED_ASKED, row('r4', 'assistant', 'Four were closed this month.', 'u1')];

const fetchConversation = vi.fn();

/**
 * Fresh modules per test: ui unit tests share a module cache across files,
 * and a sibling file mocks `reconcileTurn`, which this file needs real.
 */
async function load() {
  vi.resetModules();
  vi.doMock('../useChatConversation', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../useChatConversation')>()),
    fetchConversation,
  }));
  vi.doUnmock('../../console/ai/reconcileTurn');
  return import('../useReconcileOnError');
}

/** Store answers, one per look, the last one repeated. */
function storeAnswers(...answers: unknown[][]) {
  let call = 0;
  fetchConversation.mockImplementation(async () => {
    const messages = answers[Math.min(call, answers.length - 1)];
    call += 1;
    return { id: 'c1', messages };
  });
}

/** Run every pending look (timers plus the GET's promise). */
async function flushLooks() {
  for (let i = 0; i < 20; i += 1) {
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchConversation.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock('../useChatConversation');
});

describe('after Stop (objectstack#40046)', () => {
  it('shows the stopped turn\'s answer as soon as the store holds it', async () => {
    const { useReconcileOnError } = await load();
    storeAnswers(STOPPED_ANSWERED);
    const setMessages = vi.fn();
    const { result } = renderHook(() => useReconcileOnError({ chatApi: API, conversationId: 'c1' }));
    result.current.setMessagesRef.current = setMessages;

    await act(async () => {
      result.current.handleChatStop({ turnId: 'u1' });
    });
    await flushLooks();

    expect(fetchConversation).toHaveBeenCalledWith('https://x/api/v1/ai', 'c1');
    expect(fetchConversation).toHaveBeenCalledTimes(1);
    expect(setMessages).toHaveBeenCalledTimes(1);
    const shown = setMessages.mock.calls[0][0] as Array<{ role: string; turnId?: string }>;
    // The stored answer appears once, after its question.
    expect(shown.map((m) => [m.role, m.turnId])).toEqual([
      ['user', 'u0'], ['assistant', 'u0'], ['user', 'u1'], ['assistant', 'u1'],
    ]);
    // A Stop is no error: nothing is suppressed.
    expect(result.current.errorSuppressed).toBe(false);
  });

  it('keeps looking while the server is still finishing, then shows it', async () => {
    const { useReconcileOnError, STOP_RECONCILE_DELAYS_MS } = await load();
    storeAnswers(STOPPED_ASKED, STOPPED_ASKED, STOPPED_ANSWERED);
    const setMessages = vi.fn();
    const { result } = renderHook(() => useReconcileOnError({ chatApi: API, conversationId: 'c1' }));
    result.current.setMessagesRef.current = setMessages;

    await act(async () => {
      result.current.handleChatStop({ turnId: 'u1' });
    });
    await flushLooks();

    expect(fetchConversation).toHaveBeenCalledTimes(3);
    expect(setMessages).toHaveBeenCalledTimes(1);
    expect(STOP_RECONCILE_DELAYS_MS.length).toBeGreaterThan(3);
  });

  it('never takes an earlier turn\'s answer for the stopped one, and stops looking after the last look', async () => {
    const { useReconcileOnError, STOP_RECONCILE_DELAYS_MS } = await load();
    // The store still ends on the PREVIOUS answer: taking it would drop the
    // question just asked.
    storeAnswers(EARLIER);
    const setMessages = vi.fn();
    const { result } = renderHook(() => useReconcileOnError({ chatApi: API, conversationId: 'c1' }));
    result.current.setMessagesRef.current = setMessages;

    await act(async () => {
      result.current.handleChatStop({ turnId: 'u1' });
    });
    await flushLooks();

    expect(setMessages).not.toHaveBeenCalled();
    expect(fetchConversation).toHaveBeenCalledTimes(STOP_RECONCILE_DELAYS_MS.length);
  });

  it('a new send ends the looking: a later stored answer is not pushed over the new turn', async () => {
    const { useReconcileOnError } = await load();
    storeAnswers(STOPPED_ASKED, STOPPED_ANSWERED);
    const setMessages = vi.fn();
    const { result } = renderHook(() => useReconcileOnError({ chatApi: API, conversationId: 'c1' }));
    result.current.setMessagesRef.current = setMessages;

    await act(async () => {
      result.current.handleChatStop({ turnId: 'u1' });
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchConversation).toHaveBeenCalledTimes(1);
    act(() => result.current.resetSuppression());
    await flushLooks();

    expect(fetchConversation).toHaveBeenCalledTimes(1);
    expect(setMessages).not.toHaveBeenCalled();
  });

  it('while another request runs (Regenerate, Continue) nothing is applied and the looking ends', async () => {
    const { useReconcileOnError } = await load();
    storeAnswers(STOPPED_ANSWERED);
    const setMessages = vi.fn();
    const { result } = renderHook(() => useReconcileOnError({ chatApi: API, conversationId: 'c1' }));
    result.current.setMessagesRef.current = setMessages;
    result.current.busyRef.current = true;

    await act(async () => {
      result.current.handleChatStop({ turnId: 'u1' });
    });
    await flushLooks();

    expect(setMessages).not.toHaveBeenCalled();
  });

  it('an unknown turn, or no conversation, asks nothing', async () => {
    const { useReconcileOnError } = await load();
    storeAnswers(STOPPED_ANSWERED);
    const { result, rerender } = renderHook(
      ({ conversationId }: { conversationId?: string }) => useReconcileOnError({ chatApi: API, conversationId }),
      { initialProps: { conversationId: 'c1' as string | undefined } },
    );
    await act(async () => {
      result.current.handleChatStop({ turnId: null });
    });
    rerender({ conversationId: undefined });
    await act(async () => {
      result.current.handleChatStop({ turnId: 'u1' });
    });
    await flushLooks();
    expect(fetchConversation).not.toHaveBeenCalled();
  });

  it('unmounting ends the looking', async () => {
    const { useReconcileOnError } = await load();
    storeAnswers(STOPPED_ASKED);
    const { result, unmount } = renderHook(() => useReconcileOnError({ chatApi: API, conversationId: 'c1' }));
    result.current.setMessagesRef.current = vi.fn();
    await act(async () => {
      result.current.handleChatStop({ turnId: 'u1' });
    });
    await act(async () => {
      await Promise.resolve();
    });
    const looks = fetchConversation.mock.calls.length;
    unmount();
    await flushLooks();
    expect(fetchConversation).toHaveBeenCalledTimes(looks);
  });
});

describe('after a dropped stream (objectstack#40245)', () => {
  it('shows the banner, then the answer the server stored after the drop', async () => {
    const { useReconcileOnError } = await load();
    storeAnswers(STOPPED_ASKED, STOPPED_ASKED, STOPPED_ANSWERED);
    const setMessages = vi.fn();
    const { result } = renderHook(() => useReconcileOnError({ chatApi: API, conversationId: 'c1' }));
    result.current.setMessagesRef.current = setMessages;

    await act(async () => {
      await result.current.handleChatError(new Error('stream dropped'));
    });
    expect(result.current.errorSuppressed).toBe(false);
    expect(setMessages).not.toHaveBeenCalled();

    await flushLooks();
    expect(fetchConversation).toHaveBeenCalledTimes(3);
    expect(setMessages).toHaveBeenCalledTimes(1);
    expect(result.current.errorSuppressed).toBe(true);
  });

  it('a thread that ends on a tool step has no answer yet, after a drop and after a Stop', async () => {
    const call = { type: 'tool-call', toolCallId: 'c1', toolName: 'search_knowledge', input: {} };
    const output = { type: 'text', value: 'found' };
    const STEPPED = [
      ...STOPPED_ASKED,
      { id: 'r4', role: 'assistant', content: [{ type: 'text', text: '(called search_knowledge)' }, call], turnId: 'u1' },
      { id: 'r5', role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c1', toolName: 'search_knowledge', output }], turnId: 'u1' },
    ];
    const ANSWERED = [...STEPPED, row('r6', 'assistant', 'Four were closed this month.', 'u1')];
    for (const leave of ['drop', 'stop'] as const) {
      fetchConversation.mockReset();
      const { useReconcileOnError } = await load();
      storeAnswers(STEPPED, STEPPED, ANSWERED);
      const setMessages = vi.fn();
      const { result, unmount } = renderHook(() => useReconcileOnError({ chatApi: API, conversationId: 'c1' }));
      result.current.setMessagesRef.current = setMessages;
      await act(async () => {
        if (leave === 'drop') await result.current.handleChatError(new Error('stream dropped'));
        else result.current.handleChatStop({ turnId: 'u1' });
      });
      expect(setMessages).not.toHaveBeenCalled();
      await flushLooks();
      expect(setMessages).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(setMessages.mock.calls[0][0])).toContain('Four were closed this month.');
      unmount();
    }
  });

  it('a new send ends the looking, and the banner state stays the send\'s', async () => {
    const { useReconcileOnError } = await load();
    storeAnswers(STOPPED_ASKED, STOPPED_ANSWERED);
    const setMessages = vi.fn();
    const { result } = renderHook(() => useReconcileOnError({ chatApi: API, conversationId: 'c1' }));
    result.current.setMessagesRef.current = setMessages;
    await act(async () => {
      await result.current.handleChatError(new Error('stream dropped'));
      result.current.resetSuppression();
    });
    await flushLooks();
    expect(fetchConversation).toHaveBeenCalledTimes(1);
    expect(setMessages).not.toHaveBeenCalled();
  });

  it('a request that was never sent asks nothing', async () => {
    const { useReconcileOnError } = await load();
    storeAnswers(STOPPED_ANSWERED);
    const { result } = renderHook(() => useReconcileOnError({ chatApi: API, conversationId: 'c1' }));
    await act(async () => {
      await result.current.handleChatError(Object.assign(new Error('429'), { notSent: true }));
    });
    await flushLooks();
    expect(fetchConversation).not.toHaveBeenCalled();
  });
});
