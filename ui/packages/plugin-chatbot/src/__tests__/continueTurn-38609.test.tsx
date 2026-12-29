/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#38609 — the Continue control under an answer whose turn the
 * server says may be carried on.
 *
 * - The turn end is read off the `data-turn-end` part through `TurnEndSchema`;
 *   a part the contract refuses is no turn end, and the newest part wins.
 * - Continue is drawn only under the conversation's last answer, when the turn
 *   end is resumable with resumes left, nothing streams, the view is
 *   interactive and the host takes the resume.
 * - Pressing it, through the real chat runtime, sends `resume: { turnId }` with
 *   the conversation as it stands (no user message), the answer's id as
 *   `messageId` and no top-level `turnId` (a resume names its turn itself),
 *   and streams the rest of the answer into the same message; the new turn end
 *   then hides it. That holds when the stream's `start` carries the request's
 *   `messageId` or none; a `start` naming another id is a second answer.
 * - The runtime's no-message send addresses the newest answer holding an
 *   answered approval, not the last answer; while an earlier answer holds one,
 *   the hook offers no resume and no Continue is drawn.
 * - A restored answer keeps its turn end through API mode's store rebuild, so
 *   Continue survives a refresh.
 * - The text a resume adds starts a paragraph of its own, and an answer it was
 *   added to stays unfolded when the stream ends (objectstack#44703).
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TURN_END_PART_TYPE } from '@objectstack/spec/ai';
import { ChatbotEnhanced, type ChatbotEnhancedMessage } from '../ChatbotEnhanced';
import { toRuntimeMessages } from '../chatMessageAdapter';
import { resumableTurnOf } from '../chat/resumableTurn';
import {
  STORED_ANSWER_DATA_PARTS,
  extractTurnEnd,
  storedAnswerData,
  storedAnswerParts,
  uiMessageToChatMessage,
} from '../mapMessages';
import { noMessageSendTarget, resumeAddressesLastAnswer, resumeTurnRequest } from '../resumeTurn';
import { useObjectChat, withTurnId } from '../useObjectChat';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const API = 'https://example.test/api/v1/ai/agents/ask/chat';
const TEXT = 'Partial answer: three of the five policies are read so far.';

const END = { reason: 'time_limit', wrapUp: true, resumable: true, resumesLeft: 2, turnId: 'u1' };

const answer = (turnEnd: unknown, extra: Partial<ChatbotEnhancedMessage> = {}): ChatbotEnhancedMessage => ({
  ...uiMessageToChatMessage({
    id: 'a1',
    role: 'assistant',
    parts: [
      { type: 'text', text: TEXT },
      { type: TURN_END_PART_TYPE, data: turnEnd },
    ],
  } as never),
  ...extra,
});

const QUESTION: ChatbotEnhancedMessage = { id: 'u1', role: 'user', content: 'What do the policies say about contractors?' };

describe('reading the turn end (objectstack#38609)', () => {
  it('the kept-part allow-list names the spec part type', () => {
    expect(STORED_ANSWER_DATA_PARTS.turnEnd).toBe(TURN_END_PART_TYPE);
  });

  it('lifts a turn end the contract admits onto the message', () => {
    expect(answer(END).turnEnd).toEqual(END);
  });

  it('CONTROL: a turn end the contract refuses is no turn end', () => {
    expect(answer({ ...END, canResume: true }).turnEnd).toBeUndefined();
    expect(answer({ ...END, resumesLeft: -1 }).turnEnd).toBeUndefined();
  });

  it('reads the newest part: a resumed answer ends with a turn end of its own', () => {
    const later = { ...END, resumable: false, resumesLeft: 1, reason: 'answered', wrapUp: false };
    expect(
      extractTurnEnd([
        { type: TURN_END_PART_TYPE, data: END },
        { type: 'text', text: 'More.' },
        { type: TURN_END_PART_TYPE, data: later },
      ] as never),
    ).toEqual(later);
  });

  it('round-trips through the kept parts a reload rebuilds from', () => {
    const parts = storedAnswerParts(TEXT, { turnEnd: END });
    expect(parts.at(-1)).toMatchObject({ type: TURN_END_PART_TYPE, data: END });
    expect(storedAnswerData(parts as never).turnEnd).toEqual(END);
  });
});

describe('where Continue is drawn (objectstack#38609)', () => {
  it('names the last answer and its turn when the turn end is resumable with resumes left', () => {
    expect(resumableTurnOf([QUESTION, answer(END)])).toEqual({ messageId: 'a1', turnId: 'u1', resumesLeft: 2 });
  });

  it('draws nothing when the server says no, none are left, it streams, or a message came after', () => {
    expect(resumableTurnOf([QUESTION, answer({ ...END, resumable: false })])).toBeUndefined();
    expect(resumableTurnOf([QUESTION, answer({ ...END, resumesLeft: 0 })])).toBeUndefined();
    expect(resumableTurnOf([QUESTION, answer(END, { streaming: true })])).toBeUndefined();
    expect(resumableTurnOf([QUESTION, answer(END), { id: 'u2', role: 'user', content: 'And for staff?' }])).toBeUndefined();
    expect(resumableTurnOf([QUESTION, answer(END), { id: 'a2', role: 'assistant', content: 'Another answer.' }])).toBeUndefined();
  });

  it('draws Continue under the answer with the resumes left, and hands the turn to the host', () => {
    const onResumeTurn = vi.fn();
    render(<ChatbotEnhanced messages={[QUESTION, answer(END)]} onResumeTurn={onResumeTurn} />);
    expect(screen.getByTestId('continue-turn-left')).toHaveTextContent('2 more times');
    fireEvent.click(screen.getByTestId('continue-turn-button'));
    expect(onResumeTurn).toHaveBeenCalledWith('u1');
  });

  it('draws nothing while a turn runs, in a read-only transcript, or with no host handler', () => {
    const messages = [QUESTION, answer(END)];
    const { rerender } = render(<ChatbotEnhanced messages={messages} onResumeTurn={vi.fn()} isLoading />);
    expect(screen.queryByTestId('continue-turn')).toBeNull();
    rerender(<ChatbotEnhanced messages={messages} onResumeTurn={vi.fn()} readOnly />);
    expect(screen.queryByTestId('continue-turn')).toBeNull();
    rerender(<ChatbotEnhanced messages={messages} />);
    expect(screen.queryByTestId('continue-turn')).toBeNull();
  });
});

describe('the resume request (objectstack#38609)', () => {
  const messages = [{ id: 'u1', role: 'user' }, { id: 'a1', role: 'assistant' }];

  it('adds `resume` to the body the transport sends, with the answer as `messageId` and no top-level turn id', () => {
    const { body } = withTurnId({ id: 'c1', messages, trigger: 'submit-message', messageId: 'a1', body: resumeTurnRequest('u1').body });
    expect(body).toMatchObject({ resume: { turnId: 'u1' }, messageId: 'a1', messages });
    expect(body).not.toHaveProperty('turnId');
  });

  it('CONTROL: the same request without `resume` is stamped with the turn id as before', () => {
    const { body } = withTurnId({ id: 'c1', messages, trigger: 'submit-message', messageId: 'a1' });
    expect(body).toMatchObject({ turnId: 'u1', messageId: 'a1' });
    expect(body).not.toHaveProperty('resume');
  });
});

describe('which answer a resume addresses (objectstack#38609)', () => {
  const answered = (id: string) => ({
    id,
    role: 'assistant' as const,
    parts: [
      { type: 'text' as const, text: 'Updated the record.' },
      { type: 'tool-update_record', toolCallId: `call_${id}`, state: 'approval-responded', input: {}, approval: { id: `ap_${id}`, approved: true } },
    ],
  });
  const plain = (id: string, role: 'user' | 'assistant') => ({ id, role, parts: [{ type: 'text' as const, text: id }] });

  it('the last answer, when no answer holds an answered approval', () => {
    const messages = [plain('u0', 'user'), plain('a0', 'assistant'), plain('u1', 'user'), plain('a1', 'assistant')];
    expect(noMessageSendTarget(messages as never)).toBe('a1');
    expect(resumeAddressesLastAnswer(messages as never)).toBe(true);
  });

  it('an earlier answer holding an answered approval, which the runtime addresses instead', () => {
    const messages = [plain('u0', 'user'), answered('a0'), plain('u1', 'user'), plain('a1', 'assistant')];
    expect(noMessageSendTarget(messages as never)).toBe('a0');
    expect(resumeAddressesLastAnswer(messages as never)).toBe(false);
  });

  it('the last answer, when it is the one holding the answered approval', () => {
    const messages = [plain('u0', 'user'), plain('a0', 'assistant'), plain('u1', 'user'), answered('a1')];
    expect(resumeAddressesLastAnswer(messages as never)).toBe(true);
  });
});

/**
 * A UI message stream: the rest of the answer, then a turn end with none to
 * offer. `startMessageId` is what the stream's `start` chunk names, if anything.
 */
function resumedStream(startMessageId?: string): Response {
  const lines = [
    { type: 'start', ...(startMessageId ? { messageId: startMessageId } : {}) },
    { type: 'text-start', id: 't2' },
    { type: 'text-delta', id: 't2', delta: ' The other two exclude contractors.' },
    { type: 'text-end', id: 't2' },
    { type: TURN_END_PART_TYPE, data: { ...END, reason: 'answered', wrapUp: false, resumable: false, resumesLeft: 1 } },
    { type: 'finish' },
  ];
  const body = lines.map((line) => `data: ${JSON.stringify(line)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
  });
}

/** The console's wiring in small: the hook's messages and resume, drawn by the chat. */
function Host({ before = [] }: { before?: unknown[] }) {
  const chat = useObjectChat({
    api: API,
    conversationId: 'c1',
    // A restored thread: the answer's turn end as hydration hands it in,
    // after whatever earlier exchange `before` restores.
    initialMessages: [
      ...(before as never[]),
      { id: 'u1', role: 'user', content: QUESTION.content },
      { id: 'a1', role: 'assistant', content: TEXT, turnEnd: END } as never,
    ],
  });
  return (
    <ChatbotEnhanced
      messages={toRuntimeMessages(chat.messages)}
      isLoading={chat.isLoading}
      onResumeTurn={chat.resumeTurn}
    />
  );
}

describe('Continue through the chat runtime (objectstack#38609)', () => {
  it('survives a reload, resumes the same turn with no user message, and goes away when none is offered', async () => {
    const fetchMock = vi.fn(async () => resumedStream());
    vi.stubGlobal('fetch', fetchMock);
    render(<Host />);

    // Restored: the stored turn end came back through the store rebuild.
    expect(screen.getByTestId('continue-turn-left')).toHaveTextContent('2 more times');

    await act(async () => {
      fireEvent.click(screen.getByTestId('continue-turn-button'));
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const init = (fetchMock.mock.calls[0] as unknown[])[1] as { body: string };
    const sent = JSON.parse(init.body) as {
      resume?: unknown;
      turnId?: unknown;
      messageId?: unknown;
      messages: Array<{ id: string; role: string }>;
    };
    expect(sent.resume).toEqual({ turnId: 'u1' });
    // A resume names its turn itself: no top-level idempotency key rides along.
    expect(sent).not.toHaveProperty('turnId');
    // The answer being carried on, which the stream's `start` may name.
    expect(sent.messageId).toBe('a1');
    // No user message was added: the conversation went as it stood.
    expect(sent.messages.map((m) => [m.id, m.role])).toEqual([['u1', 'user'], ['a1', 'assistant']]);

    // The rest of the answer streamed into the same answer; no new bubble.
    await waitFor(() => expect(screen.getByText(/The other two exclude contractors\./)).toBeInTheDocument());
    expect(screen.queryAllByText(QUESTION.content)).toHaveLength(1);
    await waitFor(() => expect(screen.queryByTestId('continue-turn')).toBeNull());
  });

  /** Press Continue against a stream whose `start` names `startMessageId`, and wait for the rest. */
  async function resumeWithStart(startMessageId: string): Promise<void> {
    vi.stubGlobal('fetch', vi.fn(async () => resumedStream(startMessageId)));
    render(<Host />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('continue-turn-button'));
    });
    await waitFor(() => expect(screen.getAllByText(/The other two exclude contractors\./).length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.queryByTestId('continue-turn')).toBeNull());
  }

  it("a `start` that names the request's `messageId` keeps the answer one bubble", async () => {
    await resumeWithStart('a1');
    expect(screen.getAllByText(/Partial answer: three of the five policies/)).toHaveLength(1);
    expect(screen.getAllByText(/The other two exclude contractors\./)).toHaveLength(1);
  });

  it('CONTROL: a `start` that names another id draws the rest as a second answer (what the contract rules out)', async () => {
    await resumeWithStart('a-other');
    expect(screen.getAllByText(/Partial answer: three of the five policies/)).toHaveLength(2);
  });

  /** An earlier exchange whose answer holds an approval, restored as hydration hands it in. */
  const earlierExchange = (state: 'approval-responded' | 'output-available') => [
    { id: 'u0', role: 'user', content: 'Mark the Acme renewal as won.' },
    {
      id: 'a0',
      role: 'assistant',
      content: 'Marked it as won.',
      toolInvocations: [
        {
          toolCallId: 'call_0',
          toolName: 'update_record',
          args: { id: 'opp_1' },
          state,
          ...(state === 'approval-responded'
            ? { approval: { id: 'ap_0', approved: true } }
            : { result: { ok: true } }),
        },
      ],
    },
  ];

  it('offers no Continue while an earlier answer still holds an answered approval, which a resume would write into', () => {
    const fetchMock = vi.fn(async () => resumedStream('a1'));
    vi.stubGlobal('fetch', fetchMock);
    render(<Host before={earlierExchange('approval-responded')} />);
    expect(screen.getByText(/Partial answer: three of the five policies/)).toBeInTheDocument();
    expect(screen.queryByTestId('continue-turn')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('CONTROL: the same thread whose earlier approval has run offers Continue, and the resume addresses the last answer', async () => {
    const fetchMock = vi.fn(async () => resumedStream('a1'));
    vi.stubGlobal('fetch', fetchMock);
    render(<Host before={earlierExchange('output-available')} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('continue-turn-button'));
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const sent = JSON.parse(((fetchMock.mock.calls[0] as unknown[])[1] as { body: string }).body) as { messageId?: unknown };
    expect(sent.messageId).toBe('a1');
    await waitFor(() => expect(screen.getAllByText(/The other two exclude contractors\./)).toHaveLength(1));
    expect(screen.getAllByText(/Marked it as won\./)).toHaveLength(1);
  });
});

describe('the text Continue adds (objectstack#44703)', () => {
  const OLD = 'Two policies are still unread. **I cannot tell yet.**';
  const NEW = '**Contractors are covered** by three of the five.';
  const done = { ...END, reason: 'answered', wrapUp: false, resumable: false, resumesLeft: 1 };
  const chart = { type: 'data-chart', id: 'c1', data: { chartType: 'bar', data: [{ x: 'a', y: 1 }], xAxisKey: 'x', series: [{ dataKey: 'y' }] } };
  const text = (value: string) => ({ type: 'text', text: value });
  const end = (data: unknown) => ({ type: TURN_END_PART_TYPE, data });
  const map = (...parts: unknown[]) => uiMessageToChatMessage({ id: 'a1', role: 'assistant', parts } as never);

  it('starts a paragraph of its own, and marks the answer as continued', () => {
    const message = map(text(OLD), end(END), { type: 'step-start' }, text(NEW), end(done));
    expect(message.content).toBe(`${OLD}\n\n${NEW}`);
    expect(message.content).not.toContain('****');
    expect(message.continued).toBe(true);
    // Through the seam the renderers read, too.
    expect(toRuntimeMessages([message])[0]!.continued).toBe(true);
  });

  it('separates every resume, and only its first text', () => {
    const message = map(text('One.'), end(END), text('Two, '), text('still two.'), end({ ...END, resumesLeft: 1 }), text('Three.'), end(done));
    expect(message.content).toBe('One.\n\nTwo, still two.\n\nThree.');
  });

  it('keeps a chart at its place in the joined text, on either side of the resume', () => {
    const message = map(text(OLD), end(END), chart, text(NEW), { ...chart, id: 'c2' }, end(done));
    expect(message.charts?.map((c) => c.textOffset)).toEqual([OLD.length, message.content.length]);
  });

  it('CONTROL: parts that no resume separates join as they came', () => {
    const plain = map(text('An answer '), { type: 'step-start' }, text('in two parts.'), end(done));
    expect(plain.content).toBe('An answer in two parts.');
    expect(plain).not.toHaveProperty('continued');
    // An end that offered no Continue is carried on by no resume.
    const closed = map(text('An answer '), end(done), text('in two parts.'));
    expect(closed.content).toBe('An answer in two parts.');
    expect(closed).not.toHaveProperty('continued');
  });

  it('CONTROL: a resume that has added no text yet, or carries on an empty answer, changes nothing', () => {
    const waiting = map(text(OLD), end(END), text(''));
    expect(waiting.content).toBe(OLD);
    expect(waiting).not.toHaveProperty('continued');
    const empty = map(end(END), text(NEW), end(done));
    expect(empty.content).toBe(NEW);
    expect(empty).not.toHaveProperty('continued');
  });

  describe('on an answer taller than two viewports', () => {
    const height = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');
    beforeEach(() => {
      Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
        configurable: true,
        get(this: HTMLElement) {
          return this.hasAttribute('data-chat-answer-body') ? 6000 : 0;
        },
      });
    });
    afterEach(() => {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollHeight;
      if (height) Object.defineProperty(Element.prototype, 'scrollHeight', height);
    });
    const drawn = () => document.querySelector('[data-chat-answer]')!;

    it('is on screen when the stream ends, in its own paragraph, and the reader can still fold the answer', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => resumedStream('a1')));
      render(<Host />);
      // CONTROL: before Continue the long answer is folded as ever.
      await waitFor(() => expect(drawn()).toHaveAttribute('data-folded', 'true'));

      // A fold the reader chose before pressing Continue does not hide the new text either.
      fireEvent.click(screen.getByRole('button', { name: 'Show full answer' }));
      fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
      expect(drawn()).toHaveAttribute('data-folded', 'true');

      await act(async () => {
        fireEvent.click(screen.getByTestId('continue-turn-button'));
      });
      const added = await screen.findByText(/^\s*The other two exclude contractors\.$/);
      await waitFor(() => expect(screen.queryByTestId('continue-turn')).toBeNull());
      const collapse = await screen.findByRole('button', { name: 'Collapse' });
      expect(drawn()).not.toHaveAttribute('data-folded');
      expect(added.closest('p')).not.toBe(screen.getByText(TEXT).closest('p'));

      fireEvent.click(collapse);
      expect(drawn()).toHaveAttribute('data-folded', 'true');
    });
  });
});
