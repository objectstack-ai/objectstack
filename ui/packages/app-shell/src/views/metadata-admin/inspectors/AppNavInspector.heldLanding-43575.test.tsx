// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43575 — choosing the "Named view" or "Record deep-link" landing
 * of a menu item shows the field to fill, though the draft holds no key for the
 * landing until that field has a value. The choice is held by the inspector,
 * never written, and ends when the entry it was made for is no longer the one
 * shown.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MetadataCtx } from '@object-ui/react';
import { validateMetadataDraft } from '../clientValidation';
// The source loads these through dynamic imports; load them here so the first
// load is paid during collection, never inside a case's timeout.
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

const client = vi.hoisted(() => ({
  list: async (type: string) =>
    type === 'object'
      ? [{ name: 'crm_task', label: 'Task' }, { name: 'crm_lead', label: 'Lead' }]
      : type === 'view'
        ? [{ name: 'crm_task.open', label: 'Open tasks' }]
        : [],
}));

vi.mock('../useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));

// The filter rows read their object's fields; no case here is about them.
vi.mock('../previews/useObjectFields', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectFields: () => ({ fields: [], loading: false, error: null }),
}));

import { AppNavInspector } from './AppNavInspector';

afterEach(cleanup);

const METADATA = {
  apps: [],
  objects: [{ name: 'crm_task', label: 'Task' }, { name: 'crm_lead', label: 'Lead' }],
  dashboards: [],
  reports: [],
  pages: [],
  loading: false,
  error: null,
  refresh: async () => {},
  invalidate: () => {},
  ensureType: async () => [],
  getItem: async () => null,
  getItemsByType: () => [],
  getTypeStatus: () => 'ready' as const,
};

type Entry = Record<string, unknown>;
type Draft = { name: string; label: string; navigation: Entry[] };

const TASKS: Entry = { id: 'nav_tasks', type: 'object', label: 'Tasks', objectName: 'crm_task' };

/** The editor's half: the draft and the selection, with the merge patch it applies. */
function edit(navigation: Entry[]) {
  const live = {
    draft: { name: 'crm', label: 'CRM', navigation } as Draft,
    /** An edit made anywhere but in the inspector: an undo, the source tab. */
    outside: (_next: Entry[]) => {},
    select: (_path: string) => {},
  };
  function Editor() {
    const [draft, setDraft] = React.useState(live.draft);
    const [path, setPath] = React.useState('navigation[0]');
    live.draft = draft;
    live.outside = (next) => act(() => setDraft((d) => ({ ...d, navigation: next })));
    live.select = (next) => act(() => setPath(next));
    return (
      <AppNavInspector
        type="app"
        name="crm"
        selection={{ kind: 'nav', id: path }}
        draft={draft}
        onPatch={(patch) => setDraft((d) => ({ ...d, ...(patch as Partial<Draft>) }))}
        onClearSelection={() => {}}
        onSelectionChange={(next) => next && setPath(next.id)}
        locale="en-US"
        readOnly={false}
      />
    );
  }
  render(
    <MetadataCtx.Provider value={METADATA as never}>
      <Editor />
    </MetadataCtx.Provider>,
  );
  return live;
}

const landing = () => screen.getByRole('combobox', { name: 'Landing' }).textContent;
const viewField = () => screen.queryByRole('combobox', { name: 'View' });
const recordField = () => screen.queryByRole('textbox', { name: 'Record ID' });

async function pick(label: string, option: RegExp) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'ArrowDown' });
  fireEvent.click(await screen.findByRole('option', { name: option }));
  await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
}

async function pickInCombo(label: string, option: RegExp) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name: label }));
  await user.click(await screen.findByRole('option', { name: option }));
}

const issues = async (draft: Draft) =>
  (await validateMetadataDraft('app', draft as never, undefined, { mode: 'edit' })).issues;

describe('objectstack#43575 — a chosen landing shows its field', () => {
  it('Named view: the field shows, nothing is written yet, and a picked view is saved', async () => {
    const live = edit([TASKS]);
    await pick('Landing', /^Named view$/);
    expect(landing()).toBe('Named view');
    expect(viewField()).not.toBeNull();
    expect(live.draft.navigation).toEqual([TASKS]);
    expect(await issues(live.draft)).toEqual([]);

    await pickInCombo('View', /Open tasks/);
    expect(live.draft.navigation).toEqual([{ ...TASKS, viewName: 'crm_task.open' }]);
    expect(landing()).toBe('Named view');
    expect(await issues(live.draft)).toEqual([]);
  });

  it('Record deep-link: the field shows, nothing is written yet, and a typed id is saved', async () => {
    const live = edit([TASKS]);
    await pick('Landing', /^Record deep-link$/);
    expect(landing()).toBe('Record deep-link');
    expect(live.draft.navigation).toEqual([TASKS]);
    expect(await issues(live.draft)).toEqual([]);
    // The open mode means nothing before there is a record.
    expect(screen.getByRole('combobox', { name: 'Open mode' })).toBeDisabled();

    fireEvent.change(recordField()!, { target: { value: 'rec1' } });
    expect(live.draft.navigation).toEqual([{ ...TASKS, recordId: 'rec1' }]);
    expect(landing()).toBe('Record deep-link');
    expect(screen.getByRole('combobox', { name: 'Open mode' })).toBeEnabled();
    expect(await issues(live.draft)).toEqual([]);
  });

  it('emptying the record id keeps its field, and removes the key', () => {
    const live = edit([{ ...TASKS, recordId: 'rec1' }]);
    fireEvent.change(recordField()!, { target: { value: '' } });
    expect(live.draft.navigation).toEqual([TASKS]);
    expect(recordField()).toHaveValue('');
    fireEvent.change(recordField()!, { target: { value: 'rec2' } });
    expect(live.draft.navigation).toEqual([{ ...TASKS, recordId: 'rec2' }]);
  });

  it('a landing already written gives way to the one chosen', async () => {
    const live = edit([{ ...TASKS, filters: { status: 'open' } }]);
    await pick('Landing', /^Named view$/);
    expect(viewField()).not.toBeNull();
    expect(live.draft.navigation).toEqual([TASKS]);
  });

  it('CONTROL: Default and the filtered slice are unchanged, also from a held landing', async () => {
    const live = edit([TASKS]);
    await pick('Landing', /^Named view$/);
    await pick('Landing', /^Filtered slice/);
    expect(landing()).toMatch(/^Filtered slice/);
    expect(live.draft.navigation).toEqual([{ ...TASKS, filters: {} }]);
    await pick('Landing', /^Record deep-link$/);
    await pick('Landing', /^Default view/);
    expect(landing()).toMatch(/^Default view/);
    expect(live.draft.navigation).toEqual([TASKS]);
  });
});

describe('objectstack#43575 — a held landing ends with the entry it was chosen for', () => {
  it('another menu item selected, and back', async () => {
    const live = edit([TASKS, { ...TASKS, id: 'nav_more', label: 'More' }]);
    await pick('Landing', /^Named view$/);
    expect(landing()).toBe('Named view');
    live.select('navigation[1]');
    expect(landing()).toMatch(/^Default view/);
    live.select('navigation[0]');
    expect(landing()).toMatch(/^Default view/);
  });

  it('two entries that share an id and an object do not share it', async () => {
    const live = edit([TASKS, { id: 'nav_g', type: 'group', label: 'G', children: [TASKS] }]);
    await pick('Landing', /^Named view$/);
    expect(landing()).toBe('Named view');
    live.select('navigation[1].children[0]');
    expect(landing()).toMatch(/^Default view/);
  });

  it('another entry now at the same place', async () => {
    const live = edit([TASKS, { ...TASKS, id: 'nav_more', label: 'More' }]);
    await pick('Landing', /^Named view$/);
    expect(landing()).toBe('Named view');
    live.outside([live.draft.navigation[1]]);
    expect(landing()).toMatch(/^Default view/);
  });

  it('the object changes', async () => {
    edit([TASKS]);
    await pick('Landing', /^Named view$/);
    expect(landing()).toBe('Named view');
    await pickInCombo('Object', /Lead/);
    expect(landing()).toMatch(/^Default view/);
  });

  it('the type changes, and changes back', async () => {
    edit([TASKS]);
    await pick('Landing', /^Record deep-link$/);
    expect(landing()).toBe('Record deep-link');
    await pick('Type', /^Page$/);
    await pick('Type', /^Object$/);
    await pickInCombo('Object', /Task/);
    expect(landing()).toMatch(/^Default view/);
  });

  it('an undo that brings another landing back, and the redo after it', async () => {
    const filtered = { ...TASKS, filters: { status: 'open' } };
    const live = edit([filtered]);
    await pick('Landing', /^Named view$/);
    expect(landing()).toBe('Named view');
    live.outside([filtered]);
    expect(landing()).toMatch(/^Filtered slice/);
    live.outside([TASKS]);
    expect(landing()).toMatch(/^Default view/);
  });

  it('the key got a value, and an undo takes it away', async () => {
    const live = edit([TASKS]);
    await pick('Landing', /^Named view$/);
    expect(landing()).toBe('Named view');
    await pickInCombo('View', /Open tasks/);
    live.outside([TASKS]);
    expect(landing()).toMatch(/^Default view/);
  });

  it('but not when the same entry is moved or renamed', async () => {
    const live = edit([TASKS, { ...TASKS, id: 'nav_more', label: 'More' }]);
    await pick('Landing', /^Named view$/);
    expect(landing()).toBe('Named view');
    fireEvent.change(screen.getByRole('textbox', { name: 'Label' }), { target: { value: 'My tasks' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move down' }));
    expect(live.draft.navigation.map((n) => n.label)).toEqual(['More', 'My tasks']);
    expect(landing()).toBe('Named view');
  });
});
