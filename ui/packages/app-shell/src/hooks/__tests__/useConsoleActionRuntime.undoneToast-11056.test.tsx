/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#11056 — the console action runtime's undo confirmation toast reads
 * the session's language.
 *
 * objectui#10969 made the Undo button on an undoable success toast read
 * `actions.undo`. Pressing that button runs this runtime's `useGlobalUndo`
 * `onUndo`, which raised a hard-coded English "Change undone" toast — so a
 * zh-CN session saw a Chinese button followed by an English confirmation. The
 * confirmation now reads `actions.undone` through the translator this runtime
 * already holds.
 *
 * Driven end to end: the real `ConsoleActionRuntimeProvider` (so the real
 * `<ActionProvider>`, `ActionRunner` and this runtime's `api` handler) runs an
 * `undoable` action under a real `I18nProvider`. The runner hands the toast
 * handler its Undo label; the toast's Undo button is then pressed, the real
 * `useGlobalUndo` writes the prior value back, and the toast that follows is
 * what is asserted. The en run is the control.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));

// Imported for real these drag in the modal/form graph; nothing here renders them.
vi.mock('../useActionModal', () => ({
  useActionModal: () => ({
    modalHandler: vi.fn(),
    modalElement: null,
    closeModal: () => {},
    resolveModalTarget: vi.fn(async () => null),
  }),
}));
vi.mock('../../views/ActionConfirmDialog', () => ({ ActionConfirmDialog: () => null }));
vi.mock('../../views/ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('../../views/ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('../../views/FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), dismiss: vi.fn() }),
}));

import { toast } from 'sonner';
import { I18nProvider } from '@object-ui/i18n';
import { globalUndoManager } from '@object-ui/core';
import { useAction } from '@object-ui/react';
import { ConsoleActionRuntimeProvider } from '../useConsoleActionRuntime';
// The source's `import()` target, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

const ZH = { defaultLanguage: 'zh', detectBrowserLanguage: false } as const;
const EN = { defaultLanguage: 'en', detectBrowserLanguage: false } as const;

/** An undoable single-record update, run through the runtime's generic `api` branch. */
const CLOSE_TASK = {
  type: 'api',
  name: 'close_task',
  label: 'Close',
  target: 'close_task',
  objectName: 'task',
  undoable: true,
  successMessage: 'Closed',
  bodyExtra: { status: 'closed' },
  params: { _rowRecord: { id: 't_1', status: 'open' } },
};

function Probe() {
  const { execute } = useAction();
  return <button onClick={() => { void execute({ ...CLOSE_TASK } as never); }}>run</button>;
}

const successToasts = () => vi.mocked(toast.success).mock.calls;

/** Run the action, press the success toast's Undo button, return the dataSource. */
async function runThenUndo(config: typeof ZH | typeof EN) {
  const dataSource = {
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  };
  render(
    <I18nProvider config={config} persistLanguage={false}>
      <ConsoleActionRuntimeProvider dataSource={dataSource} objects={[]} objectName="task">
        <Probe />
      </ConsoleActionRuntimeProvider>
    </I18nProvider>,
  );
  fireEvent.click(await screen.findByText('run'));

  await waitFor(() => expect(successToasts().some(([message]) => message === 'Closed')).toBe(true));
  const [, options] = successToasts().find(([message]) => message === 'Closed')!;
  const undoButton = (options as { action: { label: string; onClick: () => void } }).action;

  await act(async () => { undoButton.onClick(); });
  // The Undo wrote the captured prior value back — the toast below follows it.
  await waitFor(() => expect(dataSource.update).toHaveBeenCalledWith('task', 't_1', { status: 'open' }));
  return { undoLabel: undoButton.label };
}

afterEach(() => {
  cleanup();
  globalUndoManager.clear();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
  vi.mocked(toast.dismiss).mockReset();
});

describe('useConsoleActionRuntime — the undo confirmation toast (objectui#11056)', () => {
  it('zh: pressing the Chinese Undo button raises a Chinese confirmation', async () => {
    const { undoLabel } = await runThenUndo(ZH);

    expect(undoLabel).toBe('撤销');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已撤销更改'));
    expect(toast.success).not.toHaveBeenCalledWith('Change undone');
  });

  it('en: the confirmation is unchanged English', async () => {
    const { undoLabel } = await runThenUndo(EN);

    expect(undoLabel).toBe('Undo');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Change undone'));
  });
});

describe('useConsoleActionRuntime — an Undo refused because the record changed since (objectstack#42809)', () => {
  it('sends the version the action wrote, raises the save-conflict toast and no confirmation', async () => {
    const update = vi.fn(async (_o: string, _id: string, _d: unknown, opts?: { ifMatch?: string }) => {
      if (opts?.ifMatch) throw Object.assign(new Error('conflict'), { code: 'CONCURRENT_UPDATE' });
      return { id: 't_1', status: 'closed', updated_at: 'v2' };
    });
    const onRefresh = vi.fn();
    render(
      <I18nProvider config={EN} persistLanguage={false}>
        <ConsoleActionRuntimeProvider dataSource={{ update }} objects={[]} objectName="task" onRefresh={onRefresh}>
          <Probe />
        </ConsoleActionRuntimeProvider>
      </I18nProvider>,
    );
    fireEvent.click(await screen.findByText('run'));
    await waitFor(() => expect(successToasts().some(([message]) => message === 'Closed')).toBe(true));
    const [, options] = successToasts().find(([message]) => message === 'Closed')!;
    onRefresh.mockClear();

    await act(async () => { (options as { action: { label: string; onClick: () => void } }).action.onClick(); });

    expect(update).toHaveBeenLastCalledWith('task', 't_1', { status: 'open' }, { ifMatch: 'v2' });
    expect(toast.error).toHaveBeenCalledWith('Save conflict', {
      description: 'This record was changed after that action, so its latest values were kept.',
    });
    expect(toast.success).not.toHaveBeenCalledWith('Change undone');
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});

describe('useConsoleActionRuntime — a toast undoes its own change (objectstack#47537)', () => {
  function Rows() {
    const { execute } = useAction();
    return ['A', 'B'].map((id) => (
      <button
        key={id}
        onClick={() => {
          void execute({ ...CLOSE_TASK, successMessage: `Closed ${id}`, params: { _rowRecord: { id, status: 'open' } } } as never);
        }}
      >
        {`close ${id}`}
      </button>
    ));
  }

  /** Close A, then B; answers the writes made since, and each toast's Undo. */
  async function closeBoth() {
    const update = vi.fn(async (_object: string, _id: string, _data: unknown) => ({}));
    vi.mocked(toast.success).mockImplementation((message) => `toast of ${String(message)}`);
    render(
      <I18nProvider config={EN} persistLanguage={false}>
        <ConsoleActionRuntimeProvider dataSource={{ update }} objects={[]} objectName="task">
          <Rows />
        </ConsoleActionRuntimeProvider>
      </I18nProvider>,
    );
    for (const id of ['A', 'B']) {
      fireEvent.click(await screen.findByText(`close ${id}`));
      await waitFor(() => expect(successToasts().some(([message]) => message === `Closed ${id}`)).toBe(true));
    }
    update.mockClear();
    const pressToast = (id: string) => act(async () => {
      const [, options] = successToasts().find(([message]) => message === `Closed ${id}`)!;
      (options as { action: { label: string; onClick: () => void } }).action.onClick();
    });
    return { update, pressToast };
  }

  it('A, then B: the Undo on A undoes A alone', async () => {
    const { update, pressToast } = await closeBoth();
    await pressToast('A');
    expect(update.mock.calls).toEqual([['task', 'A', { status: 'open' }]]);
    expect(toast.success).toHaveBeenLastCalledWith('Change undone');
    expect(toast.dismiss).not.toHaveBeenCalledWith('toast of Closed B');
  });

  it('B undone with Ctrl+Z: its toast leaves, and its Undo sends nothing', async () => {
    const { update, pressToast } = await closeBoth();
    await act(async () => { fireEvent.keyDown(window, { key: 'z', ctrlKey: true }); });
    expect(update.mock.calls).toEqual([['task', 'B', { status: 'open' }]]);
    expect(vi.mocked(toast.dismiss).mock.calls).toEqual([['toast of Closed B']]);

    const raised = successToasts().length;
    await pressToast('B');
    expect(update).toHaveBeenCalledTimes(1);
    expect(successToasts()).toHaveLength(raised);
  });

  it('a refused undo says why, in the server\'s words, and confirms nothing (objectstack#47536)', async () => {
    const { update, pressToast } = await closeBoth();
    update.mockRejectedValueOnce(Object.assign(new Error('You may not edit this record'), { status: 403, code: 'PERMISSION_DENIED' }));
    await pressToast('A');
    expect(vi.mocked(toast.error).mock.calls).toEqual([['Action failed', { description: 'You may not edit this record' }]]);
    expect(toast.success).not.toHaveBeenCalledWith('Change undone');
  });
});
