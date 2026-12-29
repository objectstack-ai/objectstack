/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A resume refused `404 RECORD_NOT_FOUND` names a record the answer carries, and
 * the run is still paused on the screen (objectstack#43185).
 *
 * 1. **A flat screen keeps Submit** and the values, so another record can be
 *    picked and sent.
 * 2. **An `object-form` step withdraws its save, and says the record was
 *    saved** rather than the server's sentence. The record is saved before
 *    the resume, so a second save writes a duplicate and is refused again.
 *    `ScreenView` is replaced for that step by a stub that draws the form's Save
 *    only while the runner asks for it (`showSubmit`), because a real
 *    `ObjectForm` needs a data source this pin is not about.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
// The screen's expression scope loads this on first use: paid here, not inside a clocked case.
import '@objectstack/formula/eval-permissions';

const toastError = vi.fn();
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }));

vi.mock('../ScreenView.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ScreenView.js')>();
  type Props = Parameters<typeof actual.ScreenView>[0];
  return {
    ...actual,
    ScreenView: (props: Props) =>
      actual.isObjectFormScreen(props.screen) ? (
        props.objectForm?.showSubmit !== false ? (
          <button type="button" onClick={() => props.objectForm?.onSuccess?.({ id: 'acc_1' })}>
            Stub save
          </button>
        ) : <p>Saved form</p>
      ) : (
        <actual.ScreenView {...props} />
      ),
  };
});

const { FlowRunner } = await import('../FlowRunner');
type ScreenSpec = import('../FlowRunner').ScreenFlowState['screen'];

const REFUSAL = 'This record does not exist, or you do not have access to it.';
const SAVED = "Your record was saved, but you don't have access to it, so this flow can't continue. Contact your administrator.";
const FLAT: ScreenSpec = {
  nodeId: 'pick', title: 'Pick', fields: [{ name: 'article', label: 'Article', type: 'text', required: true }],
};
const OBJECT_FORM: ScreenSpec = {
  nodeId: 'new_account', title: 'New account', kind: 'object-form', objectName: 'crm_account', idVariable: 'accountId',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** The server: every resume is refused, and the run still waits on `spec`. */
function mount(spec: ScreenSpec) {
  const resumes = vi.fn();
  const authFetch = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return json({ success: true, data: { runId: 'run_1', screen: spec } });
    resumes(JSON.parse(String(init.body)));
    return json({ success: false, error: { code: 'RECORD_NOT_FOUND', message: 'Record x not found', userMessage: REFUSAL, httpStatus: 404 } }, 404);
  });
  render(<FlowRunner state={{ flowName: 'f', runId: 'run_1', screen: spec }} authFetch={authFetch} baseUrl="" onClose={vi.fn()} onComplete={vi.fn()} />);
  return { resumes };
}

describe('FlowRunner — a resume refused for a record it names (objectstack#43185)', () => {
  it('a flat screen shows the refusal and keeps the value and Submit, so a second answer goes out', async () => {
    const { resumes } = mount(FLAT);
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox'), 'hidden');
    await user.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(REFUSAL));
    expect(screen.getByRole('textbox')).toHaveValue('hidden');
    await user.type(screen.getByRole('textbox'), '2');
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(resumes).toHaveBeenCalledTimes(2));
    expect(resumes).toHaveBeenLastCalledWith({ inputs: { article: 'hidden2' }, screenNodeId: 'pick' });
  });

  it('an `object-form` step says its record was saved and withdraws its save, so no second one is written', async () => {
    const { resumes } = mount(OBJECT_FORM);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Stub save' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(SAVED));
    expect(screen.queryByText(REFUSAL)).toBeNull();
    expect(toastError).toHaveBeenLastCalledWith(SAVED);
    expect(resumes).toHaveBeenCalledExactlyOnceWith({ inputs: { accountId: 'acc_1' }, screenNodeId: 'new_account' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stub save' })).toBeNull());
  });
});
