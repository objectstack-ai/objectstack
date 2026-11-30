/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
 *   the conversation as it stands (no user message) and streams the rest of
 *   the answer into the same message; the new turn end then hides it.
 * - A restored answer keeps its turn end through API mode's store rebuild, so
 *   Continue survives a refresh.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TURN_END_PART_TYPE } from '@objectstack/spec/ai';
import { ChatbotEnhanced, type ChatbotEnhancedMessage } from '../ChatbotEnhanced';
import { toRuntimeMessages } from '../chatMessageAdapter';
import { resumableTurnOf } from '../chat/ContinueTurnButton';
import {
  STORED_ANSWER_DATA_PARTS,
  extractTurnEnd,
  storedAnswerData,
  storedAnswerParts,
  uiMessageToChatMessage,
} from '../mapMessages';
import { resumeTurnRequest } from '../resumeTurn';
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
  it('adds `resume` to the body the transport sends, beside the usual messages and turn id', () => {
    const messages = [{ id: 'u1', role: 'user' }, { id: 'a1', role: 'assistant' }];
    const { body } = withTurnId({ id: 'c1', messages, trigger: 'submit-message', messageId: 'a1', body: resumeTurnRequest('u1').body });
    expect(body).toMatchObject({ resume: { turnId: 'u1' }, turnId: 'u1', messages });
  });
});

/** A UI message stream: the rest of the answer, then a turn end with none to offer. */
function resumedStream(): Response {
  const lines = [
    { type: 'start' },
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
function Host() {
  const chat = useObjectChat({
    api: API,
    conversationId: 'c1',
    // A restored thread: the answer's turn end as hydration hands it in.
    initialMessages: [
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
    const sent = JSON.parse(init.body) as { resume?: unknown; turnId?: unknown; messages: Array<{ id: string; role: string }> };
    expect(sent.resume).toEqual({ turnId: 'u1' });
    expect(sent.turnId).toBe('u1');
    // No user message was added: the conversation went as it stood.
    expect(sent.messages.map((m) => [m.id, m.role])).toEqual([['u1', 'user'], ['a1', 'assistant']]);

    // The rest of the answer streamed into the same answer; no new bubble.
    await waitFor(() => expect(screen.getByText(/The other two exclude contractors\./)).toBeInTheDocument());
    expect(screen.queryAllByText(QUESTION.content)).toHaveLength(1);
    await waitFor(() => expect(screen.queryByTestId('continue-turn')).toBeNull());
  });
});
