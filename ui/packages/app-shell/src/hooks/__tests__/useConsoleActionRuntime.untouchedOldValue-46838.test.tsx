/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46838 — an action's param dialog opens filled from the list's row
 * and answers every param. A colleague may have changed the record since the
 * list was read: a field the person did not touch keeps the colleague's value,
 * and a field both changed is reported before it is written over.
 *
 * The real runner, the real dialog and the hook's own `api` handler, over a
 * data source that keeps one record and refuses a stale version.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
}));
vi.mock('../useActionModal', () => ({
  useActionModal: () => ({
    modalHandler: vi.fn(),
    modalElement: null,
    closeModal: () => {},
    resolveModalTarget: vi.fn(async () => null),
  }),
}));
vi.mock('../../views/FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }) }));

import { toast } from 'sonner';
import { ActionRunner, type ActionDef, type ActionResult } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import { useConsoleActionRuntime, type ConsoleActionRuntime } from '../useConsoleActionRuntime';
// The source's `import()` targets, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@object-ui/plugin-detail';

const OBJECTS = [{
  name: 'task',
  label: 'Task',
  fields: {
    title: { type: 'text', label: 'Title' },
    note: { type: 'text', label: 'Note' },
    status: { type: 'text', label: 'Status' },
    owner: { type: 'lookup', label: 'Owner', reference: 'sys_user' },
  },
}];

/** One stored record; a write naming another version than the stored one is refused. */
function server(initial: Record<string, unknown>) {
  let version = 1;
  const stored: Record<string, unknown> = { ...initial, updated_at: 'v1' };
  const put = (data: Record<string, unknown>) => Object.assign(stored, data, { updated_at: `v${++version}` });
  const update = vi.fn(async (_object: string, _id: string, data: Record<string, unknown>, opts?: { ifMatch?: string }) => {
    if (opts?.ifMatch && opts.ifMatch !== stored.updated_at) {
      throw Object.assign(new Error('Record was modified by another user'), {
        name: 'ConcurrentUpdateError', code: 'CONCURRENT_UPDATE',
        currentVersion: stored.updated_at, currentRecord: { ...stored },
      });
    }
    return { ...put(data) };
  });
  return { stored, update, colleague: put };
}

const EDIT: Partial<ActionDef> = {
  label: 'Edit task',
  actionParams: [
    { name: 'title', field: 'title', defaultFromRow: true },
    { name: 'note', field: 'note', defaultFromRow: true },
  ] as unknown as ActionDef['actionParams'],
};

const onRefresh = vi.fn();

function launch(source: ReturnType<typeof server>, row: Record<string, unknown>, action: Partial<ActionDef>) {
  let runtime: ConsoleActionRuntime | undefined;
  const Host = () => {
    runtime = useConsoleActionRuntime({
      dataSource: { update: source.update }, objects: OBJECTS, objectName: 'task', onRefresh,
    });
    return <>{runtime.dialogs}</>;
  };
  render(<I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}><Host /></I18nProvider>);
  const runner = new ActionRunner({});
  runner.registerHandler('api', (a, c) => runtime!.apiHandler(a, c));
  runner.setParamCollectionHandler((...args) => runtime!.paramCollectionHandler(...args));
  runner.setToastHandler((message, options) => { if (options?.type === 'error') toast.error(message); });
  let result!: Promise<ActionResult>;
  act(() => {
    result = runner.execute({
      type: 'api', name: 'edit_task', target: 'edit_task', ...action,
      params: { ...(action.params as object), _rowRecord: row },
    } as ActionDef);
  });
  return { result: () => result };
}

const type = async (label: string, value: string) =>
  fireEvent.change(await screen.findByLabelText(new RegExp(`^${label}`)), { target: { value } });
const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('console `api` handler — an old value nobody entered is not written (objectstack#46838)', () => {
  it('keeps the colleague\'s newer value of a field the person did not touch', async () => {
    const source = server({ id: 't1', title: 'Old', note: 'Old note' });
    const row = { ...source.stored };
    const run = launch(source, row, EDIT);
    await type('Title', 'Mine');
    source.colleague({ note: 'Theirs' });
    confirm();
    expect((await run.result()).success).toBe(true);
    expect(source.stored).toMatchObject({ title: 'Mine', note: 'Theirs' });
  });

  it('does so for a row that carries no version too', async () => {
    const source = server({ id: 't1', title: 'Old', note: 'Old note' });
    const run = launch(source, { id: 't1', title: 'Old', note: 'Old note' }, EDIT);
    await type('Title', 'Mine');
    source.colleague({ note: 'Theirs' });
    confirm();
    expect((await run.result()).success).toBe(true);
    expect(source.update.mock.calls).toEqual([['task', 't1', { title: 'Mine' }]]);
    expect(source.stored).toMatchObject({ title: 'Mine', note: 'Theirs' });
  });

  it('reads a relation the list expanded as the id it stores', async () => {
    const source = server({ id: 't1', title: 'Old', owner: 'u1' });
    const run = launch(source, { ...source.stored, owner: { id: 'u1', name: 'Ada' } }, {
      actionParams: [
        { name: 'title', field: 'title', defaultFromRow: true },
        { name: 'owner', field: 'owner', defaultFromRow: true },
      ] as unknown as ActionDef['actionParams'],
    });
    await type('Title', 'Mine');
    source.colleague({ owner: 'u2' });
    confirm();
    expect((await run.result()).success).toBe(true);
    expect(source.stored).toMatchObject({ title: 'Mine', owner: 'u2' });
  });

  it('writes nothing when nothing was entered', async () => {
    const source = server({ id: 't1', title: 'Old', note: 'Old note' });
    const run = launch(source, { ...source.stored }, { ...EDIT, undoable: true });
    await screen.findByLabelText(/^Title/);
    source.colleague({ note: 'Theirs' });
    confirm();
    const result = await run.result();
    expect(result.success).toBe(true);
    expect(result.undo).toBeUndefined();
    expect(source.update).not.toHaveBeenCalled();
  });

  it('still writes a param that copies another field, and a value the action fixes', async () => {
    const source = server({ id: 't1', title: 'Old', note: '', status: 'open' });
    const run = launch(source, { ...source.stored }, {
      actionParams: [
        { name: 'note', field: 'title', defaultFromRow: true },
        { name: 'status', field: 'status', defaultFromRow: true },
      ] as unknown as ActionDef['actionParams'],
      bodyExtra: { status: 'open' },
    });
    await screen.findByLabelText(/^Status/);
    confirm();
    expect((await run.result()).success).toBe(true);
    expect(source.update.mock.calls[0]).toEqual(['task', 't1', { note: 'Old', status: 'open' }, { ifMatch: 'v1' }]);
  });
});

describe('console `api` handler — a field both changed is reported first (objectstack#46838)', () => {
  it('says so in the dialog, reads the list again, and lets the person\'s value win when they confirm again', async () => {
    const source = server({ id: 't1', title: 'Old', note: 'Old note' });
    const run = launch(source, { ...source.stored }, { ...EDIT, undoable: true });
    await type('Title', 'Mine');
    source.colleague({ title: 'Theirs', note: 'Theirs' });
    confirm();
    expect(await screen.findByText(/was changed by someone else while you were editing/)).toBeTruthy();
    expect(source.stored).toMatchObject({ title: 'Theirs', note: 'Theirs' });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    confirm();
    const result = await run.result();
    expect(result.success).toBe(true);
    expect(source.stored).toMatchObject({ title: 'Mine', note: 'Theirs' });
    // Undo goes back to what the write replaced, not to what the list showed.
    expect(result.undo).toMatchObject({ undoData: { title: 'Theirs' }, redoData: { title: 'Mine' }, priorVersion: 'v2', version: 'v3' });
  });

  it('says so for an action without a dialog, and runs on the same row after this session wrote it', async () => {
    const source = server({ id: 't1', status: 'open' });
    const row = { ...source.stored };
    source.colleague({ status: 'won' });
    const first = await launch(source, row, { bodyExtra: { status: 'lost' } }).result();
    expect(first).toMatchObject({ success: false, error: 'This record was modified by someone else' });
    expect(source.stored.status).toBe('won');

    const mine = server({ id: 't2', status: 'open' });
    const held = { ...mine.stored };
    expect((await launch(mine, held, { bodyExtra: { status: 'lost' } }).result()).success).toBe(true);
    expect((await launch(mine, held, { bodyExtra: { status: 'won' } }).result()).success).toBe(true);
    expect(mine.stored.status).toBe('won');
  });

  it('is not refused by a change of a field it does not write', async () => {
    const source = server({ id: 't1', status: 'open', note: 'Old note' });
    const row = { ...source.stored };
    source.colleague({ note: 'Theirs' });
    const result = await launch(source, row, { bodyExtra: { status: 'lost' } }).result();
    await waitFor(() => expect(result.success).toBe(true));
    expect(source.stored).toMatchObject({ status: 'lost', note: 'Theirs' });
  });
});
