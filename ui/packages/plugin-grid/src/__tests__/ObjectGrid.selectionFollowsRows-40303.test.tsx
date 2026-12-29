/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40303 — the grid's selection holds only the rows the grid holds.
 * A selected row that leaves the rows (deleted through the host's row
 * callback, or gone on a re-read) leaves the selection, and the selection bar
 * with it once nothing is left; a selected row that is still there stays
 * selected. The grid, its table and the bar are real; the rows change by the
 * host handing the grid a new inline row set.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';

registerAllFields();
beforeEach(() => __clearRecordCrudVerdictCache());

const apiFetch = async (): Promise<Response> =>
  ({ ok: true, status: 200, json: async () => ({ allowed: true, layers: [] }) }) as unknown as Response;

const A = { id: 'a', name: 'Acme Retail' };
const B = { id: 'b', name: 'Wayne Enterprises' };
const C = { id: 'c', name: 'Globex' };

const schemaOf = (items: any[]): any => ({
  type: 'object-grid',
  objectName: 'showcase_account',
  columns: [{ field: 'name', label: 'Name' }],
  data: { provider: 'value', items },
  selection: { type: 'multiple' },
  bulkActions: ['delete'],
});

function harness(onRowSelect: (rows: any[]) => void) {
  const view = (items: any[]) => (
    <SchemaRendererProvider dataSource={undefined} apiFetch={apiFetch}>
      <ActionProvider>
        <ObjectGrid schema={schemaOf(items)} onRowSelect={onRowSelect} onBulkDelete={() => {}} />
      </ActionProvider>
    </SchemaRendererProvider>
  );
  const utils = render(view([A, B, C]));
  return { ...utils, setRows: (items: any[]) => utils.rerender(view(items)) };
}

const rowOf = (name: string) => screen.getByText(name).closest('tr')!;
const tick = async (name: string) => {
  await waitFor(() => expect(within(rowOf(name)).getByRole('checkbox')).toBeInTheDocument());
  fireEvent.click(within(rowOf(name)).getByRole('checkbox'));
};
const count = () => within(screen.getByTestId('bulk-actions-bar')).getByTestId('bulk-selection-count');

describe('objectstack#40303 — the selection follows the rows', () => {
  it('the one selected row leaving the rows clears the selection: the bar goes and onRowSelect hears []', async () => {
    const onRowSelect = vi.fn();
    const { setRows } = harness(onRowSelect);
    await tick(A.name);
    await waitFor(() => expect(count()).toHaveTextContent('1'));

    onRowSelect.mockClear();
    setRows([B, C]);
    await waitFor(() => expect(screen.queryByTestId('bulk-actions-bar')).toBeNull());
    expect(onRowSelect).toHaveBeenLastCalledWith([]);
    for (const name of [B.name, C.name]) {
      expect(within(rowOf(name)).getByRole('checkbox')).not.toHaveAttribute('data-state', 'checked');
    }
  });

  it('one of two selected rows leaving keeps the other selected', async () => {
    const onRowSelect = vi.fn();
    const { setRows } = harness(onRowSelect);
    await tick(A.name);
    await tick(B.name);
    await waitFor(() => expect(count()).toHaveTextContent('2'));

    onRowSelect.mockClear();
    setRows([B, C]);
    await waitFor(() => expect(count()).toHaveTextContent('1'));
    expect(onRowSelect).toHaveBeenLastCalledWith([B]);
  });

  it('CONTROL: a row that is not selected leaving changes nothing about the selection', async () => {
    const onRowSelect = vi.fn();
    const { setRows } = harness(onRowSelect);
    await tick(A.name);
    await waitFor(() => expect(count()).toHaveTextContent('1'));

    onRowSelect.mockClear();
    setRows([A, C]);
    await waitFor(() => expect(screen.queryByText(B.name)).toBeNull());
    expect(count()).toHaveTextContent('1');
    expect(within(rowOf(A.name)).getByRole('checkbox')).toHaveAttribute('data-state', 'checked');
    expect(onRowSelect).not.toHaveBeenCalled();
  });
});
