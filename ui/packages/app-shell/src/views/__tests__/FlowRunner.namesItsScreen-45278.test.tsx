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
 * answer only for the screen it shows, and one that names none for any. Two
 * steps with one node id differ by `visitId` (objectstack#45783).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
// Loaded during collection, not on a case's clock.
import '@objectstack/formula/eval-permissions';
import { I18nProvider } from '@object-ui/react';
import { FlowRunner, type ScreenSpec } from '../FlowRunner';

// The record form, reduced to one input it keeps itself, as the real one does.
vi.mock('@object-ui/plugin-form', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ObjectForm: ({ schema }: any) => (
    <form onSubmit={(e) => { e.preventDefault(); schema.onSuccess({ id: 'rec_1' }); }}>
      <input aria-label="Account name" />
      <button type="submit">Save account</button>
    </form>
  ),
}));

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
  const sent: Array<{ screenNodeId?: string; screenVisitId?: string }> = [];
  /** Answers the first send with a lost response, once the run took it. */
  const lose = { next: false };
  const authFetch = vi.fn(async (_url: string, init?: RequestInit): Promise<Response> => {
    const step = steps[at];
    if (init?.method !== 'POST') {
      return step ? json({ success: true, data: { runId: 'run_1', screen: step } }) : json({ success: false, error: { code: 'NOT_FOUND' } }, 404);
    }
    const body = JSON.parse(String(init.body));
    sent.push(body);
    if (!step || (body.screenNodeId !== undefined && body.screenNodeId !== step.nodeId)
      || (body.screenVisitId !== undefined && body.screenVisitId !== step.visitId)) {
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
        <FlowRunner state={{ flowName: 'claim', runId: 'run_1', screen: steps[0]! }} authFetch={authFetch} baseUrl="" onClose={vi.fn()} onComplete={onComplete} dataSource={{}} />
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

describe('FlowRunner names the one showing of a step', () => {
  /** A form and the form of the flow it calls, as Studio names their nodes. */
  const CLAIM: ScreenSpec = { ...AMOUNT, nodeId: 'node_1', visitId: 'v1' };
  const CALLED: ScreenSpec = { ...REVIEW, nodeId: 'node_1', visitId: 'v2' };

  it('each showing by its own id, and a screen without one by its node alone', async () => {
    const user = userEvent.setup();
    const { tab, sent, taken } = run([CLAIM, CALLED, CONFIRM]);
    const { onComplete } = tab();
    await user.type(dialog().getByLabelText(/Reason/), 'taxi');
    await send(user);
    await screen.findByText('Review');
    await send(user);
    await screen.findByText('Pay out now?');
    await send(user);
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(sent.map((body) => body.screenVisitId)).toEqual(['v1', 'v2', undefined]);
    expect(sent[2]).not.toHaveProperty('screenVisitId');
    expect(taken).toHaveLength(3);
  });

  it.each([['the form of a called flow', CALLED], ['the same form again', { ...CLAIM, visitId: 'v2', title: 'Your claim, again' }]])(
    'a second tab shows %s, empty, and its old answer is taken by none',
    async (_what, next) => {
      const user = userEvent.setup();
      const { tab, taken } = run([CLAIM, next]);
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
      expect(taken).toEqual([{ step: 'node_1', inputs: { reason: 'taxi' } }]);
    },
  );

  it('an answer whose response was lost is not sent to the step after it', async () => {
    const user = userEvent.setup();
    const { tab, taken, lose } = run([CLAIM, CALLED]);
    lose.next = true;
    tab();
    await user.type(dialog().getByLabelText(/Reason/), 'taxi');
    await send(user);
    expect(await screen.findByText('Review')).toBeInTheDocument();
    expect(screen.getByText(ALREADY)).toBeInTheDocument();
    expect(screen.queryByDisplayValue('taxi')).toBeNull();
    expect(taken).toHaveLength(1);
  });

  it('a record form does not keep what was typed in the one before it', async () => {
    const user = userEvent.setup();
    const form = (visitId: string, title: string): ScreenSpec => ({
      nodeId: 'node_1', visitId, title, kind: 'object-form', objectName: 'account', mode: 'create', idVariable: 'accountId',
    });
    const { tab } = run([form('v1', 'New account'), form('v2', 'Second account')]);
    tab();
    await user.type(await screen.findByLabelText('Account name'), 'Acme');
    await user.click(screen.getByRole('button', { name: 'Save account' }));
    expect(await screen.findByText('Second account')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Account name')).toHaveValue(''));
  });
});
