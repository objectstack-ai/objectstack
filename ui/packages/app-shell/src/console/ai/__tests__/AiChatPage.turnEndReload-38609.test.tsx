// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38609 — the Continue control under an answer whose turn may be
 * resumed survives a reload, from either place a reload restores from:
 *
 *  - Server history: the conversation routes return the turn end as the last
 *    message's `turnEnd` field (`AiConversationMessageSchema.turnEnd`);
 *    `toUIMessages` writes it back as the `data-turn-end` part, and
 *    `hydratedMessagesToChatMessages` reads it through the contract.
 *  - Cache fallback: the live map → `sanitizeChatMessagesForCache` → JSON →
 *    `hydratedMessagesToChatMessages`.
 *
 * CONTROL: a stored turn end the contract refuses offers no Continue. The
 * API-mode store rebuild and the resume itself are pinned in plugin-chatbot's
 * `continueTurn-38609.test.tsx`.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { TURN_END_PART_TYPE } from '@objectstack/spec/ai';
import { ChatbotEnhanced, uiMessageToChatMessage } from '@object-ui/plugin-chatbot';
import { hydratedMessagesToChatMessages } from '../aiChatHydration';
import { sanitizeChatMessagesForCache, toUIMessages } from '../../../hooks/useChatConversation';

afterEach(cleanup);

const QUESTION = 'What do the policies say about contractors?';
const TEXT = 'Partial answer: three of the five policies are read so far.';
const END = { reason: 'token_budget', wrapUp: true, resumable: true, resumesLeft: 1, turnId: 'turn_1' };

/** The stored turn as the conversation routes return it: the turn end on the turn's last row. */
const serverHistory = (turnEnd: unknown) =>
  toUIMessages([
    { id: 'u1', role: 'user', content: QUESTION, turnId: 'turn_1' },
    { id: 'a1', role: 'assistant', content: TEXT, turnId: 'turn_1', turnEnd },
  ] as never);

function drawsContinue(messages: unknown[]): boolean {
  render(<ChatbotEnhanced messages={messages as never} onResumeTurn={vi.fn()} />);
  const drawn = screen.queryByTestId('continue-turn-button') !== null;
  cleanup();
  return drawn;
}

describe('a reloaded answer offers Continue again (objectstack#38609)', () => {
  it('server history: the stored turn end comes back on the answer and draws Continue', () => {
    const messages = hydratedMessagesToChatMessages(serverHistory(END));
    expect(messages[1].content).toBe(TEXT);
    expect(messages[1].turnEnd).toEqual(END);
    expect(messages[0].turnEnd).toBeUndefined();
    expect(drawsContinue(messages)).toBe(true);
  });

  it('server history CONTROL: a refused or absent turn end offers nothing', () => {
    for (const turnEnd of [{ ...END, extra: true }, null, undefined]) {
      const messages = hydratedMessagesToChatMessages(serverHistory(turnEnd));
      expect(messages[1].content).toBe(TEXT);
      expect(messages[1].turnEnd).toBeUndefined();
      expect(drawsContinue(messages)).toBe(false);
    }
  });

  it('cache fallback: the live answer is cached and restored with its turn end', () => {
    const live = uiMessageToChatMessage({
      id: 'a1',
      role: 'assistant',
      parts: [{ type: 'text', text: TEXT }, { type: TURN_END_PART_TYPE, data: END }],
    } as never);
    const cached = JSON.parse(JSON.stringify(sanitizeChatMessagesForCache([{ id: 'u1', role: 'user', content: QUESTION }, live])));
    expect(cached[1].parts.map((p: { type: string }) => p.type)).toEqual(['text', TURN_END_PART_TYPE]);
    const restored = hydratedMessagesToChatMessages(cached);
    expect(restored[1].turnEnd).toEqual(END);
    expect(drawsContinue(restored)).toBe(true);
  });
});
