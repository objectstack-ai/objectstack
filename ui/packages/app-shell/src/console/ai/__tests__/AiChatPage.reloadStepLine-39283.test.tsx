// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39283 — a reopened answer draws ONE step line, as the live one
 * did, not one per stored row.
 *
 * The conversation store writes one assistant row per step of an answer, each
 * stamped with the turn's `turnId`, and a `tool` row with each step's results.
 * The server history below is that shape, run through the real reload path:
 * `toUIMessages` → `hydratedMessagesToChatMessages` → `ChatbotEnhanced`, in
 * the shipped zh pack. The live line folds the turn's tools by name and shows
 * an elapsed time only while it measured one; a reloaded line has none.
 *
 * CONTROL: the same rows stored with no `turnId` keep one line per row, so the
 * pin reads the fold, not a renderer that folds everything.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { ChatbotEnhanced } from '@object-ui/plugin-chatbot';
import { hydratedMessagesToChatMessages } from '../aiChatHydration';
import { toUIMessages } from '../../../hooks/useChatConversation';

afterEach(cleanup);

const QUESTION = '各阶段的商机分布如何?';
const ANSWER = '商机分布在 4 个阶段。';

/** One query_records round, one round of five parallel aggregate_data, then thirteen single ones. */
const ROUNDS = [
  ['query_records'],
  Array.from({ length: 5 }, () => 'aggregate_data'),
  ...Array.from({ length: 13 }, () => ['aggregate_data']),
];

function storedHistory(turnId: string | undefined) {
  const stamp = turnId === undefined ? {} : { turnId };
  const rows: Array<{ id: string; role: string; content: unknown; turnId?: string }> = [
    { id: 'u1', role: 'user', content: QUESTION, ...stamp },
  ];
  ROUNDS.forEach((tools, r) => {
    const calls = tools.map((toolName, c) => ({ type: 'tool-call', toolCallId: `c${r}-${c}`, toolName, input: {} }));
    rows.push({
      id: `a${r}`,
      role: 'assistant',
      content: [{ type: 'text', text: `(called ${tools.join(', ')})` }, ...calls],
      ...stamp,
    });
    rows.push({
      id: `t${r}`,
      role: 'tool',
      content: calls.map((call) => ({
        type: 'tool-result',
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        output: { type: 'json', value: { ok: true } },
      })),
      ...stamp,
    });
  });
  rows.push({ id: 'answer', role: 'assistant', content: ANSWER, ...stamp });
  return rows;
}

function renderReloaded(turnId: string | undefined) {
  const messages = hydratedMessagesToChatMessages(toUIMessages(storedHistory(turnId)));
  return render(
    <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
      <ChatbotEnhanced messages={messages} />
    </I18nProvider>,
  );
}

describe('a reopened multi-round answer draws one step line (objectstack#39283)', () => {
  it('folds the turn\'s 15 stored step rows into one line: 2 步 · 查找相关记录 · 汇总相关数据 ×18', () => {
    renderReloaded('turn-1');
    const lines = screen.getAllByTestId('tool-phase-line');
    expect(lines).toHaveLength(1);
    // No elapsed time: none is persisted, so a reloaded line shows only its count.
    expect(screen.getByTestId('tool-phase-headline')).toHaveTextContent(/^2 步$/);
    expect(screen.getByTestId('tool-phase-steps')).toHaveTextContent(/^查找相关记录 · 汇总相关数据 ×18$/);
    // One answer: the body once, and no group of separate step messages.
    expect(screen.getAllByText(ANSWER)).toHaveLength(1);
    expect(screen.queryByTestId('assistant-step-group')).toBeNull();
  });

  it('CONTROL: the same rows stored with no turnId keep one line per row', () => {
    renderReloaded(undefined);
    expect(screen.getAllByTestId('tool-phase-line')).toHaveLength(ROUNDS.length);
  });
});
