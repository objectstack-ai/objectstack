// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40047 — a stopped turn stays labelled Stopped after a reload,
 * from server history, wherever the server stored its end.
 *
 * Under the stop no answer that arrives after it is stored, so the turn's last
 * stored message is often not an answer: the person's own message when the
 * stop came before any round was stored, or a `tool` row after a tool round.
 * The contract stores the stopped turn's end there
 * (`AiConversationMessageSchema.turnEnd`, "whatever its role"), and both
 * readers (`toUIMessages`, `hydratedMessagesToChatMessages`) take it from
 * there, through the console's chat (`useObjectChat` → `<ChatbotEnhanced>`).
 *
 * CONTROL: the same history with no stored turn end draws no label, and a
 * stopped turn end on the person's message offers no Continue.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ChatbotEnhanced, toRuntimeMessages, useObjectChat } from '@object-ui/plugin-chatbot';
import { hydratedMessagesToChatMessages } from '../aiChatHydration';
import { toUIMessages } from '../../../hooks/useChatConversation';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const QUESTION = 'Update every open opportunity.';
const STOPPED = { reason: 'stopped', wrapUp: false, resumable: false, resumesLeft: 0, turnId: 'turn_1', stopped: true };

/** The console's reload in small: stored rows → hydration → the chat hook → the drawn chat. */
function Reloaded({ rows }: { rows: unknown[] }) {
  const initialMessages = React.useMemo(() => hydratedMessagesToChatMessages(toUIMessages(rows as never)), [rows]);
  const chat = useObjectChat({
    api: '/api/v1/ai/agents/ask/chat',
    conversationId: 'c1',
    turnStopApiBase: '/api/v1/ai',
    initialMessages: initialMessages as never,
  });
  return <ChatbotEnhanced messages={toRuntimeMessages(chat.messages)} onResumeTurn={vi.fn()} />;
}

describe('a stopped turn stays Stopped after a reload (objectstack#40047)', () => {
  it('when the person\'s message is all the turn stored, the end is read there', () => {
    vi.stubGlobal('fetch', vi.fn());
    const rows = [{ id: 'u1', role: 'user', content: QUESTION, turnId: 'turn_1', turnEnd: STOPPED }];
    const hydrated = hydratedMessagesToChatMessages(toUIMessages(rows as never));
    expect(hydrated).toHaveLength(1);
    expect(hydrated[0].content).toBe(QUESTION);
    expect(hydrated[0].turnEnd).toEqual(STOPPED);

    render(<Reloaded rows={rows} />);
    expect(screen.getByText(QUESTION)).toBeInTheDocument();
    expect(screen.getAllByTestId('turn-stopped')).toHaveLength(1);
    expect(screen.queryByTestId('continue-turn-button')).toBeNull();
  });

  it('when a tool row ends the turn, the end goes onto the turn\'s answer', () => {
    vi.stubGlobal('fetch', vi.fn());
    const rows = [
      { id: 'u1', role: 'user', content: QUESTION, turnId: 'turn_1' },
      {
        id: 'a1',
        role: 'assistant',
        turnId: 'turn_1',
        content: [{ type: 'tool-call', toolCallId: 'call_1', toolName: 'update_record', input: { id: 'opp_1' } }],
      },
      {
        id: 't1',
        role: 'tool',
        turnId: 'turn_1',
        content: [{ type: 'tool-result', toolCallId: 'call_1', toolName: 'update_record', output: { ok: true } }],
        turnEnd: STOPPED,
      },
    ];
    const hydrated = hydratedMessagesToChatMessages(toUIMessages(rows as never));
    expect(hydrated.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(hydrated[1].turnEnd).toEqual(STOPPED);
    expect(hydrated[0].turnEnd).toBeUndefined();

    render(<Reloaded rows={rows} />);
    expect(screen.getAllByTestId('turn-stopped')).toHaveLength(1);
  });

  it('CONTROL: the same histories with no stored turn end draw no label', () => {
    vi.stubGlobal('fetch', vi.fn());
    render(<Reloaded rows={[{ id: 'u1', role: 'user', content: QUESTION, turnId: 'turn_1' }]} />);
    expect(screen.getByText(QUESTION)).toBeInTheDocument();
    expect(screen.queryByTestId('turn-stopped')).toBeNull();
  });
});
