/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Adding a field of the related record from the list's Fields level: a lookup's
 * row opens to the fields of the record it points at, a search finds them under
 * a heading of their own, and only fields the reader may read are offered.
 * Through the real `ListView`, grid and permission provider; the host beside
 * them appends the added names to the columns, as the console does.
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
import { ListView } from '../ListView';

registerAllFields();
afterEach(cleanup);

const DEAL_FIELDS = {
  name: { type: 'text', label: 'Deal' },
  account: { type: 'lookup', label: 'Account', reference: 'account' },
  partners: { type: 'lookup', label: 'Partners', reference: 'account', multiple: true },
  owner: { type: 'user', label: 'Owner' },
  campaign: { type: 'lookup', label: 'Campaign', reference: 'campaign' },
};
const ACCOUNT_FIELDS = {
  created_at: { type: 'datetime', label: 'Created', system: true },
  name: { type: 'text', label: 'Name' },
  industry: { type: 'select', label: 'Industry', options: [{ value: 'retail', label: 'Retail' }] },
  rating: { type: 'text', label: 'Rating' },
  parent: { type: 'lookup', label: 'Parent account', reference: 'account' },
  internal: { type: 'text', label: 'Internal', hidden: true },
};
const CAMPAIGN_FIELDS = { name: { type: 'text', label: 'Name' }, channel: { type: 'text', label: 'Channel' } };
const DEFS: Record<string, unknown> = {
  deal: { name: 'deal', nameField: 'name', fields: DEAL_FIELDS },
  account: { name: 'account', fields: ACCOUNT_FIELDS },
  campaign: { name: 'campaign', fields: CAMPAIGN_FIELDS },
};
const ROWS = [{ id: 'd1', name: 'Shelves', account: { id: 'a1', name: 'Northwind', industry: 'retail', rating: 'A+' } }];

const READ = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false };
const member = (over: Partial<MePermissionsAuthenticatedResponse> = {}): MePermissionsAuthenticatedResponse => ({
  authenticated: true, userId: 'u1', tenantId: null, hasAnyQueue: false, objectsUsingQueues: [], positions: [],
  permissionSets: ['member'], objects: { deal: READ, account: READ, campaign: READ }, fields: {}, ...over,
});

function mount({ perms = member(), columns = ['name', 'account'], schema = {}, defOf = async (name: string) => DEFS[name] }: {
  perms?: MePermissionsAuthenticatedResponse;
  columns?: string[];
  schema?: Record<string, unknown>;
  defOf?: (name: string) => Promise<unknown>;
} = {}) {
  const added = vi.fn();
  const dataSource = {
    find: vi.fn(async () => ({ data: ROWS, total: ROWS.length })),
    findOne: vi.fn(async () => null),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(defOf),
  };
  function Host() {
    const [names, setNames] = React.useState<string[]>([]);
    return (
      <ListView
        schema={{ type: 'list-view', objectName: 'deal', viewType: 'grid', columns: [...columns, ...names], userActions: { hideFields: true, rowColor: true }, ...schema } as unknown as ListViewSchema}
        dataSource={dataSource}
        addedFields={names}
        onAddedFieldsChange={(next: string[]) => { added(next); setNames(next); }}
      />
    );
  }
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
        <MePermissionsProvider initialPermissions={perms}><Host /></MePermissionsProvider>
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  return { dataSource, added };
}

const headers = () => screen.getAllByRole('columnheader').map((th) => (th.textContent ?? '').trim()).filter(Boolean);
async function openFields() {
  await screen.findByText('Shelves');
  fireEvent.click(screen.getByRole('button', { name: /View settings/ }));
  fireEvent.click(await screen.findByTestId('options-add-column'));
}
const offeredUnder = (lookup: string) =>
  within(screen.getByTestId(`options-fields-related-${lookup}`)).getAllByRole('button').map((b) => b.textContent);
const search = (text: string) => fireEvent.change(screen.getByTestId('options-fields-search'), { target: { value: text } });

describe('adding a field of the related record', () => {
  it('opens a lookup to the fields of its record, adds one, and stops offering it', async () => {
    const { added } = mount();
    await openFields();
    const opener = await screen.findByRole('button', { name: 'Fields of Account' });
    expect(opener).toHaveAttribute('aria-expanded', 'false');
    opener.focus();
    fireEvent.click(opener);
    expect(opener).toHaveAttribute('aria-expanded', 'true');
    expect(opener).toHaveFocus();
    // Business fields first; no reference (a cell would hold an id), no hidden one.
    await waitFor(() => expect(offeredUnder('account')).toEqual(['Name', 'Industry', 'Rating', 'Created']));

    fireEvent.click(screen.getByRole('button', { name: 'Add Account › Industry' }));
    expect(added).toHaveBeenLastCalledWith(['account.industry']);
    await screen.findByText('Retail');
    expect(headers()).toEqual(['Deal', 'Account', 'Account › Industry']);
    expect(offeredUnder('account')).toEqual(['Name', 'Rating', 'Created']);

    fireEvent.click(screen.getByRole('button', { name: 'Hide Account › Industry' }));
    expect(added).toHaveBeenLastCalledWith([]);
    await waitFor(() => expect(headers()).toEqual(['Deal', 'Account']));
  });

  it('offers a lookup that is no column yet, and none that holds several records or a person', async () => {
    mount();
    await openFields();
    await screen.findByRole('button', { name: 'Fields of Campaign' });
    expect(screen.getAllByRole('button', { name: /^Fields of / }).map((b) => b.getAttribute('aria-label')))
      .toEqual(['Fields of Account', 'Fields of Campaign']);
  });

  it('finds them in a search, under a heading of their own, and adds the first with Enter', async () => {
    const { added } = mount();
    await openFields();
    await screen.findByRole('button', { name: 'Fields of Campaign' });
    search('rating');
    const found = await screen.findByTestId('options-fields-related');
    expect(within(found).getByText('Fields of related records')).toBeInTheDocument();
    expect(within(found).getAllByRole('button').map((b) => b.textContent)).toEqual(['Account › Rating']);
    fireEvent.keyDown(screen.getByTestId('options-fields-search'), { key: 'Enter' });
    expect(added).toHaveBeenLastCalledWith(['account.rating']);
    await screen.findByText('A+');
  });

  it.each([
    ['the related field', member({ fields: { 'account.industry': { readable: false, editable: false } } }), 'industry'],
    ['the related object', member({ objects: { deal: READ, account: { ...READ, allowRead: false }, campaign: READ } }), 'rating'],
    ['the lookup', member({ fields: { 'deal.account': { readable: false, editable: false } } }), 'rating'],
  ])('offers nothing the reader may not read: %s', async (_what, perms, text) => {
    mount({ perms });
    await openFields();
    await screen.findByRole('button', { name: 'Fields of Campaign' });
    search(text);
    await screen.findByTestId('options-fields-empty');
  });

  it('reads no related object until the Fields level is open, and says so while it reads', async () => {
    let answer: (def: unknown) => void = () => {};
    const account = new Promise((resolve) => { answer = resolve; });
    const { dataSource } = mount({ columns: ['name'], defOf: async (name) => (name === 'account' ? account : DEFS[name]) });
    await screen.findByText('Shelves');
    fireEvent.click(screen.getByRole('button', { name: /View settings/ }));
    const addColumn = await screen.findByTestId('options-add-column');
    expect(dataSource.getObjectSchema.mock.calls.map(([name]) => name)).not.toContain('account');
    fireEvent.click(addColumn);
    fireEvent.click(await screen.findByRole('button', { name: 'Fields of Account' }));
    expect(screen.getByTestId('options-fields-related-account')).toHaveTextContent('Loading fields…');
    // A search before the answer does not say that nothing matches.
    search('industry');
    expect(screen.getByTestId('options-fields-empty')).toHaveTextContent('Loading fields…');
    answer(DEFS.account);
    await screen.findByTestId('options-fields-item-account.industry');
    search('no such field');
    expect(screen.getByTestId('options-fields-empty')).toHaveTextContent('No field matches');
  });

  it('does not offer a related column as a field to colour rows by', async () => {
    mount({ columns: ['name', 'account.industry'] });
    await screen.findByText('Retail');
    fireEvent.click(screen.getByRole('button', { name: /View settings/ }));
    fireEvent.click(await screen.findByTestId('options-row-color'));
    fireEvent.click(await screen.findByTestId('color-field-select'));
    await waitFor(() => expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['None', 'Deal']));
  });
});
