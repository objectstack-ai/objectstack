/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * One server refusal raises at most ONE error toast (objectui#13340), and none
 * while the open dialog shows it (objectstack#43605).
 *
 * A Setup form that collects action params (Users → Create User, Teams → Add
 * Member) runs its action from inside `ActionParamDialog`. A refusal reaches
 * the user on two surfaces: the dialog's own refusal line beside the input
 * (objectui#13161), and a toast. The toast must be raised once per refusal, by
 * one emitter: the runner's post-execution, through the console's
 * `toastHandler`. A second emitter on the same path (the api handler toasting
 * before it returns the refusal, or the session's end re-reporting a refusal
 * the run already reported) would put two identical toasts over the page.
 *
 * Driven through the console's OWN handlers — `toastHandler`, `apiHandler`
 * and `paramCollectionHandler` from `useConsoleActionRuntime`, wired into a
 * real `ActionRunner` the way `actionProviderProps` hands them over — down to
 * `sonner`, so every raiser on the path is counted, undeduplicated. Only the
 * network is faked: the authenticated fetch answers the create-user door's
 * 400 envelope.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';
import { ActionRunner, type ActionResult } from '@object-ui/core';

const REFUSAL = 'Either email or phoneNumber is required';

const { fetchMock } = vi.hoisted(() => ({
  fetchMock: vi.fn(async () =>
    new Response(
      JSON.stringify({ success: false, error: { code: 'BAD_REQUEST', message: 'Either email or phoneNumber is required' } }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    ),
  ),
}));

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => fetchMock,
}));
// Partial mock, the sibling suites' shape: `@object-ui/components` reaches for
// `createSafeTranslation` at import time, so a total double breaks the graph.
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/i18n')>()),
  useObjectLabel: () => ({
    fieldLabel: (_o: any, _n: any, l: any) => l,
    fieldOptionLabel: (_o: any, _f: any, _v: any, l: any) => l,
    actionParamText: (_o: any, _a: any, _p: any, _attr: any, fallback: any) => fallback,
    actionParamOptionLabel: (_o: any, _a: any, _p: any, _v: any, fallback: any) => fallback,
    actionDescription: (_o: any, _a: any, fallback: any) => fallback,
    actionSubmitText: (_o: any, _a: any, fallback: any) => fallback,
    actionCancelText: (_o: any, _a: any, fallback: any) => fallback,
  }),
  useObjectTranslation: () => ({
    t: (key: string, options?: any) => String(options?.defaultValue ?? key),
  }),
}));
vi.mock('../useActionModal', () => ({
  useActionModal: () => ({
    modalHandler: vi.fn(async () => ({ success: true })),
    modalElement: null,
    closeModal: () => {},
    resolveModalTarget: vi.fn(async () => null),
  }),
}));
vi.mock('sonner', () => {
  const fn: any = vi.fn();
  fn.error = vi.fn();
  fn.success = vi.fn();
  fn.info = vi.fn();
  fn.warning = vi.fn();
  fn.dismiss = vi.fn();
  return { toast: fn };
});

import { toast } from 'sonner';
// Paid during collection, not inside a clocked case: the runtime reaches the
// permissions evaluator through a dynamic import (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { useConsoleActionRuntime } from '../useConsoleActionRuntime';

type Runtime = ReturnType<typeof useConsoleActionRuntime>;

function Harness({ onReady }: { onReady: (runtime: Runtime) => void }) {
  const runtime = useConsoleActionRuntime({ dataSource: {}, objects: [] });
  const ready = React.useRef(false);
  if (!ready.current) {
    ready.current = true;
    onReady(runtime);
  }
  return <>{runtime.dialogs}</>;
}

/** Every error toast raised so far, whoever raised it. */
const errorToasts = () => vi.mocked(toast.error).mock.calls.map((c) => String(c[0]));

async function openCreateUser(extra: Record<string, unknown> = {}): Promise<{ result: () => ActionResult | undefined }> {
  let runtime!: Runtime;
  render(<Harness onReady={(r) => { runtime = r; }} />);
  const props = runtime.actionProviderProps;
  const runner = new ActionRunner(props.context as any);
  runner.setToastHandler(props.onToast as any);
  runner.setParamCollectionHandler(props.onParamCollection as any);
  runner.registerHandler('api', props.handlers!.api as any);

  let result: ActionResult | undefined;
  await act(async () => {
    void runner
      .execute({
        type: 'api',
        name: 'create_user',
        label: 'Create User',
        target: '/api/v1/auth/admin/create-user',
        params: [{ name: 'email', label: 'Email', type: 'text' }],
        ...extra,
      } as any)
      .then((r) => { result = r; });
  });
  await screen.findByLabelText('Email');
  return { result: () => result };
}

beforeEach(() => {
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.dismiss).mockClear();
  fetchMock.mockClear();
});

describe('console runtime — one refusal, one error toast (objectui#13340)', () => {
  it('a refused Confirm shows the server`s sentence in the dialog and raises no error toast (objectstack#43605)', async () => {
    await openCreateUser();
    fireEvent.click(screen.getByText('actionDialog.confirm'));

    expect(await screen.findByTestId('action-param-refusal')).toHaveTextContent(REFUSAL);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Settle anything still in flight before counting.
    await act(async () => {});
    // The panel is the one place the refusal is shown (objectstack#43605).
    expect(errorToasts()).toEqual([]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('a further refusal adds no toast, and cancelling afterwards adds none', async () => {
    const session = await openCreateUser();
    fireEvent.click(screen.getByText('actionDialog.confirm'));
    await screen.findByTestId('action-param-refusal');
    await waitFor(() => expect(screen.getByText('actionDialog.confirm').closest('button')).not.toBeDisabled());

    fireEvent.click(screen.getByText('actionDialog.confirm'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await screen.findByTestId('action-param-refusal');

    // Cancel ends the session with the refusal already reported: the runner
    // answers it without reporting it a second time.
    fireEvent.click(screen.getByText('actionDialog.cancel'));
    await waitFor(() => expect(session.result()).toBeDefined());
    await act(async () => {});
    expect(errorToasts()).toEqual([]);
  });
});

describe('console runtime — a refusal`s toast stays until the next run (objectstack#46050)', () => {
  it('raised after a dialog run, it has no end of its own and the next Confirm takes it away', async () => {
    vi.mocked(toast.error).mockReturnValueOnce('refusal-1');
    // The authored sentence is one the dialog does not show, so it is a toast.
    await openCreateUser({ errorMessage: 'The user was not created.' });
    fireEvent.click(screen.getByText('actionDialog.confirm'));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('The user was not created.', { duration: Infinity }));
    expect(toast.dismiss).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText('actionDialog.confirm').closest('button')).not.toBeDisabled());

    fireEvent.click(screen.getByText('actionDialog.confirm'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(toast.dismiss).toHaveBeenCalledWith('refusal-1');
  });
});
