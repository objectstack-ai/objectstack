/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ⌘K palette on a record page lists every action the record's header
 * draws, first and in the header's order, and typing filters them ahead of
 * the search results (objectstack#43809).
 *
 * Pinned against the real palette and the real `page:header`, joined the way
 * `RecordDetailView` joins them (`RecordHeaderState.drawnActions`), so what a
 * row shows and what it runs are read off the header's own control.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, cleanup, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ComponentRegistry } from '@object-ui/core';
import { RecordHeaderStateContext } from '@object-ui/components';
import { ActionProvider, MetadataCtx, RecordContextProvider } from '@object-ui/react';
// A record hit's preview draws its key fields through `lazy()`: pay that load
// at import, not inside a clocked case.
import '@object-ui/plugin-detail';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
}));

// Reached through a dynamic import by the console sources under test: its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { CommandPalette } from './CommandPalette';
import { useRecordScope } from './recordScopes';
import { CommandPaletteProvider } from '../context/CommandPaletteProvider';
import { FavoritesProvider } from '../context/FavoritesProvider';
import { RecentItemsProvider } from '../context/RecentItemsProvider';

const DEAL = 'deal_43809';
const OBJECTS = [
  { name: DEAL, label: 'Deal', nameField: 'name', fields: { name: { type: 'text', label: 'Name' }, stage: { type: 'text', label: 'Stage' } } },
];
const CRM = { name: 'crm', label: 'CRM', navigation: [{ id: 'n_deal', type: 'object', objectName: DEAL, label: 'Deals' }] };
const RECORD = { id: 'D1', name: 'Harbour quote', stage: 'open' };
const HITS = [{ id: 'D7', name: 'Generate plant' }];

const onEdit = vi.fn();
const onDelete = vi.fn();
const onQuote = vi.fn();
const entry = (name: string, label: string, onClick: () => void, extra: Record<string, unknown> = {}) => ({ name, label, onClick, ...extra });
const HOST_ACTIONS = [
  entry('generate_quote', 'Generate quote', onQuote, { icon: 'file-text', order: 10 }),
  entry('sys_edit', 'Edit', onEdit, { icon: 'pencil', order: 100 }),
  entry('sys_share', 'Share', vi.fn(), { order: 110, component: 'action:menu', disabled: true, disabledReason: 'Sharing is off' }),
  entry('sys_delete', 'Delete', onDelete, { icon: 'trash-2', order: 120, variant: 'destructive', component: 'action:menu' }),
];

function PageHeader() {
  const Component = ComponentRegistry.get('page:header');
  if (!Component) throw new Error('page:header not registered');
  // eslint-disable-next-line react-hooks/static-components -- ComponentRegistry.get returns a registered component (stable), not one created during render
  return <Component schema={{ type: 'page:header' }} />;
}

/** The record page's header, joined to the palette as `RecordDetailView` joins it. */
function RecordPage({ actions = HOST_ACTIONS }: { actions?: unknown[] }) {
  const drawnActions = useRecordScope({ appSegment: 'crm', objectName: DEAL, recordId: RECORD.id, title: RECORD.name }, false);
  return (
    <ActionProvider>
      <RecordContextProvider objectName={DEAL} recordId={RECORD.id} data={RECORD} objectSchema={OBJECTS[0]} headerSystemActions={actions as never}>
        <RecordHeaderStateContext.Provider value={{ drawnActions }}>
          <PageHeader />
        </RecordHeaderStateContext.Provider>
      </RecordContextProvider>
    </ActionProvider>
  );
}

function Probe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
}

function tree(page: React.ReactNode, path = `/apps/crm/${DEAL}/record/D1`) {
  const metadata = {
    apps: [CRM], objects: [], dashboards: [], reports: [], pages: [],
    loading: false, error: null, refresh: async () => {}, invalidate: () => {},
    ensureType: async () => [], getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready' as const,
  };
  const ds = {
    find: vi.fn(async (_name: string, params: { $search?: string }) => ({
      data: HITS.filter((row) => row.name.toLowerCase().includes(String(params?.$search ?? '').toLowerCase())),
    })),
    findOne: vi.fn(async (_name: string, id: string) => HITS.find((row) => row.id === id) ?? null),
  };
  return (
    <MetadataCtx.Provider value={metadata as never}>
      <FavoritesProvider>
        <RecentItemsProvider>
          <MemoryRouter initialEntries={[`${path}?palette=1`]}>
            <CommandPaletteProvider>
              <Probe />
              {page}
              <CommandPalette apps={[CRM]} activeApp={CRM} objects={OBJECTS} onAppChange={() => {}} dataSource={ds} />
            </CommandPaletteProvider>
          </MemoryRouter>
        </RecentItemsProvider>
      </FavoritesProvider>
    </MetadataCtx.Provider>
  );
}

const input = () => document.querySelector('[cmdk-input]') as HTMLInputElement;
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const actionRows = () => screen.queryAllByTestId('palette-current-page-action');
const actionLabels = () => actionRows().map((row) => row.querySelector('.truncate')?.textContent);
const row = (label: string) => actionRows().find((el) => el.textContent?.includes(label));
const selected = () => document.querySelector('[cmdk-item][data-selected="true"]')?.getAttribute('data-value');
const values = (prefix: string) =>
  Array.from(document.querySelectorAll(`[cmdk-item][data-value^="${prefix}"]`)).map((el) => el.getAttribute('data-value'));

beforeEach(() => {
  onEdit.mockClear();
  onDelete.mockClear();
  onQuote.mockClear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('objectstack#43809 — the record\'s actions in the palette', () => {
  it('lists every action the header draws, its ⋯ included, first and in the header\'s order', async () => {
    render(tree(<RecordPage />));
    await waitFor(() => expect(actionLabels()).toEqual(['Generate quote', 'Edit', 'Share', 'Delete']));
    // They open the group: the favorites row stands after them, and the first is selected.
    expect(document.querySelectorAll('[cmdk-item]')[0]).toBe(actionRows()[0]);
    expect(selected()).toBe(`page-action current page ${DEAL} generate_quote`);
  });

  it('Enter runs the control\'s own handler, and the footer names it', async () => {
    render(tree(<RecordPage />));
    await waitFor(() => expect(actionRows()).toHaveLength(4));
    const hint = screen.getByTestId('palette-enter-hint');
    expect(hint.getAttribute('data-enter-action')).toBe('pageAction');
    expect(hint).toHaveTextContent('Generate quote');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onQuote).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(input()).toBeNull());
  });

  it('an action the header draws off is listed off, with its reason, and does nothing', async () => {
    render(tree(<RecordPage />));
    await waitFor(() => expect(row('Share')).toBeTruthy());
    expect(row('Share')!.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByTestId('palette-current-page-action-reason')).toHaveTextContent('Sharing is off');
    fireEvent.click(row('Share')!);
    expect(input()).not.toBeNull();
  });

  it('typing filters them ahead of the search results, and the selection stays on the action', async () => {
    render(tree(<RecordPage />));
    await waitFor(() => expect(actionRows()).toHaveLength(4));
    type('gener');
    expect(actionLabels()).toEqual(['Generate quote']);
    await waitFor(() => expect(values('record ')).toHaveLength(1), { timeout: 4000 });
    expect(document.querySelectorAll('[cmdk-item]')[0]).toBe(actionRows()[0]);
    expect(selected()).toBe(`page-action current page ${DEAL} generate_quote`);
    // The words name an entry, so no record is offered under them.
    expect(values('create as ')).toEqual([]);
  });

  it('CONTROL: words that name no action leave the group out, and the hit is selected', async () => {
    render(tree(<RecordPage />));
    await waitFor(() => expect(actionRows()).toHaveLength(4));
    type('plant');
    expect(actionRows()).toHaveLength(0);
    await waitFor(() => expect(selected()).toMatch(/^record /), { timeout: 4000 });
  });

  it('an action is found by its label, never by its machine name: the hit is selected', async () => {
    render(tree(<RecordPage actions={[entry('generate_quote', '生成报价单', onQuote), ...HOST_ACTIONS.slice(1)]} />));
    await waitFor(() => expect(row('生成报价单')).toBeTruthy());
    type('generate');
    expect(actionRows()).toHaveLength(0);
    await waitFor(() => expect(values('record ')).toHaveLength(1), { timeout: 4000 });
    expect(selected()).toMatch(/^record Generate plant/);
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onQuote).not.toHaveBeenCalled();
    expect(screen.getByTestId('location')).toHaveTextContent(`/${DEAL}/record/D7`);
  });

  it('follows the header: an action it stops drawing leaves the palette, and a page that leaves takes them all', async () => {
    const view = render(tree(<RecordPage />));
    await waitFor(() => expect(actionRows()).toHaveLength(4));
    view.rerender(tree(<RecordPage actions={HOST_ACTIONS.slice(0, 2)} />));
    await waitFor(() => expect(actionLabels()).toEqual(['Generate quote', 'Edit']));
    view.rerender(tree(null));
    await waitFor(() => expect(actionRows()).toHaveLength(0));
  });

  it('CONTROL: a list page with no record on screen lists none', async () => {
    render(tree(null, `/apps/crm/${DEAL}`));
    await waitFor(() => expect(screen.queryByTestId('palette-current-page-favorite')).not.toBeNull());
    expect(actionRows()).toHaveLength(0);
  });
});
