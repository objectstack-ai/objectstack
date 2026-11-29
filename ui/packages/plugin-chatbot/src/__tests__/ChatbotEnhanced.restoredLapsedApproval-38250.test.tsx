/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A chat approval card RESTORED from a saved conversation reads its pending
 * action's row and shows where it settled, without waiting for a press
 * (objectstack#38250, after objectstack#34255).
 *
 * The transcript is the proposal, not its outcome: a restored card says
 * `approval-requested` whatever became of the item since. Before this, a card
 * whose item had lapsed kept Approve and Reject until someone pressed one and
 * met the lapse `409`. Now `useHitlInChat` reads each awaiting card's row once
 * (`GET …/pending-actions/:id`, the item read `@objectstack/client`'s
 * `pendingActions.get` uses): a lapsed row
 * reads Expired, a row a person rejected reads as that rejection, a row
 * approved, executed, failed or held elsewhere reads as the card reads that
 * outcome after its own press (objectstack#38344), and a row still pending, or
 * no answer, leaves the buttons. A press made while the read is still out
 * stands when the read lands. With several restored cards, the rows after the
 * first come from one list read filtered to the first row's conversation.
 *
 * The hook and the card run together and the assertions are on what a person
 * sees. Rendered in zh: 已过期 comes only from the pack.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { ChatbotEnhanced } from '../ChatbotEnhanced';
import { uiMessagesToChatMessages } from '../mapMessages';
import { useHitlInChat } from '../useHitlInChat';

const ZH_EXPIRED = '已过期';

/** A saved conversation's approval, restored: still `approval-requested`. */
const restored = () =>
  uiMessagesToChatMessages([
    {
      id: 'a1',
      role: 'assistant',
      parts: [
        {
          type: 'tool-action_delete_task',
          toolCallId: 'c1',
          state: 'output-available',
          input: { id: 't1' },
          output: {
            type: 'text',
            value: JSON.stringify({ status: 'pending_approval', pendingActionId: 'pa_9', message: 'Needs approval' }),
          },
        },
      ],
    },
  ]);

function Harness() {
  const messages = React.useMemo(() => restored(), []);
  const hitl = useHitlInChat({ messages, apiBase: '/api/v1/ai' });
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

const row = (fields: Record<string, unknown>) => ({
  id: 'pa_9',
  tool_name: 'action_delete_task',
  action_name: 'delete',
  object_name: 'task',
  tool_input: '{"id":"t1"}',
  proposed_at: new Date().toISOString(),
  ...fields,
});

/** Answer the row read with `body`; any other request fails the test. */
function stubRowRead(status: number, body: unknown) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method !== 'GET') throw new Error(`unexpected ${init?.method} ${url}`);
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) } as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderZh() {
  return render(
    <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
      <Harness />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a restored chat approval card reads where its pending action settled (objectstack#38250)', () => {
  it('shows Expired for a lapsed row, with no press and no buttons', async () => {
    const fetchMock = stubRowRead(200, {
      success: true,
      data: row({ status: 'rejected', rejection_reason: 'lapsed' }),
    });
    renderZh();

    const strip = await screen.findByTestId('tool-decision');
    expect(strip).toHaveAttribute('data-state', 'expired');
    expect(strip).toHaveTextContent(ZH_EXPIRED);
    expect(screen.queryByText('APPROVE')).not.toBeInTheDocument();
    expect(screen.queryByText('DENY')).not.toBeInTheDocument();
    // One read of this card's row, and nothing else sent.
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual(['/api/v1/ai/pending-actions/pa_9']);
  });

  it('keeps a row a person rejected a rejection, never Expired', async () => {
    // A decider is recorded, even with "lapsed" typed as the reason.
    stubRowRead(200, row({ status: 'rejected', rejection_reason: 'lapsed', decided_by: 'user_2' }));
    renderZh();

    const strip = await screen.findByTestId('tool-decision');
    expect(strip).toHaveAttribute('data-state', 'success');
    expect(strip).toHaveTextContent('Rejected: lapsed');
    expect(strip).not.toHaveTextContent(ZH_EXPIRED);
    expect(screen.queryByText('APPROVE')).not.toBeInTheDocument();
  });

  it('keeps a press made while the read is still out, when the read then answers lapsed', async () => {
    // The row read is held open; the decision answers at once.
    let answerRead: (r: Response) => void = () => {};
    const heldRead = new Promise<Response>((resolve) => {
      answerRead = resolve;
    });
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'GET') return heldRead;
      if (init?.method === 'POST' && url.endsWith('/pending-actions/pa_9/approve')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ status: 'executed', result: { ok: true } }) } as Response;
      }
      throw new Error(`unexpected ${init?.method} ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderZh();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByText('APPROVE'));
    const strip = await screen.findByTestId('tool-decision');
    await waitFor(() => expect(strip).toHaveAttribute('data-state', 'success'));
    expect(strip).toHaveTextContent('Approved — action executed.');

    // Only now does the read answer, with a lapsed row.
    answerRead({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(row({ status: 'rejected', rejection_reason: 'lapsed' })),
    } as Response);
    await heldRead;
    await new Promise((r) => setTimeout(r, 0));

    // The press stands: the late read did not turn the card Expired.
    const after = screen.getByTestId('tool-decision');
    expect(after).toHaveAttribute('data-state', 'success');
    expect(after).toHaveTextContent('Approved — action executed.');
    expect(after).not.toHaveTextContent(ZH_EXPIRED);
    expect(fetchMock.mock.calls.map(([u, i]) => `${i?.method} ${u}`)).toEqual([
      'GET /api/v1/ai/pending-actions/pa_9',
      'POST /api/v1/ai/pending-actions/pa_9/approve',
    ]);
  });

  it('leaves the buttons for a row still pending, and when the read gets no answer', async () => {
    const pending = stubRowRead(200, row({ status: 'pending' }));
    renderZh();
    await waitFor(() => expect(pending).toHaveBeenCalledTimes(1));
    // Let the read settle before looking.
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByText('APPROVE')).toBeInTheDocument();
    expect(screen.queryByTestId('tool-decision')).not.toBeInTheDocument();
    cleanup();

    const missing = stubRowRead(404, { success: false, error: { code: 'NOT_FOUND', message: 'gone' } });
    renderZh();
    await waitFor(() => expect(missing).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByText('APPROVE')).toBeInTheDocument();
    expect(screen.queryByTestId('tool-decision')).not.toBeInTheDocument();
  });
});

const ZH_HELD = '审批中';

/** Several restored approvals in one saved conversation, `c<n>` → `pa_<n>`. */
const restoredMany = (n: number) =>
  uiMessagesToChatMessages(
    Array.from({ length: n }, (_, i) => ({
      id: `a${i + 1}`,
      role: 'assistant' as const,
      parts: [
        {
          type: 'tool-action_delete_task',
          toolCallId: `c${i + 1}`,
          state: 'output-available' as const,
          input: { id: `t${i + 1}` },
          output: {
            type: 'text' as const,
            value: JSON.stringify({
              status: 'pending_approval',
              pendingActionId: `pa_${i + 1}`,
              message: 'Needs approval',
            }),
          },
        },
      ],
    })),
  );

function ManyHarness({ n }: { n: number }) {
  const messages = React.useMemo(() => restoredMany(n), [n]);
  const hitl = useHitlInChat({ messages, apiBase: '/api/v1/ai' });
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

function renderManyZh(n: number) {
  return render(
    <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
      <ManyHarness n={n} />
    </I18nProvider>,
  );
}

/**
 * Answer GETs by URL: `items` answers the item read of `/pending-actions/<id>`,
 * `list` answers `/pending-actions?conversationId=…`. A URL with no answer gets
 * a 404; any other method fails the test.
 */
function stubReads(answers: { items?: Record<string, unknown>; list?: Record<string, unknown> }) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method !== 'GET') throw new Error(`unexpected ${init?.method} ${url}`);
    const listMatch = /\/pending-actions\?conversationId=(.+)$/.exec(url);
    const itemMatch = /\/pending-actions\/([^/?]+)$/.exec(url);
    const body = listMatch
      ? answers.list?.[decodeURIComponent(listMatch[1])]
      : itemMatch
        ? answers.items?.[decodeURIComponent(itemMatch[1])]
        : undefined;
    if (body === undefined) return { ok: false, status: 404, text: async () => '' } as Response;
    return { ok: true, status: 200, text: async () => JSON.stringify(body) } as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** The decision strip of the card whose tool input names `t<n>`. */
async function stripOf(n: number) {
  await waitFor(() => expect(screen.getAllByTestId('tool-decision').length).toBeGreaterThanOrEqual(n));
  return screen.getAllByTestId('tool-decision')[n - 1];
}

describe('a restored chat approval card shows a row approved, executed, failed or held elsewhere as that outcome (objectstack#38344)', () => {
  it('reads an executed row as the press reads an executed approval, with no buttons', async () => {
    stubRowRead(200, { success: true, data: row({ status: 'executed', decided_by: 'user_1', result: '{"deleted":1}' }) });
    renderZh();

    const strip = await screen.findByTestId('tool-decision');
    expect(strip).toHaveAttribute('data-state', 'success');
    expect(strip).toHaveTextContent('Approved — action executed.');
    expect(screen.queryByText('APPROVE')).not.toBeInTheDocument();
    expect(screen.queryByText('DENY')).not.toBeInTheDocument();
  });

  it('reads a held row as waiting for approval, never as executed', async () => {
    stubRowRead(200, row({ status: 'held', decided_by: 'user_1' }));
    renderZh();

    const strip = await screen.findByTestId('tool-decision');
    expect(strip).toHaveAttribute('data-state', 'held');
    expect(strip).toHaveTextContent(ZH_HELD);
    expect(strip).not.toHaveTextContent('Approved — action executed.');
    expect(screen.queryByText('APPROVE')).not.toBeInTheDocument();
  });

  it('reads a failed row as the failure, with the row error or the press fallback', async () => {
    stubRowRead(200, row({ status: 'failed', decided_by: 'user_1', error: 'task t1 is locked' }));
    renderZh();
    const strip = await screen.findByTestId('tool-decision');
    expect(strip).toHaveAttribute('data-state', 'error');
    expect(strip).toHaveTextContent('task t1 is locked');
    expect(screen.queryByText('APPROVE')).not.toBeInTheDocument();
    cleanup();

    stubRowRead(200, row({ status: 'failed', decided_by: 'user_1' }));
    renderZh();
    const bare = await screen.findByTestId('tool-decision');
    expect(bare).toHaveAttribute('data-state', 'error');
    expect(bare).toHaveTextContent('Action approved but execution failed.');
  });

  it('reads an approved row with no outcome yet as an approval under way, never as executed', async () => {
    stubRowRead(200, row({ status: 'approved', decided_by: 'user_1' }));
    renderZh();

    const strip = await screen.findByTestId('tool-decision');
    expect(strip).toHaveAttribute('data-state', 'pending');
    expect(strip).toHaveTextContent('Approving…');
    expect(strip).not.toHaveTextContent('Approved — action executed.');
    expect(screen.queryByText('APPROVE')).not.toBeInTheDocument();
  });

  it('hands an executed row its stored result decoded, as the approve answer carries it', async () => {
    stubRowRead(200, row({ status: 'executed', decided_by: 'user_1', result: '{"deleted":1}' }));
    const messages = restored();
    const { result } = renderHook(() => useHitlInChat({ messages, apiBase: '/api/v1/ai' }));
    await waitFor(() => expect(result.current.decisions.c1).toBeDefined());
    expect(result.current.decisions.c1).toEqual({
      state: 'success',
      message: 'Approved — action executed.',
      decision: 'approved',
      result: { deleted: 1 },
    });
  });
});

describe('the restored rows of one conversation are read with one item read and one list read (objectstack#38344)', () => {
  it('reads the first row by id, then every other row through one list read of its conversation', async () => {
    const fetchMock = stubReads({
      items: { pa_1: row({ id: 'pa_1', status: 'executed', decided_by: 'u', conversation_id: 'conv_1' }) },
      list: {
        conv_1: {
          success: true,
          data: {
            items: [
              row({ id: 'pa_4', status: 'approved', decided_by: 'u', conversation_id: 'conv_1' }),
              row({ id: 'pa_3', status: 'failed', decided_by: 'u', error: 'locked', conversation_id: 'conv_1' }),
              row({ id: 'pa_2', status: 'held', decided_by: 'u', conversation_id: 'conv_1' }),
              row({ id: 'pa_1', status: 'executed', decided_by: 'u', conversation_id: 'conv_1' }),
            ],
            total: 4,
          },
        },
      },
    });
    renderManyZh(4);

    expect(await stripOf(4)).toBeInTheDocument();
    const strips = screen.getAllByTestId('tool-decision');
    expect(strips.map((s) => s.getAttribute('data-state'))).toEqual(['success', 'held', 'error', 'pending']);
    expect(within(strips[2]).getByText('locked')).toBeInTheDocument();
    expect(screen.queryByText('APPROVE')).not.toBeInTheDocument();
    // Two reads for four cards, whatever the count: never one per card.
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([
      '/api/v1/ai/pending-actions/pa_1',
      '/api/v1/ai/pending-actions?conversationId=conv_1',
    ]);
  });

  it('falls back to its own item read for a card the list does not answer', async () => {
    const fetchMock = stubReads({
      items: {
        pa_1: row({ id: 'pa_1', status: 'executed', decided_by: 'u', conversation_id: 'conv_1' }),
        pa_3: row({ id: 'pa_3', status: 'held', decided_by: 'u', conversation_id: 'conv_1' }),
      },
      list: { conv_1: { items: [row({ id: 'pa_2', status: 'executed', decided_by: 'u', conversation_id: 'conv_1' })], total: 1 } },
    });
    renderManyZh(3);

    expect(await stripOf(3)).toBeInTheDocument();
    expect(screen.getAllByTestId('tool-decision').map((s) => s.getAttribute('data-state'))).toEqual([
      'success',
      'success',
      'held',
    ]);
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([
      '/api/v1/ai/pending-actions/pa_1',
      '/api/v1/ai/pending-actions?conversationId=conv_1',
      '/api/v1/ai/pending-actions/pa_3',
    ]);
  });

  it('reads every card by id when the first row names no conversation, and sends no list read', async () => {
    const fetchMock = stubReads({
      items: {
        pa_1: row({ id: 'pa_1', status: 'executed', decided_by: 'u' }),
        pa_2: row({ id: 'pa_2', status: 'pending' }),
      },
    });
    renderManyZh(2);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getAllByTestId('tool-decision')).toHaveLength(1);
    // The pending card keeps its buttons.
    expect(screen.getByText('APPROVE')).toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([
      '/api/v1/ai/pending-actions/pa_1',
      '/api/v1/ai/pending-actions/pa_2',
    ]);
  });
});
