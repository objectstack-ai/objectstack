/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46108 — a failed step of a screen flow stays on screen until the
 * person closes it, tries the step again or starts the flow again, as a refused
 * action does. `open` is what is on screen.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
// Loaded during collection, not on a case's clock.
import '@objectstack/formula/eval-permissions';
import { closeStandingRefusals } from '@object-ui/core';

const host = vi.hoisted(() => {
  const state = { open: [] as Array<{ id: number; message: unknown; duration?: number }>, seq: 0 };
  return {
    state,
    toast: {
      error: (message: unknown, data?: { duration?: number }) => {
        state.open.push({ id: ++state.seq, message, ...data });
        return state.seq;
      },
      dismiss: (id?: string | number) => { state.open = state.open.filter((entry) => entry.id !== id); },
      success: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
    },
  };
});
vi.mock('sonner', () => ({ toast: host.toast }));

const { FlowRunner } = await import('../FlowRunner');

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const refused = (message: string) =>
  answer({ success: false, error: { code: 'VALIDATION_FAILED', message, httpStatus: 409, details: { retryable: true } } }, 409);
const PAUSED = { success: true, data: { status: 'paused', runId: 'run-1', screen: { nodeId: 'discount', fields: [] } } };

const state = (runId: string, field: Record<string, unknown> = {}) => ({
  flowName: 'quote_generation',
  runId,
  screen: { nodeId: 'discount', title: 'Quote inputs', fields: [{ name: 'discount', label: 'Discount', type: 'number', ...field }] },
});

/** A server that refuses the first `failures` tries of the step, then finishes the run. */
function mount(runId: string, failures: Array<() => Response>, field?: Record<string, unknown>) {
  const tries = [...failures];
  const authFetch = vi.fn(async (url: string) => {
    if (url.endsWith('/screen')) return answer(PAUSED);
    const failure = tries.shift();
    return failure ? failure() : answer({ success: true, data: { status: 'completed' } });
  });
  render(
    <FlowRunner state={state(runId, field) as never} authFetch={authFetch} baseUrl="" onClose={vi.fn()} onComplete={vi.fn()} />,
  );
  return authFetch;
}
const submit = async () => userEvent.click(screen.getByRole('button', { name: 'Submit' }));

beforeEach(() => {
  closeStandingRefusals();
  host.state.open = [];
  host.toast.success.mockClear();
});
afterEach(cleanup);

describe('a failed screen-flow step stays on screen (objectstack#46108)', () => {
  it('no answer from the server: stays, and leaves when the next try goes through', async () => {
    mount('run-1', [() => { throw new Error('Failed to fetch'); }]);
    await submit();
    await waitFor(() => expect(host.state.open).toMatchObject([{ message: 'Failed to fetch', duration: Infinity }]));
    await submit();
    await waitFor(() => expect(host.toast.success).toHaveBeenCalledTimes(1));
    expect(host.state.open).toEqual([]);
  });

  it('refused by the server: the refusal stays', async () => {
    mount('run-2', [() => refused('The discount needs approval.')]);
    await submit();
    await waitFor(() => expect(host.state.open).toMatchObject([{ message: 'The discount needs approval.', duration: Infinity }]));
  });

  it('closed, then started again: the new run does not open under the old refusal', async () => {
    mount('run-4', [() => refused('The discount needs approval.')]);
    await submit();
    await waitFor(() => expect(host.state.open).toHaveLength(1));
    cleanup();
    // The dialog is gone; its refusal is still to be read.
    expect(host.state.open).toHaveLength(1);

    mount('run-5', []);
    expect(await screen.findByRole('button', { name: 'Submit' })).toBeInTheDocument();
    expect(host.state.open).toEqual([]);
    await submit();
    await waitFor(() => expect(host.toast.success).toHaveBeenCalledTimes(1));
    expect(host.state.open).toEqual([]);
  });

  it('a value out of bounds: one refusal, however often Submit is pressed', async () => {
    const authFetch = mount('run-3', [], { max: 10, defaultValue: 50 });
    await submit();
    await submit();
    expect(host.state.open).toMatchObject([{ message: 'Discount must be at most 10', duration: Infinity }]);
    expect(authFetch).not.toHaveBeenCalled();
  });
});
