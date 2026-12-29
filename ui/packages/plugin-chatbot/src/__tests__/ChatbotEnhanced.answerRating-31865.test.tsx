/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#31865 — a member rates an assistant answer: thumbs up / down and
 * an optional note, sent to the answer's rating route
 * (`/api/v1/ai/conversations/:id/turns/:turnId/feedback`).
 *
 * - Each message carries its turn (`assignTurnIds`): a live answer the id of
 *   the user message that started its turn, a restored one the `turnId` its
 *   history carried, and `null` when it carried none.
 * - A live answer and a restored answer are both rated, each under its turn.
 * - A thumbs-down shows the consent line before anything is sent.
 * - The stored rating draws pressed, and the member changes or removes it.
 * - No control on a `readOnly` transcript (another member's shared
 *   conversation), with rating off, with no conversation, on a restored answer
 *   with no turn, or while the answer streams; one control per turn.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { ChatbotEnhanced, type ChatbotEnhancedMessage } from '../ChatbotEnhanced';
import { assignTurnIds } from '../mapMessages';
import { useObjectChat, type UseObjectChatOptions } from '../useObjectChat';

vi.mock('@ai-sdk/react', () => ({
  useChat: (opts: { messages?: unknown[] }) => ({
    messages: opts.messages ?? [],
    status: 'ready',
    error: undefined,
    sendMessage: vi.fn(),
    regenerate: vi.fn(),
    stop: vi.fn(),
    setMessages: vi.fn(),
  }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const CONSENT =
  "A thumbs-down shares this question and your note with your organization's administrators";

interface Call {
  url: string;
  method: string;
  body?: unknown;
}

/** A stand-in for the rating routes: answers GET with `stored`, echoes a POST, 204s a DELETE. */
function stubFeedbackRoutes(stored: { rating: 'up' | 'down'; note: string | null } | null = null) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, ...(body !== undefined ? { body } : {}) });
    const turnId = decodeURIComponent(url.split('/turns/')[1].split('/')[0]);
    const row = (r: { rating: string; note: string | null }) => ({
      conversationId: 'c1',
      turnId,
      rating: r.rating,
      note: r.note,
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: null,
    });
    if (method === 'DELETE') return { ok: true, status: 204, statusText: 'No Content', json: async () => { throw new Error('empty'); } };
    const data = method === 'POST' ? { feedback: row(body) } : { feedback: stored ? row(stored) : null };
    return { ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, data }) };
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

const writes = (calls: Call[]) => calls.filter((c) => c.method !== 'GET');
const thumb = (rating: 'up' | 'down') => document.querySelector(`[data-answer-rating="${rating}"]`);

const LIVE: ChatbotEnhancedMessage[] = assignTurnIds(
  [
    { id: 'u1', role: 'user', content: 'How many open deals?' },
    { id: 'a1', role: 'assistant', content: 'There are 12 open deals.' },
  ],
  new Map(),
);

describe('assignTurnIds (objectstack#31865)', () => {
  it('a live answer takes the id of the user message that started its turn', () => {
    const out = assignTurnIds(
      [
        { id: 'u1', role: 'user', content: '' },
        { id: 'a1', role: 'assistant', content: '' },
        { id: 'a2', role: 'assistant', content: '' },
        { id: 'u2', role: 'user', content: '' },
        { id: 'a3', role: 'assistant', content: '' },
      ] as ChatbotEnhancedMessage[],
      new Map(),
    );
    expect(out.map((m) => m.turnId)).toEqual(['u1', 'u1', 'u1', 'u2', 'u2']);
  });

  it('a restored message takes the turn its history carried, null when none, never its own id', () => {
    const out = assignTurnIds(
      [
        { id: 'row-1', role: 'user', content: '' },
        { id: 'row-2', role: 'assistant', content: '' },
        { id: 'row-3', role: 'assistant', content: '' },
        { id: 'a-live', role: 'assistant', content: '' },
      ] as ChatbotEnhancedMessage[],
      new Map<string, string | null>([
        ['row-1', 'turn-9'],
        ['row-2', 'turn-9'],
        ['row-3', null],
      ]),
    );
    // A live answer after a restored user message was sent under the turn that
    // message was stored under: what `withTurnId` names (objectstack#44342).
    expect(out.map((m) => m.turnId)).toEqual(['turn-9', 'turn-9', null, 'turn-9']);
  });

  it('an answer with no user message above it has no turn', () => {
    const [only] = assignTurnIds([{ id: 'a0', role: 'assistant', content: '' }] as ChatbotEnhancedMessage[], new Map());
    expect(only.turnId).toBeNull();
  });
});

describe('ChatbotEnhanced answer rating (objectstack#31865)', () => {
  it('rates a live answer: thumbs up, then Send, posts the rating under its turn', async () => {
    const calls = stubFeedbackRoutes();
    render(<ChatbotEnhanced messages={LIVE} conversationId="c1" rateAnswers />);

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ url: '/api/v1/ai/conversations/c1/turns/u1/feedback', method: 'GET' });
    expect(thumb('up')).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(thumb('up')!);
    // A thumbs-up shares nothing with administrators: no consent line.
    expect(screen.queryByText(CONSENT)).toBeNull();
    expect(writes(calls)).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          url: '/api/v1/ai/conversations/c1/turns/u1/feedback',
          method: 'POST',
          body: { rating: 'up', note: null },
        },
      ]),
    );
    await waitFor(() => expect(thumb('up')).toHaveAttribute('aria-pressed', 'true'));
    expect(document.querySelector('[data-answer-rating-form]')).toBeNull();
  });

  it('shows the consent line before a thumbs-down is sent, and sends the trimmed note with it', async () => {
    const calls = stubFeedbackRoutes();
    render(<ChatbotEnhanced messages={LIVE} conversationId="c1" rateAnswers />);
    await waitFor(() => expect(calls).toHaveLength(1));

    fireEvent.click(thumb('down')!);
    expect(screen.getByText(CONSENT)).toBeInTheDocument();
    // The consent line is on screen and nothing has left yet.
    expect(writes(calls)).toEqual([]);

    fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: '  Counted closed deals too.  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        {
          url: '/api/v1/ai/conversations/c1/turns/u1/feedback',
          method: 'POST',
          body: { rating: 'down', note: 'Counted closed deals too.' },
        },
      ]),
    );
  });

  it('Cancel sends nothing', async () => {
    const calls = stubFeedbackRoutes();
    render(<ChatbotEnhanced messages={LIVE} conversationId="c1" rateAnswers />);
    await waitFor(() => expect(calls).toHaveLength(1));
    fireEvent.click(thumb('down')!);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(CONSENT)).toBeNull();
    expect(writes(calls)).toEqual([]);
  });

  it('draws the stored rating pressed, with its note, and removes it', async () => {
    const calls = stubFeedbackRoutes({ rating: 'down', note: 'Wrong quarter.' });
    render(<ChatbotEnhanced messages={LIVE} conversationId="c1" rateAnswers />);

    await waitFor(() => expect(thumb('down')).toHaveAttribute('aria-pressed', 'true'));
    expect(thumb('up')).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(thumb('down')!);
    expect(screen.getByLabelText('Note (optional)')).toHaveValue('Wrong quarter.');
    fireEvent.click(screen.getByRole('button', { name: 'Remove rating' }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([{ url: '/api/v1/ai/conversations/c1/turns/u1/feedback', method: 'DELETE' }]),
    );
    await waitFor(() => expect(thumb('down')).toHaveAttribute('aria-pressed', 'false'));
  });

  it('changes a stored rating: up to down goes through the consent line', async () => {
    const calls = stubFeedbackRoutes({ rating: 'up', note: null });
    render(<ChatbotEnhanced messages={LIVE} conversationId="c1" rateAnswers />);
    await waitFor(() => expect(thumb('up')).toHaveAttribute('aria-pressed', 'true'));

    fireEvent.click(thumb('down')!);
    expect(screen.getByText(CONSENT)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(writes(calls).map((c) => c.body)).toEqual([{ rating: 'down', note: null }]));
    await waitFor(() => expect(thumb('down')).toHaveAttribute('aria-pressed', 'true'));
  });

  it('a refused send keeps the form open and says so', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? { ok: false, status: 403, statusText: 'Forbidden', json: async () => ({ success: false, error: { code: 'PERMISSION_DENIED', message: 'Not yours' } }) }
        : { ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, data: { feedback: null } }) },
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<ChatbotEnhanced messages={LIVE} conversationId="c1" rateAnswers />);
    fireEvent.click(thumb('up')!);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your rating could not be saved. Try again.');
    expect(thumb('up')).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelector('[data-answer-rating-form="up"]')).not.toBeNull();
  });

  it('rates a restored answer under the turn its history carried, not its row id', async () => {
    const calls = stubFeedbackRoutes();
    const initialMessages: NonNullable<UseObjectChatOptions['initialMessages']> = [
      { id: 'row-1', role: 'user', content: 'How many open deals?', turnId: 'turn-9' },
      { id: 'row-2', role: 'assistant', content: 'There are 12 open deals.', turnId: 'turn-9' },
    ];
    const { result } = renderHook(() =>
      useObjectChat({ api: 'https://example.test/api/v1/ai/agents/ask/chat', conversationId: 'c1', initialMessages }),
    );
    render(<ChatbotEnhanced messages={result.current.messages as ChatbotEnhancedMessage[]} conversationId="c1" rateAnswers />);

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].url).toBe('/api/v1/ai/conversations/c1/turns/turn-9/feedback');
    fireEvent.click(thumb('down')!);
    expect(screen.getByText(CONSENT)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(writes(calls)).toEqual([
        { url: '/api/v1/ai/conversations/c1/turns/turn-9/feedback', method: 'POST', body: { rating: 'down', note: null } },
      ]),
    );
  });

  it('draws no control on a restored answer whose history carried no turn', () => {
    const calls = stubFeedbackRoutes();
    const { result } = renderHook(() =>
      useObjectChat({
        api: 'https://example.test/api/v1/ai/agents/ask/chat',
        conversationId: 'c1',
        initialMessages: [
          { id: 'row-1', role: 'user', content: 'How many open deals?' },
          { id: 'row-2', role: 'assistant', content: 'There are 12 open deals.' },
        ],
      }),
    );
    render(<ChatbotEnhanced messages={result.current.messages as ChatbotEnhancedMessage[]} conversationId="c1" rateAnswers />);
    expect(thumb('up')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('draws no control on another member\'s shared conversation (readOnly), and asks nothing', () => {
    const calls = stubFeedbackRoutes();
    render(<ChatbotEnhanced messages={LIVE} conversationId="c1" rateAnswers readOnly />);
    // CONTROL: the answer's action bar is there, the thumbs are not.
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    expect(thumb('up')).toBeNull();
    expect(thumb('down')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('draws no control unless the host switches rating on for a named conversation', () => {
    const calls = stubFeedbackRoutes();
    const { unmount } = render(<ChatbotEnhanced messages={LIVE} conversationId="c1" />);
    expect(thumb('up')).toBeNull();
    unmount();
    render(<ChatbotEnhanced messages={LIVE} rateAnswers />);
    expect(thumb('up')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('draws no control while the answer streams', () => {
    stubFeedbackRoutes();
    render(
      <ChatbotEnhanced
        messages={[LIVE[0], { ...LIVE[1], streaming: true }]}
        conversationId="c1"
        rateAnswers
      />,
    );
    expect(thumb('up')).toBeNull();
  });

  it('draws one control per turn, on its last assistant message', async () => {
    const calls = stubFeedbackRoutes();
    const messages = assignTurnIds(
      [
        { id: 'u1', role: 'user', content: 'Compare the regions.' },
        { id: 'a1', role: 'assistant', content: 'North first.' },
        { id: 'a2', role: 'assistant', content: 'Then South.' },
      ],
      new Map(),
    );
    render(<ChatbotEnhanced messages={messages} conversationId="c1" rateAnswers />);
    expect(document.querySelectorAll('[data-answer-rating="up"]')).toHaveLength(1);
    await waitFor(() => expect(calls).toHaveLength(1));
  });

  it('sends to the host\'s AI service base when it names one', async () => {
    const calls = stubFeedbackRoutes();
    render(
      <ChatbotEnhanced
        messages={LIVE}
        conversationId="c 1"
        rateAnswers
        answerFeedbackApiBase="https://ai.example.test/api/v1/ai/"
      />,
    );
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].url).toBe('https://ai.example.test/api/v1/ai/conversations/c%201/turns/u1/feedback');
  });
});
