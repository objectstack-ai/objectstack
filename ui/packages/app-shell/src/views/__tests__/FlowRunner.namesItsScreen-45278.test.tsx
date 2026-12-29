/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Every answer the dialog sends names the step it was given on
 * (objectstack#45278), and a tab left on a step the run has passed shows the
 * step the run is on instead of answering it.
 *
 * The run here is the server's: one run behind every dialog, which takes an
 * answer only for the screen it shows, and one that names none for any.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
// Loaded during collection, not on a case's clock.
import '@objectstack/formula/eval-permissions';
import { I18nProvider } from '@object-ui/react';
import { FlowRunner, type ScreenSpec } from '../FlowRunner';

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const AMOUNT: ScreenSpec = {
  nodeId: 'amount', title: 'Your claim', fields: [{ name: 'reason', label: 'Reason', type: 'text', required: true }],
};
/** The same field name as the step before it. */
const REVIEW: ScreenSpec = {
  nodeId: 'review', title: 'Review', fields: [{ name: 'reason', label: 'Reason', type: 'text' }],
};
/** A text and a button: any answer is a complete one. */
const CONFIRM: ScreenSpec = { nodeId: 'confirm', title: 'Pay out now?', description: 'This cannot be undone.', fields: [] };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function run(steps: ScreenSpec[]) {
  let at = 0;
  const taken: Array<{ step: string; inputs: unknown }> = [];
  const sent: Array<{ screenNodeId?: string }> = [];
  /** Answers the first send with a lost response, once the run took it. */
  const lose = { next: false };
  const authFetch = vi.fn(async (_url: string, init?: RequestInit): Promise<Response> => {
    const step = steps[at];
    if (init?.method !== 'POST') {
      return step ? json({ success: true, data: { runId: 'run_1', screen: step } }) : json({ success: false, error: { code: 'NOT_FOUND' } }, 404);
    }
    const body = JSON.parse(String(init.body));
    sent.push(body);
    if (!step || (body.screenNodeId !== undefined && body.screenNodeId !== step.nodeId)) {
      return json({ success: false, error: { code: 'RESUME_IN_PROGRESS', message: "Run 'run_1' has moved on" } }, 409);
    }
    taken.push({ step: step.nodeId, inputs: body.inputs });
    at += 1;
    if (lose.next) {
      lose.next = false;
      throw new TypeError('Failed to fetch');
    }
    const next = steps[at];
    return json({ success: true, data: next ? { success: true, status: 'paused', runId: 'run_1', screen: next } : { success: true, status: 'completed' } });
  });
  /** One browser tab, opened on the run's first step. */
  const tab = () => {
    const container = document.body.appendChild(document.createElement('div'));
    const onComplete = vi.fn();
    const view = render(
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <FlowRunner state={{ flowName: 'claim', runId: 'run_1', screen: steps[0]! }} authFetch={authFetch} baseUrl="" onClose={vi.fn()} onComplete={onComplete} />
      </I18nProvider>,
      { container },
    );
    return { onComplete, close: () => view.unmount() };
  };
  return { tab, sent, taken, lose };
}

const ALREADY = 'Your previous submission went through. The flow has moved on to this step.';
const dialog = () => within(screen.getByRole('dialog'));
const send = async (user: ReturnType<typeof userEvent.setup>) => user.click(dialog().getByRole('button', { name: 'Submit' }));

beforeEach(() => vi.clearAllMocks());

describe('FlowRunner names the step it answers', () => {
  it('each step by its own id', async () => {
    const user = userEvent.setup();
    const { tab, sent, taken } = run([AMOUNT, REVIEW, CONFIRM]);
    const { onComplete } = tab();
    await user.type(dialog().getByLabelText(/Reason/), 'taxi');
    await send(user);
    await screen.findByText('Review');
    await send(user);
    await screen.findByText('Pay out now?');
    await send(user);
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(sent.map((body) => body.screenNodeId)).toEqual(['amount', 'review', 'confirm']);
    expect(taken.map((answer) => answer.step)).toEqual(['amount', 'review', 'confirm']);
  });

  it.each([['a step with the same field', REVIEW], ['a confirmation with no fields', CONFIRM]])(
    'a second tab still on the first step shows %s, and its old answer is taken by none',
    async (_what, next) => {
      const user = userEvent.setup();
      const { tab, sent, taken } = run([AMOUNT, next]);
      const first = tab();
      await user.type(dialog().getByLabelText(/Reason/), 'taxi');
      await send(user);
      await screen.findByText(next.title!);
      first.close();

      tab();
      await user.type(dialog().getByLabelText(/Reason/), 'old tab');
      await send(user);

      expect(await screen.findByText(next.title!)).toBeInTheDocument();
      expect(screen.getByText(ALREADY)).toBeInTheDocument();
      expect(screen.queryByDisplayValue('old tab')).toBeNull();
      expect(toast.error).not.toHaveBeenCalled();
      expect(sent.map((body) => body.screenNodeId)).toEqual(['amount', 'amount']);
      expect(taken).toEqual([{ step: 'amount', inputs: { reason: 'taxi' } }]);
    },
  );

  it('an answer whose response was lost is not sent to the step after it', async () => {
    const user = userEvent.setup();
    const { tab, taken, lose } = run([AMOUNT, CONFIRM]);
    lose.next = true;
    tab();
    await user.type(dialog().getByLabelText(/Reason/), 'taxi');
    await send(user);
    expect(await screen.findByText('Pay out now?')).toBeInTheDocument();
    expect(screen.getByText(ALREADY)).toBeInTheDocument();
    expect(taken).toHaveLength(1);
  });
});
