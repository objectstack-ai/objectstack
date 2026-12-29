/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A column that shows a field of the related record, through the real
 * `ListView` over the real grid and the real permission provider: what each of
 * its field lists calls the column, who gets no such column, that the list is
 * read again when the related record is saved, and the compact and capped
 * rows of a list block.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { registerAllFields } from '@object-ui/fields';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { useRelatedColumns } from '@object-ui/plugin-grid';
import { ActionProvider, SchemaRendererProvider, notifyDataChanged } from '@object-ui/react';
import '@object-ui/components';
import { ListView } from '../ListView';
import { ListViewCappedRows, ListViewCompactRows } from '../ListViewCompact';

registerAllFields();
afterEach(cleanup);

const DEAL_FIELDS = {
  name: { type: 'text', label: 'Deal' },
  account: { type: 'lookup', label: 'Account', reference: 'account' },
};
const ACCOUNT_FIELDS = {
  name: { type: 'text', label: 'Name' },
  industry: { type: 'select', label: 'Industry', options: [{ value: 'retail', label: 'Retail' }, { value: 'energy', label: 'Energy' }] },
  rating: { type: 'text', label: 'Rating' },
};
const ROWS = [
  { id: 'd1', name: 'Shelves', account: { id: 'a1', name: 'Northwind', industry: 'retail', rating: 'A' } },
  { id: 'd2', name: 'Hidden customer', account: 'acc-refused-1' },
  { id: 'd3', name: 'No customer', account: null },
];
const COLUMNS = [{ field: 'name' }, { field: 'account.industry' }, { field: 'account.rating' }];

const READ = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false };
const member = (over: Partial<MePermissionsAuthenticatedResponse> = {}): MePermissionsAuthenticatedResponse => ({
  authenticated: true, userId: 'u1', tenantId: null, hasAnyQueue: false, objectsUsingQueues: [], positions: [],
  permissionSets: ['member'], objects: { deal: READ, account: READ }, fields: {}, ...over,
});

function dataSourceOf(rows: () => unknown[] = () => ROWS) {
  return {
    find: vi.fn(async () => ({ data: rows(), total: rows().length })),
    findOne: vi.fn(async () => null),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async (name: string) => (name === 'account'
      ? { name, fields: ACCOUNT_FIELDS }
      : { name, nameField: 'name', fields: DEAL_FIELDS })),
  };
}

function mount({ perms = member(), dataSource = dataSourceOf(), schema = {} }: {
  perms?: MePermissionsAuthenticatedResponse; dataSource?: ReturnType<typeof dataSourceOf>; schema?: Record<string, unknown>;
} = {}) {
  render(
    <ActionProvider>
      <SchemaRendererProvider dataSource={dataSource as unknown as DataSource}>
        <MePermissionsProvider initialPermissions={perms}>
          <ListView
            schema={{
              type: 'list-view', objectName: 'deal', viewType: 'grid', columns: COLUMNS,
              userActions: { hideFields: true }, compactToolbar: false, ...schema,
            } as unknown as ListViewSchema}
            dataSource={dataSource}
          />
        </MePermissionsProvider>
      </SchemaRendererProvider>
    </ActionProvider>,
  );
  return dataSource;
}

const headers = () => screen.getAllByRole('columnheader').map((th) => (th.textContent ?? '').trim()).filter(Boolean);

describe('a list with columns of the related record', () => {
  it('draws them, and names them the same way in its field list', async () => {
    mount();
    await screen.findByText('Retail');
    expect(headers()).toEqual(['Deal', 'Account › Industry', 'Account › Rating']);
    fireEvent.click(screen.getByRole('button', { name: /Hide fields/ }));
    await screen.findByText('Account › Rating', { selector: 'label, label *' });
  });

  it('keeps a hidden one in the field list for a reader with other fields denied, so it can be shown again', async () => {
    mount({ schema: { hiddenFields: ['account.rating'] }, perms: member({ fields: { 'account.secret': { readable: false, editable: false } } }) });
    await screen.findByText('Retail');
    expect(headers()).toEqual(['Deal', 'Account › Industry']);
    fireEvent.click(screen.getByRole('button', { name: /Hide fields/ }));
    await screen.findByText('Account › Rating', { selector: 'label, label *' });
  });

  it.each([
    ['the related field', member({ fields: { 'account.industry': { readable: false, editable: false } } }), ['Deal', 'Account › Rating']],
    ['the lookup', member({ fields: { 'deal.account': { readable: false, editable: false } } }), ['Deal']],
    ['the related object', member({ objects: { deal: READ, account: { ...READ, allowRead: false } } }), ['Deal']],
  ])('draws none for a reader who may not read %s, and names none in the field list', async (_what, perms, drawn) => {
    mount({ perms });
    await waitFor(() => expect(headers()).toEqual(drawn));
    fireEvent.click(screen.getByRole('button', { name: /Hide fields/ }));
    await screen.findByText('Deal', { selector: 'label, label *' });
    expect(screen.queryByText('Account › Industry')).toBeNull();
  });

  describe('whose field the related object no longer has', () => {
    const columns = [{ field: 'name' }, { field: 'account.segment' }, { field: 'account.segment_code', label: 'Segment' }, { field: 'account.industry' }];
    const openFieldList = async () => {
      fireEvent.click(screen.getByRole('button', { name: /Hide fields/ }));
      await screen.findByText('Deal', { selector: 'label, label *' });
    };

    it('says so to a reader who may edit the list, in the header and the field list, and lets them hide it', async () => {
      mount({ schema: { columns }, perms: member({ systemPermissions: ['manage_metadata'] }) });
      const gone = 'Account › Segment (field no longer exists)';
      await waitFor(() => expect(headers()).toEqual(['Deal', gone, 'Segment (field no longer exists)', 'Account › Industry']));
      await openFieldList();
      fireEvent.click(screen.getByText(gone, { selector: 'label, label *' }));
      await waitFor(() => expect(headers()).toEqual(['Deal', 'Segment (field no longer exists)', 'Account › Industry']));
    });

    it.each([
      ['no capability', []],
      ['Setup alone, whose holder is served every field but cannot edit the list', ['setup.access']],
    ])('draws no such column for a reader with %s, and names none in the field list', async (_who, systemPermissions) => {
      mount({ schema: { columns }, perms: member({ systemPermissions }) });
      await waitFor(() => expect(headers()).toEqual(['Deal', 'Account › Industry']));
      await openFieldList();
      expect(screen.queryByText(/Segment/)).toBeNull();
    });

    it('leaves the column empty and says nothing when the server reports no capabilities', async () => {
      mount({ schema: { columns } });
      await screen.findByText('Retail');
      expect(headers()).toEqual(['Deal', 'Account › Segment', 'Segment', 'Account › Industry']);
    });
  });

  it('reads its rows again when a related record is saved', async () => {
    let rows: unknown[] = ROWS;
    mount({ dataSource: dataSourceOf(() => rows) });
    await screen.findByText('Retail');
    rows = [{ ...ROWS[0], account: { id: 'a1', name: 'Northwind', industry: 'energy', rating: 'A' } }];
    act(() => notifyDataChanged({ objectName: 'account', recordId: 'a1' }));
    await screen.findByText('Energy');
  });
});

describe('the rows of a list block', () => {
  function Rows({ capped, columns = COLUMNS }: { capped: boolean; columns?: Array<{ field: string; label?: string }> }) {
    const [dataSource] = React.useState(dataSourceOf);
    const { relatedColumn } = useRelatedColumns({ dataSource: dataSource as never, objectName: 'deal', fields: DEAL_FIELDS as never, columns });
    const shared = { rows: ROWS, fields: columns, objectName: 'deal', objectDef: { fields: DEAL_FIELDS }, relatedColumn };
    return capped ? <ListViewCappedRows {...shared} total={3} /> : <ListViewCompactRows {...shared} />;
  }

  it('the capped table heads and draws the related columns', async () => {
    render(<Rows capped />);
    await screen.findByText('Retail');
    expect(headers()).toEqual(['Deal', 'Account › Industry', 'Account › Rating']);
    const cells = screen.getAllByTestId('list-capped-row').map((row) => within(row).getAllByRole('cell').slice(1).map((td) => td.textContent));
    expect(cells).toEqual([['Retail', 'A'], ['No access', 'No access'], ['', '']]);
  });

  it('the capped table says that a field is gone, under the view\'s own label too, to a reader who may edit the list', async () => {
    const columns = [{ field: 'name' }, { field: 'account.segment' }, { field: 'account.segment_code', label: 'Segment' }];
    render(
      <MePermissionsProvider initialPermissions={member({ systemPermissions: ['manage_metadata'] })}>
        <Rows capped columns={columns} />
      </MePermissionsProvider>,
    );
    await waitFor(() => expect(headers()).toEqual(['Deal', 'Account › Segment (field no longer exists)', 'Segment (field no longer exists)']));
  });

  it('the compact rows say a refused record and draw nothing for no record', async () => {
    render(<Rows capped={false} />);
    await screen.findByText('Retail');
    const second = screen.getAllByTestId('list-compact-row').map((row) => within(row).queryByTestId('list-compact-secondary')?.textContent);
    expect(second).toEqual(['Retail', 'No access', undefined]);
  });
});
