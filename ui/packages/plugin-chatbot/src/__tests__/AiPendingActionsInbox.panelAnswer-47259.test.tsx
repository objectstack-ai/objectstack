/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A decision made in a sheet of the AI Approvals inbox is answered in that
 * sheet, and a decided action offers no second decision (objectstack#47259).
 *
 * Roles are read through the accessibility tree, so what an open sheet hides
 * from assistive technology is not found.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within, act } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import type { PendingActionRow } from '@objectstack/spec/contracts';
import { AiPendingActionsInbox } from '../AiPendingActionsInbox';

const REFUSED = 'Only the person the call ran as decides it';
const READ_FAILED = 'The list is not available right now';
const APPROVE = 'Approve & Execute';

const rowOf = (id: string): PendingActionRow => ({
  id,
  status: 'pending',
  object_name: 'crm_lead',
  action_name: `convert_${id}`,
  tool_name: `action_convert_${id}`,
  tool_input: '{}',
  proposed_by: 'user_1',
  proposed_at: new Date().toISOString(),
});

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, statusText: String(status), json: async () => body }) as unknown as Response;
const refusal = (status: number, message: string, details?: object) =>
  json(status, { success: false, error: { code: 'REFUSED', message, httpStatus: status, details } });
const listOf = (...rows: PendingActionRow[]) => json(200, { items: rows, total: rows.length });

type Answer = Response | Promise<Response>;

/** The inbox over two waiting actions. `server` can be changed between presses. */
async function openInbox(decision: () => Answer) {
  const server = { decision, list: (): Answer => listOf(rowOf('pa_1'), rowOf('pa_2')), decisions: 0 };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return server.list();
      server.decisions += 1;
      return server.decision();
    }),
  );
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <AiPendingActionsInbox pollInterval={0} />
    </I18nProvider>,
  );
  await screen.findByTestId('ai-inbox-view-pa_1');
  return server;
}

const openPanel = (id: string) => {
  fireEvent.click(screen.getByTestId(`ai-inbox-view-${id}`));
  return screen.getByRole('dialog');
};
const press = (panel: HTMLElement, name: string) => fireEvent.click(within(panel).getByRole('button', { name }));
const closePanel = async (panel: HTMLElement) => {
  press(panel, 'Close');
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AI Approvals: the answer to a decision made in a sheet (objectstack#47259)', () => {
  it('says a refused approval in the panel, and nowhere under it', async () => {
    await openInbox(() => refusal(403, REFUSED));
    const panel = openPanel('pa_1');
    press(panel, APPROVE);

    await waitFor(() => expect(within(panel).getByRole('alert')).toHaveTextContent(REFUSED));
    expect(screen.getAllByText(REFUSED)).toHaveLength(1);
    // Nothing was decided, so the person can try again.
    expect(within(panel).getByRole('button', { name: APPROVE })).toBeEnabled();
  });

  it('keeps the answer about one action out of the panel of another', async () => {
    await openInbox(() => refusal(403, REFUSED));
    const first = openPanel('pa_1');
    press(first, APPROVE);
    await within(first).findByRole('alert');

    await closePanel(first);
    expect(screen.getByRole('alert')).toHaveTextContent(REFUSED);
    const second = openPanel('pa_2');
    expect(within(second).queryByRole('alert')).not.toBeInTheDocument();
    expect(within(second).getByRole('button', { name: APPROVE })).toBeEnabled();
  });

  it('says a refused rejection in the reason sheet, and in the panel once that is closed', async () => {
    await openInbox(() => refusal(403, REFUSED));
    const panel = openPanel('pa_1');
    press(panel, 'Reject');
    const reason = screen.getByRole('dialog', { name: 'Reject this action?' });
    fireEvent.click(within(reason).getByTestId('ai-inbox-reject-confirm'));

    await waitFor(() => expect(within(reason).getByRole('alert')).toHaveTextContent(REFUSED));
    press(reason, 'Cancel');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(REFUSED));
    expect(within(panel).getByRole('alert')).toBeInTheDocument();
  });
});

describe('AI Approvals: a decided action is not decided twice (objectstack#47259)', () => {
  const spent = { pendingAction: { id: 'pa_1', status: 'failed', decided_by: 'user_1' } };

  it.each([
    ['executed', () => json(200, { status: 'executed' }), 'Executed', 'Approve for pa_1…: Executed'],
    ['held', () => json(200, { status: 'held' }), 'Waiting for approval', 'Approve for pa_1…: Waiting for approval'],
    ['failed while running', () => refusal(400, 'Name taken', spent), 'Failed', 'Action failed during execution: Name taken'],
    [
      'found lapsed',
      () => refusal(409, 'No longer pending', { reason: 'pending_action_lapsed' }),
      'Expired',
      'Approve for pa_1…: Expired · ',
    ],
  ])('an approval that was %s, when the read after it fails', async (_name, decision, status, line) => {
    const server = await openInbox(decision);
    const panel = openPanel('pa_1');
    server.list = () => refusal(503, READ_FAILED);
    press(panel, APPROVE);

    // The outcome and the failed read, both in the panel.
    await waitFor(() => {
      const said = within(panel).getAllByRole('alert').map((alert) => alert.textContent);
      expect(said).toEqual([expect.stringContaining(line), READ_FAILED]);
    });
    expect(within(panel).getAllByText(status, { exact: true }).length).toBeGreaterThan(0);
    expect(within(panel).queryByRole('button', { name: APPROVE })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();

    // Nor in the table or on the phone card. The other action still waits.
    await closePanel(panel);
    for (const face of ['ai-inbox', 'ai-inbox-card']) {
      expect(screen.queryByTestId(`${face}-approve-pa_1`)).not.toBeInTheDocument();
      expect(screen.queryByTestId(`${face}-reject-pa_1`)).not.toBeInTheDocument();
      expect(screen.getByTestId(`${face}-approve-pa_2`)).toBeEnabled();
    }
    expect(server.decisions).toBe(1);
  });

  it('a rejection, when the read after it fails', async () => {
    const server = await openInbox(() => json(200, { status: 'rejected', id: 'pa_1' }));
    const panel = openPanel('pa_1');
    press(panel, 'Reject');
    server.list = () => refusal(503, READ_FAILED);
    fireEvent.click(screen.getByTestId('ai-inbox-reject-confirm'));

    await waitFor(() => expect(within(panel).getAllByRole('alert')[0]).toHaveTextContent('Reject for pa_1…: Rejected'));
    expect(within(panel).queryByRole('button', { name: APPROVE })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
  });

  it('a list read that answers late, from before the approval, does not offer it again', async () => {
    const server = await openInbox(() => json(200, { status: 'executed' }));
    let answerLate: (response: Response) => void = () => {};
    server.list = () => new Promise<Response>((resolve) => { answerLate = resolve; });
    fireEvent.click(screen.getByTestId('ai-inbox-refresh'));
    server.list = () => refusal(503, READ_FAILED);
    const panel = openPanel('pa_1');
    press(panel, APPROVE);
    await waitFor(() => expect(within(panel).getAllByRole('alert')).toHaveLength(2));

    await act(async () => answerLate(listOf(rowOf('pa_1'), rowOf('pa_2'))));
    expect(within(panel).queryByRole('button', { name: APPROVE })).not.toBeInTheDocument();
  });

  it('reads the row as the list has it once the list says how it was decided', async () => {
    const server = await openInbox(() => json(200, { status: 'held' }));
    const panel = openPanel('pa_1');
    server.list = () => refusal(503, READ_FAILED);
    press(panel, APPROVE);
    expect(await within(panel).findByText('Waiting for approval')).toBeInTheDocument();

    server.list = () => listOf({ ...rowOf('pa_1'), status: 'executed', decided_by: 'user_2' });
    fireEvent.click(screen.getByTestId('ai-inbox-refresh'));
    expect(await within(panel).findByText('Executed')).toBeInTheDocument();
    expect(within(panel).getByText('user_2')).toBeInTheDocument();
  });
});
