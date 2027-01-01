// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46635 — the "Named view" picker of a menu entry listed `view`
 * items only, so it was empty for an object whose list views are declared in
 * its own `listViews`, though the entry opens those by name.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MetadataCtx } from '@object-ui/react';
// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

const OBJECTS: Record<string, unknown> = {
  crm_task: {
    name: 'crm_task',
    label: 'Task',
    listViews: {
      overdue: { label: 'Overdue tasks', type: 'grid' },
      bare: { type: 'grid' },
      open: { label: 'Open, as the object says', type: 'grid' },
      'crm_task.open': { label: 'The same name again', type: 'grid' },
    },
  },
  crm_lead: { name: 'crm_lead', label: 'Lead' },
};

const client = vi.hoisted(() => ({
  get: vi.fn(),
  list: async (type: string) =>
    type === 'object'
      ? [{ name: 'crm_task', label: 'Task' }, { name: 'crm_lead', label: 'Lead' }]
      : type === 'view'
        ? [{ name: 'crm_task.open', label: 'Open tasks' }]
        : [],
}));
client.get.mockImplementation(async (_type: string, name: string) => OBJECTS[name]);

vi.mock('../useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));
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

function edit(entry: Entry) {
  const live = { entry };
  function Editor() {
    const [draft, setDraft] = React.useState<Record<string, unknown>>({ name: 'crm', label: 'CRM', navigation: [entry] });
    live.entry = (draft.navigation as Entry[])[0];
    return (
      <AppNavInspector
        type="app"
        name="crm"
        selection={{ kind: 'nav', id: 'navigation[0]' }}
        draft={draft}
        onPatch={(patch) => setDraft((d) => ({ ...d, ...patch }))}
        onClearSelection={() => {}}
        onSelectionChange={() => {}}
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

async function chooseNamedView() {
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Landing' }), { key: 'ArrowDown' });
  fireEvent.click(await screen.findByRole('option', { name: 'Named view' }));
  await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
  await userEvent.setup().click(screen.getByRole('combobox', { name: 'View' }));
}
const offered = () => screen.queryAllByRole('option').map((o) => o.textContent ?? '');

describe('AppNavInspector — the views an object declares itself (objectstack#46635)', () => {
  it('are offered beside the view items, each name once, and a pick stores the name the entry opens', async () => {
    const live = edit({ id: 'nav_tasks', type: 'object', label: 'Tasks', objectName: 'crm_task' });
    await chooseNamedView();
    await waitFor(() => expect(offered().some((o) => o.includes('Overdue tasks (overdue)'))).toBe(true));
    expect(offered().some((o) => o.includes('bare'))).toBe(true);
    expect(offered().some((o) => o.includes('Open tasks'))).toBe(true);
    // The object's `open` is another view than the item `crm_task.open`; the same name is not repeated.
    expect(offered().some((o) => o.includes('as the object says'))).toBe(true);
    expect(offered().some((o) => o.includes('The same name again'))).toBe(false);

    await userEvent.setup().click(screen.getByRole('option', { name: /Overdue tasks/ }));
    expect(live.entry).toMatchObject({ objectName: 'crm_task', viewName: 'overdue' });
  });

  it('CONTROL — an object with none offers none', async () => {
    edit({ id: 'nav_leads', type: 'object', label: 'Leads', objectName: 'crm_lead' });
    await chooseNamedView();
    await waitFor(() => expect(client.get).toHaveBeenCalledWith('object', 'crm_lead'));
    expect(offered().some((o) => /Overdue|bare|Open/.test(o))).toBe(false);
  });
});
