/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
 * - objectstack#45717: the drafts a turn saved are listed under that turn's
 *   answer alone, whatever thread the host draws after the Stop.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { DRAFT_REVIEW_PART_TYPE } from '@objectstack/spec/ai';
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
function stallingStream(signal: AbortSignal | undefined, ...parts: unknown[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(sse({ type: 'start' }));
      controller.enqueue(sse({ type: 'text-start', id: 't1' }));
      controller.enqueue(sse({ type: 'text-delta', id: 't1', delta: 'Looking at the deals' }));
      for (const part of parts) controller.enqueue(sse(part));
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

function stubFetch(...parts: unknown[]) {
  const fetchMock = vi.fn(async (_url: unknown, init?: { signal?: AbortSignal }) => stallingStream(init?.signal, ...parts));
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

describe('the drafts a turn saved, once the host draws another thread (objectstack#45717)', () => {
  const DRAFTS = {
    drafts: [
      {
        type: 'object',
        name: 'acme_invoice',
        package: 'acme',
        version: 'v1',
        verdict: { publishable: true, refusals: [], advisories: [] },
        verdictRead: 'turn-end',
        review: { changes: '/studio/acme/data?changes=review', item: '/studio/acme/metadata/object/acme_invoice?review=1' },
      },
    ],
  };
  const text = (value: string) => [{ type: 'text', text: value }];

  /** Ask, read the drafts, stop: the chat holds the turn's list. */
  async function stoppedWithDrafts() {
    const fetchMock = stubFetch({ type: DRAFT_REVIEW_PART_TYPE, id: 'draft-review', data: DRAFTS });
    const { result } = renderHook(() => useObjectChat({ api: API, conversationId: 'c1' }));
    act(() => result.current.sendMessage('Build me invoicing.'));
    await waitFor(() => expect(result.current.messages[1]?.draftReview).toBeDefined());
    act(() => result.current.stop());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    return { fetchMock, result, turnId: sentBody(fetchMock, 0).turnId! };
  }

  it('its own answers carry the list once, on the last one, and what is sent next does not', async () => {
    const { fetchMock, result, turnId } = await stoppedWithDrafts();
    act(() =>
      result.current.setMessages!([
        { id: 'r1', role: 'user', parts: text('Build me invoicing.'), turnId },
        { id: 'r2', role: 'assistant', parts: text('Half of it.'), turnId },
        { id: 'r3', role: 'assistant', parts: text('The rest.'), turnId },
      ]),
    );
    expect(result.current.messages.map((m) => m.draftReview?.drafts[0].name)).toEqual([undefined, undefined, 'acme_invoice']);
    act(() => result.current.sendMessage('Thanks.'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.stringify(sentBody(fetchMock, 1))).not.toContain(DRAFT_REVIEW_PART_TYPE);
    act(() => result.current.stop());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });

  it('a turn with no answer in the thread carries it once an answer is there', async () => {
    const { result, turnId } = await stoppedWithDrafts();
    const asked = { id: 'r1', role: 'user', parts: text('Build me invoicing.'), turnId };
    act(() => result.current.setMessages!([asked]));
    expect(result.current.messages.map((m) => m.draftReview)).toEqual([undefined]);
    act(() => result.current.setMessages!([asked, { id: 'r2', role: 'assistant', parts: text('Done.'), turnId }]));
    expect(result.current.messages[1].draftReview?.drafts).toHaveLength(1);
  });

  it('a Continue of the redrawn turn keeps it while the rest streams', async () => {
    const { result, turnId } = await stoppedWithDrafts();
    act(() =>
      result.current.setMessages!([
        { id: 'r1', role: 'user', parts: text('Build me invoicing.'), turnId },
        { id: 'r2', role: 'assistant', parts: text('Half of it.'), turnId },
      ]),
    );
    // Nothing of the new stream is in when the request starts: the list drawn is the kept one.
    act(() => result.current.resumeTurn!(turnId));
    expect(result.current.messages[1]).toMatchObject({ streaming: true, draftReview: { drafts: [{ name: 'acme_invoice' }] } });
    act(() => result.current.stop());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });

  it('another conversation and a cleared chat carry none', async () => {
    const { result } = await stoppedWithDrafts();
    act(() =>
      result.current.setMessages!([
        { id: 'o1', role: 'user', parts: text('How many deals?'), turnId: 'other' },
        { id: 'o2', role: 'assistant', parts: text('Twelve.'), turnId: 'other' },
        { id: 'o3', role: 'assistant', parts: text('A row with no turn.'), turnId: null },
      ]),
    );
    expect(result.current.messages).toHaveLength(3);
    expect(result.current.messages.some((m) => m.draftReview)).toBe(false);
    act(() => result.current.clear());
    expect(result.current.messages).toEqual([]);
  });
});
