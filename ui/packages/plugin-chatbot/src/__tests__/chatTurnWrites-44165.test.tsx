/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44165 — a chat turn may have written, so whoever holds list rows
 * hears of it: when the turn finishes, fails or is stopped, and when the chat
 * closes while it runs. An approved write, in the chat or on the approvals page,
 * runs outside any turn and says so itself; a rejected one writes nothing.
 * Each asks for the rows on screen to be read again (objectstack#44385): no
 * action of the page stands behind it to refresh them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { subscribeActionWrites } from '@object-ui/core';
import type { ChatbotEnhancedMessage } from '../ChatbotEnhanced';
import { useHitlInChat } from '../useHitlInChat';
import { useObjectChat } from '../useObjectChat';
import { usePendingActions } from '../usePendingActions';

const heard = vi.fn();
/** What was heard that asks a list on screen to read again. */
const rereads = () => heard.mock.calls.filter(([write]) => write.reread).length;
let unsubscribe: () => void;

beforeEach(() => {
  heard.mockClear();
  unsubscribe = subscribeActionWrites(heard);
});
afterEach(() => {
  cleanup();
  unsubscribe();
  vi.unstubAllGlobals();
});

/** A chat whose one answer the test streams itself. */
function openTurn() {
  let answer!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (c) => { answer = c; } });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    init?.signal?.addEventListener('abort', () => {
      try { answer.error(new DOMException('Aborted', 'AbortError')); } catch { /* already closed */ }
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }));
  const chat = renderHook(() => useObjectChat({ api: 'https://example.test/api/v1/ai/agents/ask/chat', conversationId: 'c1' }));
  const send = (part: object) => answer.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(part)}\n\n`));
  return {
    chat,
    send,
    close: () => answer.close(),
    /** Ask, and wait until the answer is running; what was heard so far is forgotten. */
    async ask() {
      act(() => chat.result.current.sendMessage('Set the company to Acme'));
      await waitFor(() => expect(fetch).toHaveBeenCalled());
      await act(async () => {
        send({ type: 'start', messageId: 'a1' });
        send({ type: 'text-start', id: 't' });
        send({ type: 'text-delta', id: 't', delta: 'Working on it' });
      });
      await waitFor(() => expect(JSON.stringify(chat.result.current.messages)).toContain('Working on it'));
      expect(chat.result.current.isLoading).toBe(true);
      heard.mockClear();
    },
  };
}

describe('a chat turn tells who holds list rows (objectstack#44165)', () => {
  it('when it finishes, and not again while nothing runs', async () => {
    const turn = openTurn();
    await turn.ask();
    await act(async () => {
      turn.send({ type: 'text-end', id: 't' });
      turn.send({ type: 'finish' });
      turn.close();
    });
    await waitFor(() => expect(turn.chat.result.current.isLoading).toBe(false));
    expect(heard).toHaveBeenCalledTimes(1);
    turn.chat.unmount();
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('when it ends in an error', async () => {
    const turn = openTurn();
    await turn.ask();
    await act(async () => {
      turn.send({ type: 'error', errorText: 'The model stopped answering' });
      turn.close();
    });
    await waitFor(() => expect(turn.chat.result.current.error).toBeTruthy());
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('when it is stopped', async () => {
    const turn = openTurn();
    await turn.ask();
    await act(async () => turn.chat.result.current.stop());
    await waitFor(() => expect(turn.chat.result.current.isLoading).toBe(false));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('when its chat closes while it runs', async () => {
    const turn = openTurn();
    await turn.ask();
    turn.chat.unmount();
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('asks for one read a turn, at its end and not at its start (objectstack#44385)', async () => {
    const turn = openTurn();
    act(() => turn.chat.result.current.sendMessage('Set the company to Acme'));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => {
      turn.send({ type: 'start', messageId: 'a1' });
      turn.send({ type: 'text-start', id: 't' });
      turn.send({ type: 'text-delta', id: 't', delta: 'Working on it' });
    });
    await waitFor(() => expect(JSON.stringify(turn.chat.result.current.messages)).toContain('Working on it'));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(rereads()).toBe(0);
    await act(async () => {
      turn.send({ type: 'text-end', id: 't' });
      turn.send({ type: 'finish' });
      turn.close();
    });
    await waitFor(() => expect(turn.chat.result.current.isLoading).toBe(false));
    expect(rereads()).toBe(1);
  });

  it('CONTROL: a chat nobody asks anything says nothing', () => {
    openTurn().chat.unmount();
    expect(heard).not.toHaveBeenCalled();
  });
});

describe('a decision made in the chat (objectstack#44165)', () => {
  const messages = [{
    id: 'm1',
    role: 'assistant',
    content: '',
    toolInvocations: [{ toolCallId: 'tc1', toolName: 'action_update', state: 'approval-requested', args: {}, pendingActionId: 'pa1' }],
  }] as unknown as ChatbotEnhancedMessage[];

  /** Decide on the card while the decision route gives `reply`; answers how often a write was heard. */
  async function decide(approved: boolean, reply: () => Response) {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? reply() : new Response('', { status: 404 })));
    const { result } = renderHook(() => useHitlInChat({ messages }));
    await act(async () => result.current.decide('tc1', approved));
    return rereads();
  }

  it('tells of an approved write, with no turn after it', async () => {
    expect(await decide(true, () => Response.json({ status: 'executed' }))).toBe(1);
  });

  it('tells of one that failed or lost its answer: it may have written first', async () => {
    expect(await decide(true, () => Response.json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'no' } }, { status: 500 }))).toBe(1);
    expect(await decide(true, () => { throw new TypeError('network down'); })).toBe(2);
  });

  it('says nothing of a rejected one', async () => {
    expect(await decide(false, () => Response.json({ status: 'rejected', id: 'pa1' }))).toBe(0);
  });
});

describe('a decision made on the approvals page (objectstack#44165)', () => {
  /** Decide on a listed row while the decision route gives `reply`; what was heard is read when it has settled. */
  async function decide(decision: 'approve' | 'reject', reply: () => Response) {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return Response.json({ items: [], total: 0 });
      expect(heard).not.toHaveBeenCalled();
      return reply();
    }));
    const { result } = renderHook(() => usePendingActions({ pollInterval: 0 }));
    let settled!: PromiseSettledResult<unknown>;
    await act(async () => { [settled] = await Promise.allSettled([result.current[decision]('pa1')]); });
    return { status: settled.status, times: rereads() };
  }

  it('tells of an approved write', async () => {
    expect(await decide('approve', () => Response.json({ status: 'executed' }))).toEqual({ status: 'fulfilled', times: 1 });
  });

  it('tells of one that failed, and still throws', async () => {
    expect(await decide('approve', () => Response.json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'no' } }, { status: 500 })))
      .toEqual({ status: 'rejected', times: 1 });
  });

  it('tells of one that lost its answer', async () => {
    expect(await decide('approve', () => { throw new TypeError('network down'); })).toEqual({ status: 'rejected', times: 1 });
  });

  it('says nothing of a rejected one', async () => {
    expect(await decide('reject', () => Response.json({ status: 'rejected', id: 'pa1' }))).toEqual({ status: 'fulfilled', times: 0 });
  });
});
