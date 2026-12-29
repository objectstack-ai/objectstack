/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A refusal on the record page is shown once (objectstack#45490): the record
 * page's half of `ActionParamDialog.refusalOnce-43605.test.tsx`.
 *
 * `RecordDetailView` mounts its own action runtime beside
 * `useConsoleActionRuntime`, and that copy did not hold the toast back.
 * Measured in Chromium at 390x844: an action with five values, started from a
 * record and refused, drew its sentence in the dialog and in a toast that lay
 * over Confirm for its 4 seconds.
 *
 * Driven through the handlers the page gives its `<ActionProvider>`, wired into
 * a real `ActionRunner`, the real `ActionParamDialog`, and `sonner` counted
 * undeduplicated. The action's door is a registered handler.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
// Paid during collection, not inside a clocked case (AGENTS.md, flaky-test discipline).
import '@object-ui/components';
import '@objectstack/formula/eval-permissions';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ActionRunner, type ActionResult } from '@object-ui/core';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(async () =>
    new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
  ),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(),
    warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

/** Capture the page's `<ActionProvider>` props while keeping the real provider. */
const captured: any[] = [];
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/react')>();
  return {
    ...actual,
    ActionProvider: (props: any) => {
      captured.push(props);
      return React.createElement(actual.ActionProvider as any, props);
    },
    SchemaRenderer: () => null,
  };
});

import { toast } from 'sonner';
import { MetadataCtx } from '@object-ui/react';
import { RecordDetailView } from './RecordDetailView';

const REFUSAL = 'The meter reading is lower than the last one.';
const OBJECT_NAME = 'work_order';
const RECORD_ID = 'wo-1';
const OBJECTS = [
  {
    name: OBJECT_NAME,
    label: 'Work Order',
    fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } },
  },
];
const METADATA = {
  objects: OBJECTS, pages: [], loading: false, error: null,
  refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
  getItem: async () => null, getItemsByType: () => [],
} as any;

/** A runner wired to the handlers the mounted record page hands its provider. */
async function mountRunner(answer: ActionResult): Promise<ActionRunner> {
  const dataSource = {
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async () => ({ id: RECORD_ID, name: 'WO-1001' })),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
  render(
    <MemoryRouter initialEntries={[`/app/demo/${OBJECT_NAME}/${RECORD_ID}`]}>
      <MetadataCtx.Provider value={METADATA}>
        <RecordDetailView
          dataSource={dataSource}
          objects={OBJECTS}
          onEdit={() => {}}
          objectNameOverride={OBJECT_NAME}
          recordIdOverride={RECORD_ID}
          embedded
        />
      </MetadataCtx.Provider>
    </MemoryRouter>,
  );
  const page = () => [...captured].reverse().find((p) => p.onParamCollection && p.context?.record?.id === RECORD_ID);
  await waitFor(() => expect(page()).toBeTruthy());
  const props = page();
  const runner = new ActionRunner(props.context);
  runner.setToastHandler(props.onToast);
  runner.setParamCollectionHandler(props.onParamCollection);
  runner.registerHandler('script', async () => answer);
  return runner;
}

const finish = (extra: Record<string, unknown> = {}) =>
  ({ type: 'script', name: 'finish', label: 'Finish', submitText: 'Finish now', target: 'finish', ...extra }) as any;
const READING = [{ name: 'reading', label: 'Meter Reading', type: 'text', required: true }];

/** Start the action, fill its one value and press the submit button. */
async function confirmWithReading(runner: ActionRunner, extra: Record<string, unknown> = {}) {
  await act(async () => { void runner.execute(finish({ params: READING, ...extra })); });
  fireEvent.change(await screen.findByLabelText(/Meter Reading/), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Finish now' }));
}

const errorToasts = () => vi.mocked(toast.error).mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  captured.length = 0;
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
  ));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('a refusal on the record page is shown once (objectstack#45490)', () => {
  it('with the dialog open: the panel shows the refusal and no toast repeats it', async () => {
    const runner = await mountRunner({ success: false, error: REFUSAL });
    await confirmWithReading(runner);

    await waitFor(() => expect(screen.getByTestId('action-param-refusal')).toHaveTextContent(REFUSAL));
    // Settle anything still in flight before counting.
    await act(async () => {});
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText(/Meter Reading/)).toHaveValue('5');
    expect(screen.getByRole('button', { name: 'Finish now' })).toBeEnabled();
    expect(errorToasts()).toEqual([]);
  });

  it('a sentence the dialog does not show (the authored `errorMessage`) keeps its toast', async () => {
    const runner = await mountRunner({ success: false, error: REFUSAL });
    await confirmWithReading(runner, { errorMessage: 'The order stays open.' });

    await waitFor(() => expect(screen.getByTestId('action-param-refusal')).toHaveTextContent(REFUSAL));
    await waitFor(() => expect(errorToasts()).toEqual(['The order stays open.']));
  });

  it('an action without values: the refusal is shown as a toast, as before', async () => {
    const runner = await mountRunner({ success: false, error: REFUSAL });
    await act(async () => { await runner.execute(finish()); });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(errorToasts()).toEqual([REFUSAL]);
  });

  it('the refusal stays until it is closed, and the next run takes it away (objectstack#46050)', async () => {
    vi.mocked(toast.error).mockReturnValueOnce('refusal-1');
    const runner = await mountRunner({ success: false, error: REFUSAL });
    await act(async () => { await runner.execute(finish()); });
    expect(toast.error).toHaveBeenCalledWith(REFUSAL, { duration: Infinity });
    expect(toast.dismiss).not.toHaveBeenCalledWith('refusal-1');

    await act(async () => { await runner.execute(finish()); });
    expect(toast.dismiss).toHaveBeenCalledWith('refusal-1');
  });

  it('a run that goes through closes the dialog and says so', async () => {
    const runner = await mountRunner({ success: true });
    await confirmWithReading(runner, { successMessage: 'WO-1001 is finished.' });

    await waitFor(() => expect(vi.mocked(toast.success).mock.calls.map((c) => c[0])).toEqual(['WO-1001 is finished.']));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(errorToasts()).toEqual([]);
  });
});
