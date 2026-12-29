/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A refusal is shown once (objectstack#43605).
 *
 * Measured in the console, showcase app, production server: Setup → Users →
 * Create User, the development seed password, Confirm. The dialog stayed
 * open and showed the refusal in its panel, and a toast said the same
 * sentence at the same time; at 390 px the toast lay over Confirm until it
 * closed, and a screen reader heard the sentence twice (the panel is a
 * `role="alert"`, a toast is a live region).
 *
 * The panel is the one place a refusal the open dialog shows is announced:
 * the console runtime raises no toast for it. A refusal with no dialog on
 * screen keeps its toast. Driven through the console's own handlers
 * (`toastHandler`, `apiHandler`, `paramCollectionHandler`), wired into a real
 * `ActionRunner` the way `actionProviderProps` hands them over, the real
 * `ActionParamDialog`, and `sonner` counted undeduplicated. Only the network
 * is faked: the create-user door answers its 400 envelope.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';
import { ActionRunner, type ActionResult } from '@object-ui/core';

const REFUSAL = 'Password is too common';

const { fetchMock } = vi.hoisted(() => ({
  fetchMock: vi.fn(async () =>
    new Response(
      JSON.stringify({ success: false, error: { code: 'BAD_REQUEST', message: 'Password is too common' } }),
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
vi.mock('../hooks/useActionModal', () => ({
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
import { useConsoleActionRuntime } from '../hooks/useConsoleActionRuntime';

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

function mountRunner(): ActionRunner {
  let runtime!: Runtime;
  render(<Harness onReady={(r) => { runtime = r; }} />);
  const props = runtime.actionProviderProps;
  const runner = new ActionRunner(props.context as any);
  runner.setToastHandler(props.onToast as any);
  runner.setParamCollectionHandler(props.onParamCollection as any);
  runner.registerHandler('api', props.handlers!.api as any);
  return runner;
}

const createUser = (params?: unknown[]) => ({
  type: 'api',
  name: 'create_user',
  label: 'Create User',
  target: '/api/v1/auth/admin/create-user',
  ...(params ? { params } : {}),
});

beforeEach(() => {
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  fetchMock.mockClear();
});

describe('a refusal is shown once (objectstack#43605)', () => {
  it('with the dialog open: the panel shows the refusal, once, and no toast repeats it', async () => {
    const runner = mountRunner();
    await act(async () => {
      void runner.execute(createUser([{ name: 'password', label: 'Password', type: 'text' }]) as any);
    });
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'password123' } });
    fireEvent.click(screen.getByText('actionDialog.confirm'));

    const panel = await screen.findByTestId('action-param-refusal');
    expect(panel).toHaveTextContent(REFUSAL);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Settle anything still in flight before counting.
    await act(async () => {});
    // The dialog is still on screen with the typed value: a refusal it shows.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveValue('password123');
    // Announced once: one alert carries the sentence, and no toast (a second
    // live region, the one that lay over Confirm at 390 px) is raised.
    expect(screen.getAllByRole('alert').filter((n) => n.textContent?.includes(REFUSAL))).toHaveLength(1);
    expect(errorToasts()).toEqual([]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('a refusal with a `userMessage`: the panel shows that sentence, and no toast repeats it (objectstack#44049)', async () => {
    const SENTENCE = 'Choose a longer password.';
    const runner = mountRunner();
    // The `/actions` door: `error` stays the diagnostic, the mark rides beside it.
    runner.registerHandler('script', async (): Promise<ActionResult> => (
      { success: false, error: 'password_policy: min_length', userMessage: SENTENCE }
    ));
    await act(async () => {
      void runner.execute({
        ...createUser([{ name: 'password', label: 'Password', type: 'text' }]),
        type: 'script',
      } as any);
    });
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'password123' } });
    fireEvent.click(screen.getByText('actionDialog.confirm'));

    const panel = await screen.findByTestId('action-param-refusal');
    expect(panel).toHaveTextContent(SENTENCE);
    expect(panel).not.toHaveTextContent('password_policy');
    await act(async () => {});
    expect(errorToasts()).toEqual([]);
  });

  it('with no dialog on screen: the refusal keeps its toast', async () => {
    const runner = mountRunner();
    let result: ActionResult | undefined;
    await act(async () => {
      result = await runner.execute(createUser() as any);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ success: false, error: REFUSAL });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(errorToasts()).toEqual([REFUSAL]));
  });
});
