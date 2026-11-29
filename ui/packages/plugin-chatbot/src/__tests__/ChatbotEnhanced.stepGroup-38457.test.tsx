// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38457 — one answer's body-less step turns read as ONE answer.
 *
 * The conversation store persists each step of an agent turn as its own
 * assistant row, so a reloaded multi-tool answer arrives as several assistant
 * messages with no prose — only a step row, some with a 「计算方式」 block.
 * Each was spaced like a separate reply (the conversation's turn gap) and each
 * drew its own 「计算方式」.
 *
 * Pinned against the real `ChatbotEnhanced`:
 *   - adjacent body-less step turns render inside one step group, which
 *     carries the in-message spacing instead of the turn gap;
 *   - the group draws ONE 「计算方式」 block holding every step's sources;
 *   - a user turn, or an assistant turn with prose, ends a group, so two
 *     separate turns keep the turn gap and their own blocks.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ChatbotEnhanced, type ChatbotEnhancedMessage } from '../ChatbotEnhanced';

afterEach(cleanup);

const source = (object: string, line: string) => ({ object, scope: 'visible_to_you', line });

/** One persisted step row: the placeholder text and the step's completed tool. */
function stepTurn(id: string, toolName: string, line?: string): ChatbotEnhancedMessage {
  return {
    id,
    role: 'assistant',
    content: `(called ${toolName})`,
    toolInvocations: [
      {
        toolCallId: `${id}-call`,
        toolName,
        state: 'output-available',
        ...(line ? { answerSource: source('crm_project', line) } : {}),
      },
    ],
  };
}

const question = (id: string, content: string): ChatbotEnhancedMessage => ({ id, role: 'user', content });

/** The conversation's own children: one per turn the turn gap separates. */
const conversationChildren = (container: HTMLElement) => {
  const first = container.querySelector('.is-user, .is-assistant, [data-testid="assistant-step-group"]');
  return Array.from(first!.parentElement!.children);
};

describe('step turns of one answer render as one group (objectstack#38457)', () => {
  it('three body-less step turns sit in one group at in-message spacing, with one 计算方式 block', () => {
    const { container } = render(
      <ChatbotEnhanced
        messages={[
          question('u1', '我有一个30万的数字化项目。立完项之后我要填什么表?'),
          stepTurn('a1', 'search_knowledge'),
          stepTurn('a2', 'query_records', 'Read the project record'),
          stepTurn('a3', 'get_record', 'Read the related forms'),
        ]}
      />,
    );

    const groups = screen.getAllByTestId('assistant-step-group');
    expect(groups).toHaveLength(1);
    const group = groups[0];
    // All three steps are inside the group, and the group — not each step —
    // is the conversation's child, so the turn gap falls only around it.
    expect(group.querySelectorAll('.is-assistant')).toHaveLength(3);
    expect(conversationChildren(container)).toHaveLength(2);
    // The in-message spacing (`MessageContent`'s own gap), not the turn gap.
    expect(group).toHaveClass('gap-2');

    // One 「计算方式」 for the whole answer, holding both steps' sources.
    expect(screen.getAllByTestId('answer-source')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'How this was computed' }));
    const block = screen.getByTestId('answer-source');
    expect(within(block).getByText('Read the project record')).toBeInTheDocument();
    expect(within(block).getByText('Read the related forms')).toBeInTheDocument();
  });

  it('CONTROL — two separate turns keep the turn gap and their own 计算方式 blocks', () => {
    const { container } = render(
      <ChatbotEnhanced
        messages={[
          question('u1', 'First question'),
          stepTurn('a1', 'query_records', 'First source'),
          question('u2', 'Second question'),
          stepTurn('a2', 'query_records', 'Second source'),
        ]}
      />,
    );
    expect(screen.queryByTestId('assistant-step-group')).toBeNull();
    expect(conversationChildren(container)).toHaveLength(4);
    expect(screen.getAllByTestId('answer-source')).toHaveLength(2);
  });

  it('CONTROL — a turn with prose ends the run: no group reaches across it', () => {
    render(
      <ChatbotEnhanced
        messages={[
          question('u1', 'Question'),
          stepTurn('a1', 'query_records', 'First source'),
          { id: 'a2', role: 'assistant', content: 'Here is what I found so far.' },
          stepTurn('a3', 'get_record', 'Second source'),
        ]}
      />,
    );
    expect(screen.queryByTestId('assistant-step-group')).toBeNull();
    expect(screen.getAllByTestId('answer-source')).toHaveLength(2);
  });
});
