/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `TableColumn.cellValue` and `TableColumn.sortDisabledReason`: a column whose
 * value does not stand on the row under its own key is read through the
 * producer's reader wherever the table reads a value, and a column that cannot
 * be sorted for a stated reason keeps its two sort entries, disabled, with it.
 *
 * The control in each case is the column beside it, which sets neither.
 */
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import '../data-table';

const ROWS = [
  { id: '1', name: 'Shelves', account: { industry: 'Retail' } },
  { id: '2', name: 'Pumps', account: { industry: 'Energy' } },
  { id: '3', name: 'Loose', account: null },
];

const COLUMNS = [
  { header: 'Name', accessorKey: 'name' },
  {
    header: 'Industry',
    accessorKey: 'account.industry',
    cellValue: (row: any) => row.account?.industry,
    sortable: false,
    sortDisabledReason: 'Not supported yet',
  },
];

function DataTable({ schema = {} }: { schema?: Record<string, unknown> }) {
  const Impl = ComponentRegistry.get('data-table') as any;
  return <Impl schema={{ type: 'data-table', data: ROWS, columns: COLUMNS, pagination: false, ...schema }} />;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const cells = () => [...document.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[1]);

describe('a column with `cellValue`', () => {
  it('draws the value it reads, and hints the drawn text', () => {
    render(<DataTable />);
    expect(cells().map((td) => td.textContent)).toEqual(['Retail', 'Energy', '']);
    const shown = cells()[0].querySelector('[data-slot="cell-display"]')!;
    fireEvent.mouseEnter(shown);
    expect(shown).toHaveAttribute('title', 'Retail');
  });

  it('is found by the client search', () => {
    render(<DataTable schema={{ searchable: true }} />);
    fireEvent.change(screen.getByPlaceholderText('Search…'), { target: { value: 'energy' } });
    expect(cells().map((td) => td.textContent)).toEqual(['Energy']);
  });

  it('is written to the CSV export', async () => {
    let csv: Blob | undefined;
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { csv = b; return 'blob:x'; }, revokeObjectURL: () => {} }));
    render(<DataTable schema={{ exportable: true }} />);
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }));
    expect(await csv!.text()).toContain('"Shelves","Retail"\n"Pumps","Energy"\n"Loose",""');
  });
});

describe('a column with `sortDisabledReason`', () => {
  const openMenu = (name: string) => {
    fireEvent.contextMenu(screen.getByRole('columnheader', { name }));
    return screen.getByTestId('column-context-menu');
  };

  it('keeps both sort entries, disabled and described by the reason', () => {
    render(<DataTable />);
    const menu = openMenu('Industry');
    for (const name of ['Sort ascending', 'Sort descending']) {
      const item = within(menu).getByRole('menuitem', { name });
      expect(item).toHaveAttribute('aria-disabled', 'true');
      expect(item).toHaveAccessibleDescription('Not supported yet');
    }
    expect(within(menu).getByRole('menuitem', { name: 'Hide column' })).not.toHaveAttribute('aria-disabled');
  });

  it('is not read on a column that sorts', () => {
    render(<DataTable schema={{ columns: [{ ...COLUMNS[0], sortDisabledReason: 'never shown' }] }} />);
    const menu = openMenu('Name');
    expect(within(menu).getByRole('menuitem', { name: 'Sort ascending' })).not.toHaveAttribute('aria-disabled');
    expect(within(menu).queryByText('never shown')).toBeNull();
  });
});
