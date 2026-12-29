/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43834: filtering a list by a field of the related record, through
 * the real `ListView`, its condition row and its permission provider. What is
 * offered, what the query carries, what the panel says about records without a
 * related one, and a condition whose field is gone. And the column menu's way
 * into the same panel, for a related column and a column of the list itself.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { registerAllFields } from '@object-ui/fields';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import '@object-ui/components';
import { ComponentRegistry } from '@object-ui/core';
import { ListView } from '../ListView';

registerAllFields();
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const DEFS: Record<string, unknown> = {
  deal: {
    name: 'deal',
    nameField: 'name',
    fields: {
      name: { type: 'text', label: 'Deal' },
      account: { type: 'lookup', label: 'Account', reference: 'account' },
      partners: { type: 'lookup', label: 'Partners', reference: 'account', multiple: true },
    },
  },
  account: {
    name: 'account',
    fields: {
      name: { type: 'text', label: 'Name' },
      industry: { type: 'select', label: 'Industry', options: [{ value: 'retail', label: 'Retail' }, { value: 'tech', label: 'Technology' }] },
      tags: { type: 'multiselect', label: 'Tags', options: [{ value: 'vip', label: 'VIP' }] },
      rating: { type: 'text', label: 'Rating' },
      parent: { type: 'lookup', label: 'Parent account', reference: 'account' },
    },
  },
};
const ROWS = [{ id: 'd1', name: 'Shelves', account: { id: 'a1', name: 'Northwind', industry: 'retail' } }];

const READ = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false };
const member = (over: Partial<MePermissionsAuthenticatedResponse> = {}): MePermissionsAuthenticatedResponse => ({
  authenticated: true, userId: 'u1', tenantId: null, hasAnyQueue: false, objectsUsingQueues: [], positions: [],
  permissionSets: ['member'], objects: { deal: READ, account: READ }, fields: {}, ...over,
});
const row = (field: string, operator: string, value?: unknown) => ({ id: `r-${field}`, field, operator, value });

function mount({ perms = member(), rows = [], logic = 'and', filter, viewType = 'grid', columns = ['name', 'account'], view, defOf = async (name: string) => DEFS[name] }: {
  perms?: MePermissionsAuthenticatedResponse;
  rows?: Array<ReturnType<typeof row>>;
  filter?: unknown;
  logic?: 'and' | 'or';
  viewType?: string;
  columns?: string[];
  view?: Record<string, unknown>;
  defOf?: (name: string) => Promise<unknown>;
} = {}) {
  const stored = vi.fn();
  const find = vi.fn(async (_object: string, _params?: { $filter?: unknown }) => ({ data: ROWS, total: ROWS.length }));
  const dataSource = {
    find, findOne: vi.fn(async () => null), create: vi.fn(), update: vi.fn(), delete: vi.fn(), getObjectSchema: vi.fn(defOf),
  };
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
        <MePermissionsProvider initialPermissions={perms}>
          <ListView
            schema={{ type: 'list-view', objectName: 'deal', viewType, columns, ...(filter ? { filter } : {}), ...view } as unknown as ListViewSchema}
            dataSource={dataSource}
            initialFilters={{ id: 'root', logic, conditions: rows } as never}
            onFilterChange={stored}
          />
        </MePermissionsProvider>
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  const sent = () => find.mock.calls.filter(([object]) => object === 'deal').map(([, params]) => params?.$filter);
  return { dataSource, stored, sent };
}

async function openFilterFields() {
  await screen.findByText('Shelves');
  fireEvent.click(screen.getByTestId('condition-add-filter'));
}
async function openAccountFields() {
  await openFilterFields();
  fireEvent.click(await screen.findByRole('button', { name: 'Fields of Account' }));
  return waitFor(() => {
    const names = within(screen.getByTestId('filter-panel-fields-related-account')).getAllByRole('button').map((b) => b.textContent);
    expect(names.length).toBeGreaterThan(0);
    return names;
  });
}

describe('filtering by a field of the related record', () => {
  it('offers what 「Add column」 offers, and filters by the related field in its own words', async () => {
    const { sent, stored } = mount();
    expect(await openAccountFields()).toEqual(['Name', 'Industry', 'Tags', 'Rating']);
    // A list of records and a person open to nothing.
    expect(screen.queryByRole('button', { name: 'Fields of Partners' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Account › Industry' }));
    fireEvent.click(await screen.findByTestId('filter-panel-values-option-retail'));
    await waitFor(() => expect(sent().at(-1)).toEqual(['account', '=', { industry: { $in: ['retail'] } }]));
    expect(screen.getByTestId('filter-chip-account.industry')).toHaveTextContent('Account › Industry: Retail');
    // What the host keeps is the row, as for a field of the list itself.
    expect(stored.mock.calls.at(-1)![0].conditions).toMatchObject([{ field: 'account.industry', operator: 'in', value: ['retail'] }]);
  });

  it('leaves out what the server does not filter by, and keeps a condition already held on it', async () => {
    const deal = DEFS.deal as { fields: Record<string, unknown> };
    const account = DEFS.account as { fields: Record<string, unknown> };
    const defs: Record<string, unknown> = {
      deal: { ...deal, fields: { ...deal.fields, vendor: { type: 'lookup', label: 'Vendor', reference: 'vendor' }, plant: { type: 'lookup', label: 'Plant', reference: 'plant' } } },
      account: { ...account, enable: { apiMethods: ['list'] }, fields: { ...account.fields, score: { type: 'formula', label: 'Score' } } },
      vendor: { ...account, name: 'vendor', enable: { apiEnabled: false } },
      plant: { ...account, name: 'plant', enable: { apiMethods: ['get'] } },
    };
    const perms = member({ objects: { deal: READ, account: READ, vendor: READ, plant: READ } });
    const { sent } = mount({ perms, defOf: async (name) => defs[name], rows: [row('account.score', 'gt', 3), row('vendor.rating', 'equals', 'A')] });
    expect(await openAccountFields()).toEqual(['Name', 'Industry', 'Tags', 'Rating']);
    for (const name of ['Vendor', 'Plant']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: `Fields of ${name}` })).toBeNull();
    }
    expect(screen.getByTestId('filter-chip-account.score')).toHaveTextContent('Account › Score');
    expect(screen.getByTestId('filter-chip-vendor.rating')).toHaveTextContent('Vendor › Rating');
    expect(JSON.stringify(sent().at(-1))).toMatch(/score.*rating/);
  });

  describe('a computed field of the list\'s own object', () => {
    const deal = DEFS.deal as { fields: Record<string, unknown> };
    const defOf = async (name: string) => (name === 'deal' ? { ...deal, fields: { margin: { type: 'formula', label: 'Margin' }, ...deal.fields, lines: { type: 'summary', label: 'Lines' } } } : DEFS[name]);
    const COLUMNS = ['margin', 'name', 'account'];
    /** The fields the open panel lists, the page's own chips and headers left out. */
    const listed = async () => {
      const panel = await screen.findByTestId('filter-panel-fields');
      return ['Margin', 'Deal', 'Account', 'Lines'].filter((name) => within(panel).queryByRole('button', { name }));
    };

    it('is not offered, whichever column it is; one with a stored value is', async () => {
      mount({ columns: COLUMNS, defOf });
      await openFilterFields();
      expect(await listed()).toEqual(['Deal', 'Account', 'Lines']);
    });

    it('keeps a condition held on it: a chip that opens and can be removed', async () => {
      const { sent, stored } = mount({ columns: COLUMNS, defOf, rows: [row('margin', 'greater_than', 3)] });
      const chip = await screen.findByTestId('filter-chip-margin');
      expect(chip).toHaveTextContent('Margin');
      await waitFor(() => expect(JSON.stringify(sent().at(-1))).toContain('margin'));
      await openFilterFields();
      expect(await listed()).toEqual(['Deal', 'Account', 'Lines']);
      fireEvent.click(screen.getByTestId('filter-chip-open-margin'));
      await waitFor(() => expect(screen.getByTestId('condition-panel-r-margin-values')).toHaveTextContent('Margin'));
      fireEvent.click(screen.getByTestId('filter-chip-remove-margin'));
      await waitFor(() => expect(stored.mock.calls.at(-1)![0].conditions).toEqual([]));
      expect(screen.queryByTestId('filter-chip-margin')).toBeNull();
    });

    it('is named, by its label, in the view\'s own chip', async () => {
      mount({ columns: COLUMNS, defOf, filter: [{ field: 'margin', operator: 'greater_than', value: 3 }] });
      await waitFor(() => expect(screen.getByTestId('view-condition-chip')).toHaveTextContent('Margin'));
    });

    it('does not start a condition of the advanced panel, which shows one held on it', async () => {
      const fieldsOf = () => within(screen.getByTestId('condition-panel-advanced-advanced')).getAllByRole('combobox')
        .map((el) => el.textContent).filter((text) => text === 'Margin' || text === 'Deal');
      mount({ columns: COLUMNS, defOf, logic: 'or', rows: [row('margin', 'greater_than', 3), row('name', 'contains', 'a')] });
      await screen.findByText('Shelves');
      fireEvent.click(screen.getByTestId('filter-chip-open-advanced'));
      await screen.findByTestId('condition-panel-advanced-advanced');
      expect(fieldsOf()).toEqual(['Margin', 'Deal']);
      fireEvent.click(within(screen.getByTestId('condition-panel-advanced-advanced')).getByRole('button', { name: /add filter/i }));
      await waitFor(() => expect(fieldsOf()).toEqual(['Margin', 'Deal', 'Deal']));
    });
  });

  it('does not offer a field that is only held by the view\'s own filter', async () => {
    mount({ filter: [{ field: 'account.id', operator: 'equals', value: 'a1' }] });
    expect(await openAccountFields()).toEqual(['Name', 'Industry', 'Tags', 'Rating']);
  });

  it('hands a child that reads for itself the view\'s own filter in the form the server reads', async () => {
    const nodes: Array<{ filter?: unknown }> = [];
    ComponentRegistry.register('object-gallery', ({ schema }: { schema: { filter?: unknown } }) => { nodes.push(schema); return <p>gallery</p>; }, { namespace: 'test-43834' });
    const { sent } = mount({ viewType: 'gallery', filter: [{ field: 'account.industry', operator: 'equals', value: 'tech' }] });
    await screen.findByText('gallery');
    await waitFor(() => expect(nodes.at(-1)!.filter).toEqual([['account', '=', { industry: 'tech' }]]));
    expect(sent().at(-1)).toEqual([['account', '=', { industry: 'tech' }]]);
  });

  it('finds a related field by search, under its full name', async () => {
    mount();
    await openFilterFields();
    await screen.findByRole('button', { name: 'Fields of Account' });
    fireEvent.change(screen.getByTestId('filter-panel-fields-search'), { target: { value: 'indus' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Account › Industry' })).toHaveTextContent('Account › Industry'));
  });

  it('does not offer a related field this reader may not read', async () => {
    mount({ perms: member({ fields: { 'account.industry': { readable: false, editable: false } } }) });
    expect(await openAccountFields()).toEqual(['Name', 'Tags', 'Rating']);
  });

  it('takes the operators of the related field\'s own type', async () => {
    const { sent } = mount({ rows: [row('account.tags', 'in', ['vip'])] });
    // 「Any of」 on a field that holds several values is membership.
    await waitFor(() => expect(sent().at(-1)).toEqual(['account', '=', { tags: { $contains: 'vip' } }]));
    await waitFor(() => expect(screen.getByTestId('filter-chip-account.tags')).toHaveTextContent('Account › Tags: VIP'));
  });

  it.each([
    ['stored as a rule', [{ field: 'account.industry', operator: 'not_equals', value: 'tech' }]],
    ['written nested by an author', { account: { industry: { $ne: 'tech' } } }],
  ])('sends and names a view\'s own condition %s', async (_label, filter) => {
    const { sent } = mount({ filter });
    await screen.findByText('Shelves');
    const node = sent().at(-1) as unknown[];
    expect(node.length === 1 ? node[0] : node).toEqual(['account', '=', { industry: { $ne: 'tech' } }]);
    await waitFor(() => expect(screen.getByTestId('view-condition-chip')).toHaveTextContent('Account › Industry: Does not equal Technology'));
  });
});

describe('records without a related one', () => {
  it.each([
    ['not_in', ['tech']], ['not_equals', 'tech'], ['not_contains', 'te'], ['is_empty', undefined],
  ])('%s says they are left out', async (operator, value) => {
    mount({ rows: [row('account.industry', operator, value)] });
    fireEvent.click(await screen.findByTestId('filter-chip-open-account.industry'));
    expect(await screen.findByText('Records with no Account are left out.')).toBeInTheDocument();
  });

  it.each([['in', ['tech']], ['is_not_empty', undefined]])('%s leaves nothing to say', async (operator, value) => {
    mount({ rows: [row('account.industry', operator, value)] });
    fireEvent.click(await screen.findByTestId('filter-chip-open-account.industry'));
    await screen.findByRole('combobox');
    expect(screen.queryByText('Records with no Account are left out.')).toBeNull();
  });

  it('says nothing of the kind on a field of the list itself', async () => {
    mount({ rows: [row('name', 'is_empty')] });
    fireEvent.click(await screen.findByTestId('filter-chip-open-name'));
    await screen.findByRole('combobox');
    expect(screen.queryByText(/are left out/)).toBeNull();
  });

  it('offers them as a condition of their own, on the lookup', async () => {
    const { sent, stored } = mount({ rows: [row('account.industry', 'not_in', ['tech'])] });
    fireEvent.click(await screen.findByTestId('filter-chip-open-account.industry'));
    fireEvent.click(await screen.findByRole('button', { name: 'Show only records with no Account' }));
    await waitFor(() => expect(sent().at(-1)).toEqual(['account', 'isempty', null]));
    expect(stored.mock.calls.at(-1)![0].conditions).toMatchObject([{ field: 'account', operator: 'is_empty' }]);
    expect(screen.getByTestId('filter-chip-account')).toHaveTextContent('Account: is empty');
  });
});

describe('a condition whose related field is gone', () => {
  const NOTICE = 'A field in this filter is not available. The list is shown without that condition.';
  const HIDDEN = member({ fields: { 'account.industry': { readable: false, editable: false } } });

  it.each([
    ['deleted', 'account.legacy', member()],
    ['hidden from this reader', 'account.industry', HIDDEN],
  ])('%s: the list opens without it, says so, and lets it be removed', async (_label, field, perms) => {
    const { sent, stored } = mount({ perms, rows: [row(field, 'equals', 'secret'), row('name', 'contains', 'She')] });
    await screen.findByText('Shelves');
    // Never asked for, not even by the first query.
    expect(new Set(sent().map((f) => JSON.stringify(f)))).toEqual(new Set([JSON.stringify(['name', 'contains', 'She'])]));
    expect(screen.getByTestId('list-related-condition-notice')).toHaveTextContent(NOTICE);
    const chip = screen.getByTestId(`filter-chip-${field}`);
    expect(within(chip).getByTestId('condition-gone-icon')).toBeInTheDocument();
    // Neither the field nor its value is named: both cases read the same.
    expect(chip).toHaveTextContent(/^Account › Field not available$/);

    fireEvent.click(within(chip).getByRole('button', { name: /^Remove/ }));
    await waitFor(() => expect(screen.queryByTestId('list-related-condition-notice')).toBeNull());
    expect(stored.mock.calls.at(-1)![0].conditions).toHaveLength(1);
  });

  it('is left out of the view\'s own filter too, and marked there', async () => {
    const { sent } = mount({ filter: [{ field: 'account.legacy', operator: 'equals', value: 'x' }] });
    await screen.findByText('Shelves');
    expect(new Set(sent())).toEqual(new Set([undefined]));
    expect(within(screen.getByTestId('view-condition-chip')).getByTestId('condition-gone-icon')).toBeInTheDocument();
  });

  it('is judged only once the related object is read: no query goes out before', async () => {
    let answer: (def: unknown) => void = () => {};
    const { dataSource, sent } = mount({
      rows: [row('account.legacy', 'equals', 'x')],
      defOf: (name) => (name === 'account' ? new Promise((resolve) => { answer = resolve; }) : Promise.resolve(DEFS[name])),
    });
    await waitFor(() => expect(dataSource.getObjectSchema).toHaveBeenCalledWith('account'));
    expect(sent()).toEqual([]);
    answer(DEFS.account);
    await screen.findByText('Shelves');
    expect(new Set(sent())).toEqual(new Set([undefined]));
  });

  it('sends the condition when the related object cannot be read, for the server to judge', async () => {
    const { sent } = mount({
      rows: [row('account.industry', 'equals', 'tech')],
      defOf: async (name) => { if (name === 'account') throw new Error('offline'); return DEFS[name]; },
    });
    await screen.findByText('Shelves');
    expect(sent().at(-1)).toEqual(['account', '=', { industry: 'tech' }]);
    expect(screen.queryByTestId('list-related-condition-notice')).toBeNull();
  });
});

describe('「Filter by this column」 in the column menu', () => {
  /** `vendor` is closed to the data API, `score` and `margin` are computed on read, and no column reaches `plant`. */
  const deal = DEFS.deal as { fields: Record<string, unknown> };
  const account = DEFS.account as { fields: Record<string, unknown> };
  const defsWith = (dealFields: Record<string, unknown> = {}): Record<string, unknown> => ({
    deal: {
      ...deal,
      fields: {
        ...deal.fields,
        vendor: { type: 'lookup', label: 'Vendor', reference: 'vendor' },
        plant: { type: 'lookup', label: 'Plant', reference: 'plant' },
        site: { type: 'address', label: 'Site' },
        margin: { type: 'formula', label: 'Margin' },
        ...dealFields,
      },
    },
    account: { ...account, fields: { ...account.fields, score: { type: 'formula', label: 'Score' } } },
    vendor: { ...account, name: 'vendor', enable: { apiEnabled: false } },
    plant: { ...account, name: 'plant' },
  });
  const perms = member({ objects: { deal: READ, account: READ, vendor: READ, plant: READ } });
  const COLUMNS = ['name', 'account', 'site', 'account.industry', 'account.score', 'vendor.rating', 'margin'];
  const mountColumns = (over: Parameters<typeof mount>[0] = {}, dealFields?: Record<string, unknown>) =>
    mount({ perms, columns: COLUMNS, defOf: async (name) => defsWith(dealFields)[name], ...over });

  const header = async (column: string) => {
    await screen.findByText('Shelves');
    return waitFor(() => {
      const th = document.querySelector<HTMLElement>(`thead th[data-column-key="${column}"]`);
      expect(th).toHaveTextContent(/\S/);
      return th!;
    });
  };
  const openMenu = async (column: string) => {
    // The related object has been read once its column says its label.
    if (column.startsWith('account.')) await waitFor(async () => expect(await header(column)).toHaveTextContent('Account › '));
    fireEvent.click(await header(column));
    return screen.findByTestId('column-context-menu');
  };
  const entry = () => screen.queryByRole('menuitem', { name: 'Filter by this column' });
  const filterBy = async (column: string) => {
    await openMenu(column);
    fireEvent.click(entry()!);
  };
  const closeMenu = async () => {
    fireEvent.keyDown(screen.getByTestId('column-context-menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('column-context-menu')).toBeNull());
  };
  const values = () => screen.findByTestId('filter-panel-values');

  it('opens the panel on the values of the related field, and the pick filters the list', async () => {
    const { sent } = mountColumns();
    await filterBy('account.industry');
    const panel = await values();
    expect(panel).toHaveTextContent('Account › Industry');
    expect(panel).toContainElement(document.activeElement as HTMLElement);
    fireEvent.click(within(panel).getByTestId('filter-panel-values-option-retail'));
    await waitFor(() => expect(sent().at(-1)).toEqual(['account', '=', { industry: { $in: ['retail'] } }]));
    expect(screen.getByTestId('filter-chip-account.industry')).toHaveTextContent('Account › Industry: Retail');
  });

  // objectstack#45129
  it.each(['password', 'secret'])('on a %s field opens the panel on the empty check, which the server accepts', async (type) => {
    const { sent } = mountColumns({ columns: ['name', 'token'] }, { token: { type, label: 'Token' } });
    await filterBy('token');
    expect(within(await values()).getByTestId('filter-panel-values-operator')).toHaveTextContent('is empty');
    await waitFor(() => expect(JSON.stringify(sent().at(-1))).toContain('token'));
    expect(JSON.stringify(sent())).not.toContain('contains');
  });

  it('reads nothing for a list nobody filters: the columns\' own definitions say what is offered', async () => {
    const { dataSource, sent } = mountColumns();
    const read = () => dataSource.getObjectSchema.mock.calls.map(([name]) => name);
    await openMenu('account.industry');
    expect(entry()).not.toBeNull();
    expect(new Set(read())).toEqual(new Set(['deal', 'account', 'vendor']));
    const before = [read().length, sent().length];
    await closeMenu();
    await openMenu('name');
    await closeMenu();
    expect([read().length, sent().length]).toEqual(before);
    // The panel offers every lookup's fields, so the rest is read when it opens.
    await filterBy('account.industry');
    await waitFor(() => expect(read()).toContain('plant'));
  });

  it.each(['name', 'account', 'site', 'account.industry'])('is there on %s, which the panel offers', async (column) => {
    mountColumns();
    await openMenu(column);
    expect(entry()).not.toBeNull();
  });

  it.each([
    ['a formula field of the related record', 'account.score', {}],
    ['a formula field a condition is held on', 'account.score', { rows: [row('account.score', 'gt', 3)] }],
    ['a formula field of the list\'s own object', 'margin', {}],
    ['a formula field of its own a condition is held on', 'margin', { rows: [row('margin', 'greater_than', 3)] }],
    ['a field of an object the data API does not list', 'vendor.rating', {}],
    ['a list without a filter', 'account.industry', { view: { userActions: { filter: false } } }],
    ['a list without a filter, on a column of its own', 'name', { view: { userActions: { filter: false } } }],
  ] as const)('is not there for %s', async (_name, column, over) => {
    mountColumns(over as Parameters<typeof mount>[0]);
    const menu = await openMenu(column);
    expect(within(menu).getByRole('menuitem', { name: 'Hide column' })).toBeInTheDocument();
    expect(entry()).toBeNull();
  });

  it('is not there for a lookup its object declares hidden', async () => {
    mountColumns({}, { account: { type: 'lookup', label: 'Account', reference: 'account', hidden: true } });
    await openMenu('account.industry');
    expect(entry()).toBeNull();
  });

  it('is not there for a column through a lookup this reader may not read, nor is the column', async () => {
    mountColumns({ perms: { ...perms, fields: { 'deal.account': { readable: false, editable: false } } } });
    await openMenu('site');
    expect(entry()).not.toBeNull();
    expect(document.querySelector('thead th[data-column-key="account.industry"]')).toBeNull();
  });

  it('is not there on a phone', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width'), media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(),
      addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    }));
    mountColumns();
    await screen.findByText('Shelves');
    const th = document.querySelector<HTMLElement>('thead th[data-column-key="name"]');
    if (th) fireEvent.contextMenu(th);
    expect(entry()).toBeNull();
    expect(screen.queryByTestId('condition-chips')).toBeNull();
  });

  it('opens again on a second pick of the same column, and only then', async () => {
    mountColumns();
    await filterBy('name');
    await values();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('filter-panel-values')).toBeNull());
    // The row's own button still opens the field list.
    fireEvent.click(screen.getByTestId('condition-add-filter'));
    expect(await screen.findByTestId('filter-panel-fields-search')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('condition-add-filter'));
    await filterBy('name');
    expect(await values()).toHaveTextContent('Deal');
  });

  it('does not open again when the condition row is drawn anew', async () => {
    let narrow = false;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() { return narrow && query.includes('max-width'); }, media: query, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
      addEventListener: (_type: string, run: () => void) => { listeners.add(run); },
      removeEventListener: (_type: string, run: () => void) => { listeners.delete(run); },
    }));
    const turn = (to: boolean) => act(() => { narrow = to; for (const run of [...listeners]) run(); });
    mountColumns();
    await filterBy('name');
    await values();
    turn(true);
    await waitFor(() => expect(screen.queryByTestId('condition-chips')).toBeNull());
    turn(false);
    await screen.findByTestId('condition-chips');
    expect(screen.queryByTestId('filter-panel-values')).toBeNull();
  });

  it('opens the condition already held on the field, and adds no second one', async () => {
    const { stored } = mountColumns({ rows: [row('account.industry', 'in', ['retail'])] });
    await filterBy('account.industry');
    const panel = await screen.findByTestId('condition-panel-r-account.industry-values');
    fireEvent.click(within(panel).getByTestId(/-option-tech$/));
    await waitFor(() => expect(stored.mock.calls.at(-1)![0].conditions).toMatchObject([{ id: 'r-account.industry', value: ['retail', 'tech'] }]));
    expect(stored.mock.calls.at(-1)![0].conditions).toHaveLength(1);
  });

  it('opens the advanced panel over conditions joined with 「or」, as the filter button does', async () => {
    mountColumns({ logic: 'or', rows: [row('name', 'contains', 'a'), row('account.rating', 'equals', 'A')] });
    await filterBy('account.industry');
    expect(await screen.findByTestId('filter-panel-advanced')).toBeInTheDocument();
  });

  it('filters at once by an operator that needs no value, as a pick in the panel does', async () => {
    const { stored } = mountColumns();
    await filterBy('site');
    await waitFor(() => expect(stored.mock.calls.at(-1)?.[0].conditions).toMatchObject([{ field: 'site', operator: 'is_empty' }]));
    expect(await values()).toHaveTextContent('Site');
  });

  it('keyboard: from the header into the panel, and back to the header on Escape', async () => {
    const user = userEvent.setup();
    mountColumns();
    await openMenu('account.industry');
    await closeMenu();
    const th = await header('account.industry');
    act(() => th.focus());
    await user.keyboard('{Enter}');
    const item = await waitFor(() => { expect(entry()).not.toBeNull(); return entry()!; });
    await waitFor(() => expect(screen.getByTestId('column-context-menu')).toContainElement(document.activeElement as HTMLElement));
    // The sort entries of a related column are off, so the filter comes first.
    if (document.activeElement !== item) await user.keyboard('{ArrowDown}');
    expect(item).toHaveFocus();
    await user.keyboard('{Enter}');
    const panel = await values();
    await waitFor(() => expect(panel).toContainElement(document.activeElement as HTMLElement));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('filter-panel-values')).toBeNull());
    await waitFor(() => expect(th).toHaveFocus());
  });

  it('leaves focus where a press outside the panel put it', async () => {
    const user = userEvent.setup();
    const elsewhere = document.body.appendChild(document.createElement('input'));
    try {
      mountColumns();
      await filterBy('name');
      await values();
      await user.click(elsewhere);
      await waitFor(() => expect(screen.queryByTestId('filter-panel-values')).toBeNull());
      // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- the panel gives focus back a macrotask after it goes; here nothing may move it
      await new Promise((done) => setTimeout(done, 20));
      expect(elsewhere).toHaveFocus();
    } finally {
      elsewhere.remove();
    }
  });

  it('leaves focus with the row\'s own button when that opened the panel', async () => {
    mountColumns();
    await filterBy('name');
    await values();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(async () => expect(await header('name')).toHaveFocus());
    const add = screen.getByTestId('condition-add-filter');
    act(() => add.focus());
    fireEvent.click(add);
    fireEvent.keyDown(await screen.findByTestId('filter-panel-fields-search'), { key: 'Escape' });
    await waitFor(() => expect(add).toHaveFocus());
  });
});
