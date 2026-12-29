/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A decision the server refuses says WHY, not `HTTP 403` (objectstack#39049).
 *
 * The approve and reject doors answer a refusal with the error envelope
 * `{ success: false, error: { code, message, details: { reason } } }`. The
 * chat's inline card used to read `error` only when it was a bare string, so
 * every refusal drew "Approval failed: HTTP 403" — a rejection included. Now:
 *
 * - `details.reason: 'pending_action_session_required'` draws the localized
 *   sentence (rendered in zh, so the words can come only from the pack);
 * - any other envelope draws the server's own `error.message`;
 * - with no usable body the fallback names the button pressed: a failed
 *   rejection says "Rejection failed", never "Approval failed".
 *
 * The AI Approvals inbox maps the same reason to the same sentence.
 *
 * The hook and the card run together, through the real buttons, so each
 * assertion is what a person sees.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { ChatbotEnhanced } from '../ChatbotEnhanced';
import { uiMessagesToChatMessages } from '../mapMessages';
import { useHitlInChat } from '../useHitlInChat';
import { AiPendingActionsInbox } from '../AiPendingActionsInbox';

const ZH_SESSION_REQUIRED = '服务器拒绝了这次操作：只有本人登录的会话才能批准或拒绝 AI 动作。';

function transcript() {
  return uiMessagesToChatMessages([
    {
      id: 'a1',
      role: 'assistant',
      parts: [
        {
          type: 'tool-action_send_message',
          toolCallId: 'c1',
          state: 'output-available',
          input: { to: 'u1' },
          output: {
            type: 'text',
            value: JSON.stringify({ status: 'pending_approval', pendingActionId: 'pa_1', message: 'Needs approval' }),
          },
        },
      ],
    },
  ]);
}

function Harness() {
  const messages = React.useMemo(() => transcript(), []);
  const hitl = useHitlInChat({ messages });
  return (
    <ChatbotEnhanced
      messages={messages}
      onSendMessage={vi.fn()}
      onToolApprove={hitl.decide}
      toolDecisions={hitl.decisions}
      toolApproveLabel="APPROVE"
      toolDenyLabel="DENY"
    />
  );
}

const reply = (status: number, body: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  }) as Response;

/** Answers every decision POST with `answer`; the card's row read gets 404. */
function stubDecision(answer: Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? answer : reply(404, undefined),
    ),
  );
}

const SESSION_REQUIRED = {
  success: false,
  error: {
    code: 'PERMISSION_DENIED',
    message: 'Approving or rejecting a pending action takes a signed-in session.',
    details: { reason: 'pending_action_session_required', credential: 'authorization' },
  },
};

function renderZh(ui: React.ReactElement) {
  return render(
    <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>{ui}</I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ChatbotEnhanced — a refused decision says why (objectstack#39049)', () => {
  it('draws the localized session-required sentence, not HTTP 403', async () => {
    stubDecision(reply(403, SESSION_REQUIRED));
    renderZh(<Harness />);

    fireEvent.click(screen.getByText('APPROVE'));

    const strip = await screen.findByTestId('tool-decision');
    await waitFor(() => expect(strip).toHaveAttribute('data-state', 'error'));
    expect(strip).toHaveTextContent(ZH_SESSION_REQUIRED);
    expect(strip).not.toHaveTextContent('403');
    expect(strip).not.toHaveTextContent('Approval failed');
  });

  it('draws the server’s own message for a reason it does not know', async () => {
    stubDecision(
      reply(403, {
        success: false,
        error: { code: 'PERMISSION_DENIED', message: 'Not allowed here.', details: { reason: 'something_else' } },
      }),
    );
    renderZh(<Harness />);

    fireEvent.click(screen.getByText('APPROVE'));

    const strip = await screen.findByTestId('tool-decision');
    await waitFor(() => expect(strip).toHaveAttribute('data-state', 'error'));
    expect(strip).toHaveTextContent('Not allowed here.');
    expect(strip).not.toHaveTextContent('HTTP 403');
  });

  it('a failed rejection with no body says the rejection failed, never the approval, in the page’s language', async () => {
    stubDecision(reply(502, undefined));
    renderZh(<Harness />);

    fireEvent.click(screen.getByText('DENY'));

    const strip = await screen.findByTestId('tool-decision');
    await waitFor(() => expect(strip).toHaveAttribute('data-state', 'error'));
    expect(strip).toHaveTextContent('“拒绝”提交失败：HTTP 502');
    expect(strip).not.toHaveTextContent('通过');
  });
});

describe('AiPendingActionsInbox — a refused decision says why (objectstack#39049)', () => {
  it('draws the same localized sentence when approve is refused for want of a session', async () => {
    const row = {
      id: 'pa_pending',
      status: 'pending',
      object_name: 'sys_notification',
      action_name: 'send',
      tool_name: 'action_send_message',
      tool_input: '{}',
      proposed_by: 'user_1',
      proposed_at: new Date().toISOString(),
    };
    // `usePendingActions` reads bodies with `json()`.
    const json = (status: number, body: unknown) =>
      ({ ok: status >= 200 && status < 300, status, statusText: String(status), json: async () => body }) as unknown as Response;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === 'POST' ? json(403, SESSION_REQUIRED) : json(200, { items: [row], total: 1 }),
      ),
    );
    renderZh(<AiPendingActionsInbox pollInterval={0} />);
    await waitFor(() => expect(screen.getByRole('table')).toBeTruthy());

    fireEvent.click(within(screen.getByRole('table')).getByTestId('ai-inbox-approve-pa_pending'));

    await waitFor(() => expect(screen.getAllByText(new RegExp(ZH_SESSION_REQUIRED)).length).toBeGreaterThan(0));
    expect(screen.queryByText(/takes a signed-in session/)).toBeNull();
  });
});
