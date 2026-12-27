/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * Regression tests for AI-build chat send-failure handling. A rejected chat POST
 * (429 rate-limit / 5xx / network) used to vanish silently — the input cleared,
 * no message appeared, no error showed. These lock in the mechanism that makes a
 * failed send recoverable: the request is tagged (`notSent` + `status`) and the
 * optimistic user bubble is rolled back, so the composer can restore the text +
 * surface a clear error, and reconcile-on-error never suppresses it.
 *
 * objectstack#45716 — a refused Retry or Regenerate is no message: the thread it
 * was pressed on comes back, the question and the answer with it.
 */
import { renderHook, act, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, afterEach } from 'vitest';
import { useObjectChat, sendAwareFetch } from '../useObjectChat';

const API = 'https://example.test/api/v1/ai/agents/build/chat';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('sendAwareFetch', () => {
  it('tags a 429 with status + notSent and preserves the response body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"error":"rate_limited"}', { status: 429, statusText: 'Too Many Requests' })),
    );
    await expect(sendAwareFetch(API)).rejects.toMatchObject({ status: 429, notSent: true });
    await expect(sendAwareFetch(API)).rejects.toThrow(/rate_limited/);
  });

  it('tags a 5xx with status + notSent', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 503 })));
    await expect(sendAwareFetch(API)).rejects.toMatchObject({ status: 503, notSent: true });
  });

  it('tags a network failure as notSent (no status)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    await expect(sendAwareFetch(API)).rejects.toMatchObject({ notSent: true });
  });

  it('passes a 2xx response through untouched', async () => {
    const ok = new Response('hi', { status: 200 });
    vi.stubGlobal('fetch', vi.fn(async () => ok));
    await expect(sendAwareFetch(API)).resolves.toBe(ok);
  });
});

describe('useObjectChat send-failure (API mode)', () => {
  it('a 429 send calls onError with notSent+status and rolls back the optimistic user message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"error":"rate_limited"}', { status: 429 })),
    );
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useObjectChat({ api: API, conversationId: 'c1', onError }),
    );

    await act(async () => {
      result.current.sendMessage('please build me an app');
    });

    await waitFor(() => expect(onError).toHaveBeenCalled());
    const err = onError.mock.calls[0][0] as { notSent?: boolean; status?: number };
    expect(err.notSent).toBe(true);
    expect(err.status).toBe(429);

    // The never-sent turn must NOT linger as a "sent" user bubble.
    await waitFor(() => {
      expect(
        result.current.messages.find((m) => m.content === 'please build me an app'),
      ).toBeUndefined();
    });
  });

  it('a network failure also surfaces a notSent error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useObjectChat({ api: API, conversationId: 'c1', onError }),
    );

    await act(async () => {
      result.current.sendMessage('hi');
    });

    await waitFor(() => expect(onError).toHaveBeenCalled());
    expect((onError.mock.calls[0][0] as { notSent?: boolean }).notSent).toBe(true);
  });
});

describe('useObjectChat refused rerun (objectstack#45716)', () => {
  const restored = [
    { id: 'r1', role: 'user' as const, content: 'How are the deals?', turnId: 't1' },
    { id: 'r2', role: 'assistant' as const, content: 'Twelve are open.', turnId: 't1' },
  ];
  /** A service that holds each request until it is told to refuse it. */
  function mount(messages = restored) {
    let refuse = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => {
      refuse = () => resolve(new Response('Too many requests', { status: 429 }));
    })));
    const onError = vi.fn();
    const { result } = renderHook(() => useObjectChat({ api: API, conversationId: 'c1', initialMessages: messages, onError }));
    const settle = async () => {
      await act(async () => refuse());
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(onError).toHaveBeenCalled();
    };
    return { result, settle };
  }
  const contents = (result: { current: { messages: { content: string }[] } }) => result.current.messages.map((m) => m.content);

  it('the question and its answer come back as they were', async () => {
    const { result, settle } = mount();
    const before = result.current.messages;
    act(() => result.current.reload());
    await waitFor(() => expect(contents(result)).toEqual(['How are the deals?']));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await settle();
    expect(result.current.messages).toEqual(before);
    expect(result.current.error).toBeDefined();
  });

  it('a question nothing answered stays, and a message sent after it is still taken off', async () => {
    const { result, settle } = mount([restored[0]]);
    act(() => result.current.reload());
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await settle();
    expect(contents(result)).toEqual(['How are the deals?']);
    act(() => result.current.sendMessage('And next month?'));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await settle();
    expect(contents(result)).toEqual(['How are the deals?']);
  });

  it('a thread the host cleared while the request ran does not come back', async () => {
    const { result, settle } = mount();
    act(() => result.current.reload());
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    act(() => result.current.clear());
    await settle();
    expect(contents(result)).toEqual([]);
  });
});
