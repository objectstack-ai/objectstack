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

/**
 * The buttons after a press that failed (objectstack#46906): they stay when the
 * action still waits, and go when nothing is left to decide.
 */
describe('ChatbotEnhanced — the buttons after a failed press (objectstack#46906)', () => {
  type Answer = Response | Error;
  const pendingRow = { id: 'pa_1', status: 'pending' };

  /**
   * `posts` answer the presses in order. The action's row reads `pending` until
   * the first press; `rowAfter` answers the reads after it.
   */
  function stubPresses(posts: Answer[], rowAfter: Answer) {
    const queue = [...posts];
    let pressed = false;
    const doFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const isPress = init?.method === 'POST';
      if (isPress) pressed = true;
      const answer = isPress ? queue.shift()! : pressed ? rowAfter : reply(200, pendingRow);
      if (answer instanceof Error) throw answer;
      return answer;
    });
    vi.stubGlobal('fetch', doFetch);
    const calls = (method: string) => doFetch.mock.calls.filter(([, init]) => init?.method === method).length;
    return { presses: () => calls('POST'), reads: () => calls('GET') };
  }

  /** Mounts the card, waits for its first row read, and presses `label`. */
  async function pressOnce(sent: { reads: () => number }, label: 'APPROVE' | 'DENY') {
    render(<Harness />);
    await waitFor(() => expect(sent.reads()).toBe(1));
    fireEvent.click(screen.getByText(label));
  }

  const strip = () => screen.getByTestId('tool-decision');

  const refusal = (message: string, details?: Record<string, unknown>) => ({
    success: false,
    error: { code: 'X', message, ...(details ? { details } : {}) },
  });

  it.each([
    ['APPROVE', 'a 502, the row still pending', reply(502, undefined), reply(200, pendingRow), 'HTTP 502'],
    ['DENY', 'a 502, the row still pending', reply(502, undefined), reply(200, pendingRow), 'HTTP 502'],
    ['APPROVE', 'a 503, the row unreadable too', reply(503, refusal('Try again.')), reply(503, undefined), 'Try again.'],
    ['APPROVE', 'a lost answer, offline', new TypeError('Failed to fetch'), new TypeError('Failed to fetch'), 'Failed to fetch'],
    ['APPROVE', 'an ended session', reply(401, refusal('Sign in.')), reply(401, undefined), 'Sign in.'],
    ['APPROVE', 'a 409, the row still pending', reply(409, refusal('Busy.')), reply(200, pendingRow), 'Busy.'],
  ] as const)('%s, %s: says why and keeps both buttons', async (label, _case, post, row, words) => {
    await pressOnce(stubPresses([post], row), label);

    await waitFor(() => expect(strip()).toHaveAttribute('data-state', 'error'));
    expect(strip()).toHaveTextContent(words);
    expect(await screen.findByText('APPROVE')).toBeInTheDocument();
    expect(screen.getByText('DENY')).toBeInTheDocument();
  });

  it('a second press goes through from the kept buttons', async () => {
    const sent = stubPresses([reply(502, undefined), reply(200, { status: 'executed' })], reply(200, pendingRow));
    await pressOnce(sent, 'APPROVE');
    fireEvent.click(await screen.findByText('APPROVE'));

    await waitFor(() => expect(strip()).toHaveAttribute('data-state', 'success'));
    expect(sent.presses()).toBe(2);
    expect(screen.queryByText('APPROVE')).toBeNull();
  });

  // Refusals that settle the matter by themselves. The row is stubbed `pending`,
  // so reading it would bring the buttons back: it is not read.
  it.each([
    ['an approved run that failed with a 4xx', 400, refusal('Name is taken.', { pendingAction: { id: 'pa_1', status: 'failed' } })],
    ['an approved run that crashed with a 5xx', 500, refusal('The run crashed.', { pendingAction: { id: 'pa_1', status: 'failed' } })],
    ['no right to decide', 403, refusal('Not yours to decide.')],
    ['an action that is gone', 404, refusal('No such action.')],
  ])('%s: says why, no buttons', async (_case, status, body) => {
    const sent = stubPresses([reply(status, body)], reply(200, pendingRow));
    await pressOnce(sent, 'APPROVE');

    await waitFor(() => expect(strip()).toHaveAttribute('data-state', 'error'));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- one macrotask, so a wrong second read would have landed: proves the buttons do not come back
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(strip()).toHaveTextContent(body.error.message);
    expect(screen.queryByText('APPROVE')).toBeNull();
    expect(screen.queryByText('DENY')).toBeNull();
    expect(sent.reads()).toBe(1);
  });

  it.each([
    ['an expired action', reply(409, refusal('x', { reason: 'pending_action_lapsed' })), reply(200, pendingRow), 'expired'],
    ['already decided, the row unreadable', reply(409, refusal('Already decided.')), reply(404, undefined), 'error'],
    ['already rejected elsewhere', reply(409, refusal('Already decided.')), reply(200, { id: 'pa_1', status: 'rejected', decided_by: 'u1' }), 'success'],
    ['a lost answer whose action ran', new TypeError('Failed to fetch'), reply(200, { id: 'pa_1', status: 'executed' }), 'success'],
    ['a 504 whose run failed', reply(504, undefined), reply(200, { id: 'pa_1', status: 'failed', error: 'Name is taken.' }), 'error'],
  ] as const)('%s: settles with no buttons', async (_case, post, row, state) => {
    const sent = stubPresses([post], row);
    await pressOnce(sent, 'APPROVE');

    await waitFor(() => expect(strip()).toHaveAttribute('data-state', state));
    if (state !== 'expired') await waitFor(() => expect(sent.reads()).toBe(2));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- one macrotask, so a wrong second read would have landed: proves the buttons do not come back
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(strip()).toHaveAttribute('data-state', state);
    expect(screen.queryByText('APPROVE')).toBeNull();
    expect(screen.queryByText('DENY')).toBeNull();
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
