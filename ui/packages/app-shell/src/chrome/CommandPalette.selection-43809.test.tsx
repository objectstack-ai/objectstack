/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ⌘K palette on an object's list with rows ticked (objectstack#43809): the
 * first group is the selection's, with the selection bar's actions in its
 * order, run on the same rows; a chip in the input says what they act on.
 *
 * Pinned against the real palette and the real selection bar, inside the page
 * scope the list page's header registers.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, cleanup, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ActionProvider, MetadataCtx } from '@object-ui/react';
import { BulkActionBar, useListPageScope, type BulkActionBarProps } from '@object-ui/plugin-grid';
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
import { CommandPaletteProvider } from '../context/CommandPaletteProvider';
import { FavoritesProvider, recordFavoriteItem } from '../context/FavoritesProvider';
import { RecentItemsProvider, useRecentItems } from '../context/RecentItemsProvider';

const LEAD = 'lead_43809';
const OBJECTS = [{ name: LEAD, label: 'Lead', pluralLabel: 'Leads', nameField: 'name', fields: { name: { type: 'text', label: 'Name' } } }];
const CRM = { name: 'crm', label: 'CRM', navigation: [{ id: 'n_lead', type: 'object', objectName: LEAD, label: 'Leads' }] };
const ROWS = [{ id: 'L1', name: 'Ann' }, { id: 'L2', name: 'Bo' }, { id: 'L3', name: 'Cy' }];
const HITS = [{ id: 'L7', name: 'Convertible sofa' }];

const onAction = vi.fn();
const onActionDef = vi.fn();
const DEFS = [
  { name: 'convert', label: 'Convert lead', icon: 'arrow-right', operation: 'custom' },
  { name: 'assign', label: 'Assign', operation: 'custom' },
] as unknown as BulkActionBarProps['actionDefs'];

function ListPage({ rows }: { rows: typeof ROWS }) {
  const [scope, setScope] = React.useState<HTMLElement | null>(null);
  useListPageScope(scope);
  return (
    <ActionProvider>
      <div ref={setScope}>
        <BulkActionBar selectedRows={rows} actions={['delete']} actionDefs={DEFS} onAction={onAction} onActionDef={onActionDef} />
      </div>
    </ActionProvider>
  );
}

function Visit({ title }: { title: string }) {
  const { addRecentItem } = useRecentItems();
  const add = React.useRef(addRecentItem);
  React.useEffect(() => {
    add.current({ ...recordFavoriteItem('crm', LEAD, 'L1', title) } as never);
  }, [title]);
  return null;
}

function tree(page: React.ReactNode, path = `/apps/crm/${LEAD}`) {
  const metadata = {
    apps: [CRM], objects: [], dashboards: [], reports: [], pages: [],
    loading: false, error: null, refresh: async () => {}, invalidate: () => {},
    ensureType: async () => [], getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready' as const,
  };
  const ds = {
    find: vi.fn(async (_name: string, params: { $search?: string }) => ({
      data: HITS.filter((row) => row.name.toLowerCase().includes(String(params?.$search ?? '').toLowerCase())),
    })),
    findOne: vi.fn(async () => null),
  };
  return (
    <MetadataCtx.Provider value={metadata as never}>
      <FavoritesProvider>
        <RecentItemsProvider>
          <MemoryRouter initialEntries={[path]}>
            <CommandPaletteProvider>
              {page}
              <CommandPalette apps={[CRM]} activeApp={CRM} objects={OBJECTS} onAppChange={() => {}} dataSource={ds} />
            </CommandPaletteProvider>
          </MemoryRouter>
        </RecentItemsProvider>
      </FavoritesProvider>
    </MetadataCtx.Provider>
  );
}

/** The page first, then ⌘K over it, as a user opens it. */
function open(ui: React.ReactElement) {
  const view = render(ui);
  fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
  return view;
}

const input = () => document.querySelector('[cmdk-input]') as HTMLInputElement;
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const headings = () => Array.from(document.querySelectorAll('[cmdk-group-heading]')).map((el) => el.textContent);
const rows = () => screen.queryAllByTestId('palette-selection-action');
const labels = () => rows().map((row) => row.querySelector('.truncate')?.textContent);
const chip = () => screen.queryByTestId('palette-context-chip');

beforeEach(() => {
  onAction.mockClear();
  onActionDef.mockClear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('objectstack#43809 — the ticked rows\' actions in the palette', () => {
  it('the selection\'s group comes first, with the bar\'s actions and the number of rows each runs on', async () => {
    open(tree(<ListPage rows={ROWS} />));
    await waitFor(() => expect(labels()).toEqual(['Convert lead', 'Assign', 'Delete']));
    expect(headings().slice(0, 2)).toEqual(['Selected (3)', 'Current view']);
    expect(document.querySelectorAll('[cmdk-item]')[0]).toBe(rows()[0]);
    expect(screen.getAllByTestId('palette-selection-scope').map((el) => el.textContent)).toEqual(Array(3).fill('on 3 selected'));
    expect(screen.getByTestId('palette-enter-hint')).toHaveTextContent('Convert lead');
  });

  it('the input carries a chip with the count, and is described by it', async () => {
    open(tree(<ListPage rows={ROWS} />));
    await waitFor(() => expect(chip()).toHaveTextContent('3 Leads selected'));
    expect(input().getAttribute('aria-describedby')).toBe(chip()!.id);
    cleanup();
    open(tree(<ListPage rows={ROWS.slice(0, 2)} />));
    await waitFor(() => expect(chip()).toHaveTextContent('2 Leads selected'));
  });

  it('Enter runs the bar\'s action on those rows and closes the palette', async () => {
    open(tree(<ListPage rows={ROWS} />));
    await waitFor(() => expect(rows()).toHaveLength(3));
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onActionDef).toHaveBeenCalledWith(expect.objectContaining({ name: 'convert' }), ROWS);
    await waitFor(() => expect(input()).toBeNull());
  });

  it('Delete is the bar\'s Delete, which asks before it deletes', async () => {
    open(tree(<ListPage rows={ROWS} />));
    await waitFor(() => expect(rows()).toHaveLength(3));
    fireEvent.click(rows()[2]);
    expect(onAction).toHaveBeenCalledWith('delete', ROWS);
  });

  it('typing filters them ahead of the search results', async () => {
    open(tree(<ListPage rows={ROWS} />));
    await waitFor(() => expect(rows()).toHaveLength(3));
    type('conv');
    expect(labels()).toEqual(['Convert lead']);
    await waitFor(() => expect(document.querySelector('[cmdk-item][data-value^="record "]')).not.toBeNull(), { timeout: 4000 });
    expect(document.querySelectorAll('[cmdk-item]')[0]).toBe(rows()[0]);
    expect(rows()[0].getAttribute('data-selected')).toBe('true');
    // The chip stays: the words still act on the ticked rows.
    expect(chip()).not.toBeNull();
  });

  it('clearing the selection removes the group and the chip', async () => {
    const { rerender } = open(tree(<ListPage rows={ROWS} />));
    await waitFor(() => expect(rows()).toHaveLength(3));
    rerender(tree(<ListPage rows={[]} />));
    await waitFor(() => expect(rows()).toHaveLength(0));
    expect(headings()[0]).toBe('Current view');
    expect(chip()).toBeNull();
    expect(input().getAttribute('aria-describedby')).toBeNull();
  });

  it('on a record page the chip is the record\'s name, and the group is this record\'s', async () => {
    open(tree(<Visit title="Harbour quote" />, `/apps/crm/${LEAD}/record/L1`));
    await waitFor(() => expect(chip()).toHaveTextContent('Harbour quote'));
    expect(headings()[0]).toBe('This record');
  });

  it('CONTROL: a page that is neither shows no chip', async () => {
    open(tree(<ListPage rows={ROWS} />, '/apps/crm/dashboard/sales'));
    await waitFor(() => expect(input()).not.toBeNull());
    expect(chip()).toBeNull();
    expect(rows()).toHaveLength(0);
  });
});
