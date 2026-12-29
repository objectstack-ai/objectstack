/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40804 — the related tab's bulk-delete outcome belongs to the list
 * it was taken on. The record page reuses one `RelatedList` across its related
 * tabs, so the same instance re-renders as another child object, relationship
 * or parent record: that list shows no outcome line, while the list the delete
 * ran on keeps its outcome (partial failure and reasons included) across a
 * re-render of itself.
 */

import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import { FilterScopeProvider } from '@object-ui/react';
import { RelatedList } from '../RelatedList';
import { RelatedListEnlargedContext } from '../relatedListCompact';
import { resetRelatedTabConditionsForTests } from '../relatedTabConditions';

/** What `RelatedList` hands each `SchemaRenderer` by node type. */
const h = vi.hoisted(() => ({ byType: {} as Record<string, { schema: any; props: any }> }));
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>();
  function CapturingRenderer({ schema, ...props }: any) {
    h.byType[schema?.type] = { schema, props };
    return null;
  }
  return { ...actual, SchemaRenderer: CapturingRenderer };
});

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1440 });
});

afterEach(() => {
  cleanup();
  h.byType = {};
  resetRelatedTabConditionsForTests();
});

const FIELDS = {
  name: { type: 'text', label: 'Name' },
  account: { type: 'lookup', reference: 'account', label: 'Account' },
  owner_account: { type: 'lookup', reference: 'account', label: 'Owner account' },
};
const ROWS = Array.from({ length: 6 }, (_, i) => ({ id: `r${i + 1}`, name: `Row ${i + 1}`, account: 'A-1', owner_account: 'A-1' }));

type BulkDelete = (object: string, ids: string[]) => Promise<number | { succeeded: number; errors?: Array<{ id: string; error: unknown; userMessage?: string }> }>;

function dataSourceFor(bulkDelete: BulkDelete) {
  return {
    find: vi.fn(async (_object: string, params: any) => ({
      data: ROWS.slice(params?.$skip ?? 0, (params?.$skip ?? 0) + (params?.$top ?? ROWS.length)),
      total: ROWS.length,
    })),
    getObjectSchema: vi.fn(async (object: string) => ({ name: object, fields: FIELDS })),
    bulkDelete: vi.fn(bulkDelete),
  };
}

interface ListIdentity { object: string; referenceField: string; parentId: string }
const CONTRACTS: ListIdentity = { object: 'contract', referenceField: 'account', parentId: 'A-1' };

function Tab({ list, dataSource }: { list: ListIdentity; dataSource: ReturnType<typeof dataSourceFor> }) {
  return (
    <FilterScopeProvider currentUserId="u-1">
      <RelatedListEnlargedContext.Provider value>
        <RelatedList
          title="Related"
          type="table"
          api={list.object}
          objectName={list.object}
          referenceField={list.referenceField}
          parentId={list.parentId}
          pageSize={10}
          columns={[{ field: 'name', label: 'Name' }]}
          onRowDelete={vi.fn()}
          dataSource={dataSource as never}
        />
      </RelatedListEnlargedContext.Provider>
    </FilterScopeProvider>
  );
}

const grid = () => h.byType['object-grid'];
const outcome = () => document.querySelector('[data-related-bulk-delete-outcome]');

async function bulkDeleteOn(list: ListIdentity, ds: ReturnType<typeof dataSourceFor>, count: number) {
  const view = render(<Tab list={list} dataSource={ds} />);
  await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(ROWS.length));
  act(() => grid().props.onBulkDelete(ROWS.slice(0, count)));
  fireEvent.click(await screen.findByText('Delete', { selector: '[data-related-bulk-delete-confirm]' }));
  await waitFor(() => expect(ds.bulkDelete).toHaveBeenCalledTimes(1));
  await screen.findByRole('status');
  return view;
}

describe('the bulk-delete outcome belongs to the list it was taken on (objectstack#40804)', () => {
  const other: Array<[string, ListIdentity]> = [
    ['another child object', { ...CONTRACTS, object: 'sales_order' }],
    ['another relationship on the same child object', { ...CONTRACTS, referenceField: 'owner_account' }],
    ['another parent record', { ...CONTRACTS, parentId: 'A-2' }],
  ];

  it.each(other)('re-rendered as %s, the list shows no outcome line', async (_name, next) => {
    const ds = dataSourceFor(async () => 3);
    const view = await bulkDeleteOn(CONTRACTS, ds, 3);
    expect(outcome()?.textContent).toBe('Deleted 3 contract records');

    view.rerender(<Tab list={next} dataSource={ds} />);
    expect(outcome()).toBeNull();
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(ROWS.length));
    expect(outcome()).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('a partial failure does not follow the reader to another tab either', async () => {
    const ds = dataSourceFor(async () => ({ succeeded: 1, errors: [{ id: 'r2', error: 'Record is locked' }] }));
    const view = await bulkDeleteOn(CONTRACTS, ds, 2);
    expect(outcome()?.querySelector('p')?.textContent).toBe('1 deleted, 1 failed');

    view.rerender(<Tab list={{ ...CONTRACTS, object: 'sales_order' }} dataSource={ds} />);
    expect(outcome()).toBeNull();
    expect(document.querySelector('[data-related-bulk-delete-reasons]')).toBeNull();
  });

  it('a delete that settles after the switch is not drawn on the new list', async () => {
    let settle!: (n: number) => void;
    const ds = dataSourceFor(() => new Promise<number>((resolve) => { settle = resolve; }));
    const view = render(<Tab list={CONTRACTS} dataSource={ds} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(ROWS.length));
    act(() => grid().props.onBulkDelete(ROWS.slice(0, 2)));
    fireEvent.click(await screen.findByText('Delete', { selector: '[data-related-bulk-delete-confirm]' }));
    await waitFor(() => expect(ds.bulkDelete).toHaveBeenCalledTimes(1));

    view.rerender(<Tab list={{ ...CONTRACTS, object: 'sales_order' }} dataSource={ds} />);
    await act(async () => { settle(2); });
    expect(outcome()).toBeNull();
  });

  it('CONTROL: the same list re-rendered keeps its outcome', async () => {
    const ds = dataSourceFor(async () => 3);
    const view = await bulkDeleteOn(CONTRACTS, ds, 3);
    view.rerender(<Tab list={{ ...CONTRACTS }} dataSource={ds} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(ROWS.length));
    expect(outcome()?.textContent).toBe('Deleted 3 contract records');
  });

  it('CONTROL: the same list re-rendered keeps a partial failure with its reasons', async () => {
    const ds = dataSourceFor(async () => ({ succeeded: 1, errors: [{ id: 'r2', error: 'Record is locked' }] }));
    const view = await bulkDeleteOn(CONTRACTS, ds, 2);
    view.rerender(<Tab list={{ ...CONTRACTS }} dataSource={ds} />);
    await waitFor(() => expect(grid()?.schema.data.items).toHaveLength(ROWS.length));
    expect(outcome()?.querySelector('p')?.textContent).toBe('1 deleted, 1 failed');
    expect(Array.from(outcome()!.querySelectorAll('[data-related-bulk-delete-reasons] li')).map((li) => li.textContent))
      .toEqual(['Row 2: Record is locked']);
  });
});

describe('a refused row shows the words the server marked for the user (objectstack#45450)', () => {
  it('its userMessage where it carries one, else its message', async () => {
    const ds = dataSourceFor(async () => ({
      succeeded: 0,
      errors: [
        { id: 'r1', error: 'RECORD_LOCKED: Row 1 is locked by an approval', userMessage: 'Row 1 is locked by an approval' },
        { id: 'r2', error: 'Record is closed' },
      ],
    }));
    await bulkDeleteOn(CONTRACTS, ds, 2);
    expect(Array.from(outcome()!.querySelectorAll('[data-related-bulk-delete-reasons] li')).map((li) => li.textContent))
      .toEqual(['Row 1: Row 1 is locked by an approval', 'Row 2: Record is closed']);
  });
});
