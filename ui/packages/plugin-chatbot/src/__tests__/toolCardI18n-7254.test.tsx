/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectui#7254 — the copilot's tool cards, in the user's language.
 *
 * `humanizeToolName` grew a translator seam when the tool titles were found
 * untranslatable (cloud#1658), and then nothing used it: no locale pack
 * carried a `chatbot.tool.*` key and no call site passed a translator, so a
 * fully Chinese conversation still read "Propose blueprint · Awaiting
 * Approval". A dormant mechanism reads exactly like a working one from the
 * code, which is why this pin drives the RENDERED card through a real
 * `I18nProvider` rather than asserting the helper in isolation
 * (`tool-display-i18n.test.ts` already owns the helper).
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { ChatbotEnhanced, type ChatbotEnhancedMessage } from '../ChatbotEnhanced';

function renderZh(ui: React.ReactElement) {
  return render(
    <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
      {ui}
    </I18nProvider>,
  );
}

const lookup: ChatbotEnhancedMessage = {
  id: 'a1',
  role: 'assistant',
  content: '',
  toolInvocations: [
    {
      toolCallId: 't1',
      toolName: 'query_records',
      state: 'output-available',
      result: { records: [] },
    },
  ],
};

describe('tool cards under a zh console (objectui#7254)', () => {
  it('names the tool in Chinese instead of title-casing its internal name', () => {
    renderZh(<ChatbotEnhanced messages={[lookup]} onSendMessage={vi.fn()} />);
    expect(screen.getByText('查找相关记录')).toBeInTheDocument();
    expect(screen.queryByText('Query records')).not.toBeInTheDocument();
  });

  it('an unknown / third-party tool still degrades to the English title-caser', () => {
    renderZh(
      <ChatbotEnhanced
        messages={[
          {
            id: 'a3',
            role: 'assistant',
            content: '',
            toolInvocations: [
              { toolCallId: 't3', toolName: 'forecast_revenue', state: 'output-available', result: {} },
            ],
          },
        ]}
        onSendMessage={vi.fn()}
      />,
    );
    expect(screen.getByText(/Forecast revenue/)).toBeInTheDocument();
  });
});

// objectstack#41702 — a flow action run that paused on a form is drawn as
// waiting on it (「待填写表单」), never 「已完成」; a finished run still is.
describe('a flow action run paused on a form, under a zh console', () => {
  const run = (id: string, result: unknown): ChatbotEnhancedMessage => ({
    id,
    role: 'assistant',
    content: '',
    toolInvocations: [{ toolCallId: `${id}-t`, toolName: 'run_action', state: 'output-available', result }],
  });
  const paused = run('p1', {
    ok: true,
    action: 'reassign',
    objectName: 'crm_task',
    result: {
      success: true,
      status: 'paused',
      runId: 'run-1',
      screen: { nodeId: 'collect', title: 'New Assignee', fields: [{ name: 'owner' }] },
    },
  });
  const completed = run('c1', {
    ok: true,
    action: 'reassign',
    objectName: 'crm_task',
    result: { success: true, status: 'completed' },
  });

  it('the step row says it waits on a form, not 已完成', () => {
    renderZh(<ChatbotEnhanced messages={[paused]} onSendMessage={vi.fn()} />);
    expect(screen.getByText('待填写表单')).toBeInTheDocument();
    expect(screen.queryByText('已完成')).not.toBeInTheDocument();
  });

  it('control: a completed run still reads 已完成', () => {
    renderZh(<ChatbotEnhanced messages={[completed]} onSendMessage={vi.fn()} />);
    expect(screen.queryByText('待填写表单')).not.toBeInTheDocument();
  });

  it('the debug card badge waits on the form too', () => {
    renderZh(<ChatbotEnhanced messages={[paused]} onSendMessage={vi.fn()} processVisibility="debug" />);
    expect(screen.getByText('待填写表单')).toBeInTheDocument();
    expect(screen.queryByText('已完成')).not.toBeInTheDocument();
  });

  it('control: the debug card badge of a completed run reads 已完成', () => {
    renderZh(<ChatbotEnhanced messages={[completed]} onSendMessage={vi.fn()} processVisibility="debug" />);
    expect(screen.getByText('已完成')).toBeInTheDocument();
  });
});
