/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40047 — Stop tells the server to stop the turn.
 *
 * - The turn a Stop stops is the one the last chat request ran: its
 *   `conversationId` with its `turnId`, or `resume.turnId` on a resume.
 * - Through the real chat runtime, Stop sends
 *   `POST {base}/conversations/:id/turns/:turnId/stop` while the stream is
 *   still open, then closes the stream.
 * - The turn is labelled Stopped only on the server's word: an answered
 *   `stopped` / `already_stopped`, or a stored turn end with `stopped: true`
 *   after a reload. A refused stop, `already_ended`, or a host that names no
 *   stop base draws nothing.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SchemaRendererContext } from '@object-ui/react';
import { ChatbotEnhanced, type ChatbotEnhancedMessage } from '../ChatbotEnhanced';
import { toRuntimeMessages } from '../chatMessageAdapter';
import { inFlightTurnOf, markStoppedTurns, requestTurnStop, turnStopUrl } from '../stopTurn';
import { useObjectChat } from '../useObjectChat';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const CHAT_API = 'https://example.test/api/v1/ai/agents/ask/chat';
const AI_BASE = 'https://example.test/api/v1/ai';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const stopAnswer = (outcome: string) =>
  json(200, { success: true, data: { conversationId: 'c1', turnId: 'u1', outcome } });

describe('the turn a Stop stops (objectstack#40047)', () => {
  it('is the request\'s conversation and turn id', () => {
    expect(inFlightTurnOf({ conversationId: 'c1', turnId: 'u1', messages: [] })).toEqual({ conversationId: 'c1', turnId: 'u1' });
  });

  it('is the resumed turn on a resume, which carries no top-level turn id', () => {
    expect(inFlightTurnOf({ conversationId: 'c1', resume: { turnId: 'u0' } })).toEqual({ conversationId: 'c1', turnId: 'u0' });
  });

  it('is none when the request names no conversation or no turn', () => {
    expect(inFlightTurnOf({ turnId: 'u1' })).toBeUndefined();
    expect(inFlightTurnOf({ conversationId: '', turnId: 'u1' })).toBeUndefined();
    expect(inFlightTurnOf({ conversationId: 'c1' })).toBeUndefined();
  });

  it('is addressed under the AI base, its ids encoded', () => {
    expect(turnStopUrl(`${AI_BASE}/`, { conversationId: 'c 1', turnId: 'u/1' })).toBe(
      `${AI_BASE}/conversations/c%201/turns/u%2F1/stop`,
    );
  });
});

describe('the server\'s answer to a stop (objectstack#40047)', () => {
  it('posts with keepalive and holds the turn stopped on `stopped` or `already_stopped`', async () => {
    const fetchMock = vi.fn(async () => stopAnswer('stopped'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(requestTurnStop(`${AI_BASE}/conversations/c1/turns/u1/stop`)).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      `${AI_BASE}/conversations/c1/turns/u1/stop`,
      expect.objectContaining({ method: 'POST', keepalive: true, credentials: 'include' }),
    );
    vi.stubGlobal('fetch', vi.fn(async () => stopAnswer('already_stopped')));
    await expect(requestTurnStop('/stop')).resolves.toBe(true);
  });

  it('rides the host\'s authenticated fetch when one is given, never the global one', async () => {
    const globalFetch = vi.fn(async () => stopAnswer('stopped'));
    vi.stubGlobal('fetch', globalFetch);
    const apiFetch = vi.fn(async () => stopAnswer('stopped'));
    await expect(requestTurnStop('/stop', { 'x-env': 'e1' }, apiFetch)).resolves.toBe(true);
    expect(apiFetch).toHaveBeenCalledWith(
      '/stop',
      expect.objectContaining({ method: 'POST', credentials: 'include', headers: { 'x-env': 'e1' } }),
    );
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it('does not on `already_ended`, a refusal, an off-contract body or a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => stopAnswer('already_ended')));
    await expect(requestTurnStop('/stop')).resolves.toBe(false);
    vi.stubGlobal('fetch', vi.fn(async () => json(404, { success: false, error: { code: 'RESOURCE_NOT_FOUND', message: 'no' } })));
    await expect(requestTurnStop('/stop')).resolves.toBe(false);
    vi.stubGlobal('fetch', vi.fn(async () => stopAnswer('cancelled')));
    await expect(requestTurnStop('/stop')).resolves.toBe(false);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network down'); }));
    await expect(requestTurnStop('/stop')).resolves.toBe(false);
  });
});

describe('which message carries the Stopped mark (objectstack#40047)', () => {
  const thread = [
    { id: 'u1', role: 'user', turnId: 'u1' },
    { id: 'a1', role: 'assistant', turnId: 'u1' },
    { id: 'a1b', role: 'assistant', turnId: 'u1' },
    { id: 'u2', role: 'user', turnId: 'u2' },
  ];

  it('the last message of a turn stopped in this session, and no other', () => {
    expect(markStoppedTurns(thread, new Set(['u1'])).map((m) => [m.id, (m as { stopped?: boolean }).stopped])).toEqual([
      ['u1', undefined],
      ['a1', undefined],
      ['a1b', true],
      ['u2', undefined],
    ]);
  });

  it('a message whose stored turn end says stopped', () => {
    const restored = [{ id: 'a9', role: 'assistant', turnId: 't9', turnEnd: { stopped: true } }];
    expect(markStoppedTurns(restored, new Set())[0]).toMatchObject({ stopped: true });
  });

  it('CONTROL: nothing is marked with no stopped turn', () => {
    expect(markStoppedTurns(thread, new Set())).toEqual(thread);
  });
});

describe('the Stopped note (objectstack#40047)', () => {
  const question: ChatbotEnhancedMessage = { id: 'u1', role: 'user', content: 'Update every open opportunity.' };
  const answer: ChatbotEnhancedMessage = { id: 'a1', role: 'assistant', content: 'Updated two of five.' };

  it('is drawn under a stopped message and says what is kept', () => {
    render(<ChatbotEnhanced messages={[question, { ...answer, stopped: true }]} />);
    expect(screen.getByTestId('turn-stopped-label')).toHaveTextContent('Stopped');
    expect(screen.getByTestId('turn-stopped-note')).toHaveTextContent('Changes already made are not undone.');
  });

  it('CONTROL: not under a message that is not stopped, nor while it still streams', () => {
    const { rerender } = render(<ChatbotEnhanced messages={[question, answer]} />);
    expect(screen.queryByTestId('turn-stopped')).toBeNull();
    rerender(<ChatbotEnhanced messages={[question, { ...answer, stopped: true, streaming: true }]} />);
    expect(screen.queryByTestId('turn-stopped')).toBeNull();
  });
});

/** A UI message stream that has started an answer and stays open until aborted. */
function openStream(signal: AbortSignal | undefined): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of [
        { type: 'start' },
        { type: 'text-start', id: 't1' },
        { type: 'text-delta', id: 't1', delta: 'Updating the first opportunity' },
      ]) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(line)}\n\n`));
      }
      signal?.addEventListener('abort', () => {
        try {
          controller.error(new DOMException('aborted', 'AbortError'));
        } catch {
          /* already closed */
        }
      });
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
  });
}

/** The console's wiring in small: send, Stop, and the chat drawn from the hook. */
function Host(props: { stopBase?: string; initialMessages?: unknown[]; apiFetch?: typeof fetch }) {
  if (!props.apiFetch) return <HostChat {...props} />;
  return (
    <SchemaRendererContext.Provider value={{ apiFetch: props.apiFetch } as never}>
      <HostChat {...props} />
    </SchemaRendererContext.Provider>
  );
}

function HostChat({ stopBase, initialMessages }: { stopBase?: string; initialMessages?: unknown[] }) {
  const chat = useObjectChat({
    api: CHAT_API,
    conversationId: 'c1',
    turnStopApiBase: stopBase,
    initialMessages: initialMessages as never,
  });
  return (
    <>
      <button type="button" data-testid="send" onClick={() => chat.sendMessage('Update every open opportunity.')} />
      <button type="button" data-testid="stop" onClick={() => chat.stop()} />
      <span data-testid="loading">{String(chat.isLoading)}</span>
      <ChatbotEnhanced messages={toRuntimeMessages(chat.messages)} isLoading={chat.isLoading} />
    </>
  );
}

/**
 * A fetch that serves the chat request an open stream and the stop route the
 * given answer, recording whether the chat stream was still open when the stop
 * was sent.
 */
function serve(stop: () => Response) {
  let chatSignal: AbortSignal | undefined;
  const seen: { chatTurnId?: string; stopUrl?: string; streamOpenAtStop?: boolean } = {};
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === CHAT_API) {
      chatSignal = init?.signal ?? undefined;
      seen.chatTurnId = (JSON.parse(String(init?.body)) as { turnId?: string }).turnId;
      return openStream(chatSignal);
    }
    seen.stopUrl = url;
    seen.streamOpenAtStop = chatSignal ? !chatSignal.aborted : undefined;
    return stop();
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, seen };
}

async function sendThenStop() {
  await act(async () => {
    fireEvent.click(screen.getByTestId('send'));
  });
  await waitFor(() => expect(screen.getByText(/Updating the first opportunity/)).toBeInTheDocument());
  await act(async () => {
    fireEvent.click(screen.getByTestId('stop'));
  });
  await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));
}

describe('Stop through the chat runtime (objectstack#40047)', () => {
  it('sends the stop for the turn in flight while the stream is open, then labels the turn Stopped', async () => {
    const { fetchMock, seen } = serve(() => stopAnswer('stopped'));
    render(<Host stopBase={AI_BASE} />);
    await sendThenStop();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(seen.chatTurnId).toBeTruthy();
    expect(seen.stopUrl).toBe(`${AI_BASE}/conversations/c1/turns/${encodeURIComponent(seen.chatTurnId!)}/stop`);
    expect(seen.streamOpenAtStop).toBe(true);
    await waitFor(() => expect(screen.getByTestId('turn-stopped-label')).toHaveTextContent('Stopped'));
    expect(screen.getAllByTestId('turn-stopped')).toHaveLength(1);
  });

  it('CONTROL: a refused stop closes the stream and draws no label', async () => {
    const { fetchMock } = serve(() => json(404, { success: false, error: { code: 'RESOURCE_NOT_FOUND', message: 'no' } }));
    render(<Host stopBase={AI_BASE} />);
    await sendThenStop();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(screen.queryByTestId('turn-stopped')).toBeNull();
  });

  it('CONTROL: a host that names no stop base only closes the stream', async () => {
    const { fetchMock } = serve(() => stopAnswer('stopped'));
    render(<Host />);
    await sendThenStop();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('turn-stopped')).toBeNull();
  });

  it('sends the stop through the host\'s authenticated fetch when one is mounted', async () => {
    const { fetchMock, seen } = serve(() => stopAnswer('stopped'));
    const apiFetch = vi.fn(async () => stopAnswer('stopped'));
    render(<Host stopBase={AI_BASE} apiFetch={apiFetch as never} />);
    await sendThenStop();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(seen.stopUrl).toBeUndefined();
    expect(apiFetch).toHaveBeenCalledWith(
      `${AI_BASE}/conversations/c1/turns/${encodeURIComponent(seen.chatTurnId!)}/stop`,
      expect.objectContaining({ method: 'POST', credentials: 'include' }),
    );
    await waitFor(() => expect(screen.getByTestId('turn-stopped-label')).toHaveTextContent('Stopped'));
  });

  it('keeps the label after a reload when the person\'s message is all the stopped turn stored', () => {
    vi.stubGlobal('fetch', vi.fn());
    const end = { reason: 'stopped', wrapUp: false, resumable: false, resumesLeft: 0, turnId: 'u1', stopped: true };
    render(
      <Host
        stopBase={AI_BASE}
        initialMessages={[{ id: 'u1', role: 'user', content: 'Update every open opportunity.', turnId: 'u1', turnEnd: end }]}
      />,
    );
    expect(screen.getByText('Update every open opportunity.')).toBeInTheDocument();
    expect(screen.getAllByTestId('turn-stopped')).toHaveLength(1);
  });

  it('keeps the label after a reload when the stopped turn\'s only message carries a file', () => {
    vi.stubGlobal('fetch', vi.fn());
    const end = { reason: 'stopped', wrapUp: false, resumable: false, resumesLeft: 0, turnId: 'u1', stopped: true };
    render(
      <Host
        stopBase={AI_BASE}
        initialMessages={[
          {
            id: 'u1',
            role: 'user',
            content: 'Summarise this contract.',
            turnId: 'u1',
            attachments: [{ url: '/api/v1/files/f1', mediaType: 'application/pdf', filename: 'contract.pdf', fileId: 'f1' }],
            turnEnd: end,
          },
        ]}
      />,
    );
    expect(screen.getByText('Summarise this contract.')).toBeInTheDocument();
    expect(screen.getAllByTestId('turn-stopped')).toHaveLength(1);
  });

  it('keeps the label after a reload, from the stored turn end', () => {
    vi.stubGlobal('fetch', vi.fn());
    render(
      <Host
        stopBase={AI_BASE}
        initialMessages={[
          { id: 'u1', role: 'user', content: 'Update every open opportunity.', turnId: 'u1' },
          {
            id: 'a1',
            role: 'assistant',
            content: 'Updated two of five.',
            turnId: 'u1',
            turnEnd: { reason: 'stopped', wrapUp: false, resumable: false, resumesLeft: 0, turnId: 'u1', stopped: true },
          },
        ]}
      />,
    );
    expect(screen.getByTestId('turn-stopped-label')).toHaveTextContent('Stopped');
  });
});
