/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43834: filtering a list by a field of the related record, through
 * the real `ListView`, its condition row and its permission provider. What is
 * offered, what the query carries, what the panel says about records without a
 * related one, and a condition whose field is gone.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { registerAllFields } from '@object-ui/fields';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import '@object-ui/components';
import { ComponentRegistry } from '@object-ui/core';
import { ListView } from '../ListView';

registerAllFields();
afterEach(cleanup);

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

function mount({ perms = member(), rows = [], filter, viewType = 'grid', defOf = async (name: string) => DEFS[name] }: {
  perms?: MePermissionsAuthenticatedResponse;
  rows?: Array<ReturnType<typeof row>>;
  filter?: unknown;
  viewType?: string;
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
            schema={{ type: 'list-view', objectName: 'deal', viewType, columns: ['name', 'account'], ...(filter ? { filter } : {}) } as unknown as ListViewSchema}
            dataSource={dataSource}
            initialFilters={{ id: 'root', logic: 'and', conditions: rows } as never}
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
