/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45521 — what the column menu gained for a list page: a column
 * moves one place at a time, reported as a dragged one is; a host's entry about
 * the column's field ends the menu; and the header says what the field is for.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { GridFieldAuthoringProvider, type GridFieldAuthoring } from '../../../context/gridFieldAuthoring';
import { GridHeaderMenuProvider } from '../../../context/gridHeaderMenu';
import '../data-table';

const column = (accessorKey: string, header: string) => ({ accessorKey, header });
const COLUMNS = [column('name', 'Name'), column('status', 'Status'), column('owner', 'Owner'), column('_actions', '')];

afterEach(() => {
  cleanup();
  document.documentElement.style.direction = '';
});

function mount({ headerMenu = true, authoring, describeColumn, columns = COLUMNS }: {
  columns?: object[];
  headerMenu?: boolean;
  authoring?: GridFieldAuthoring;
  describeColumn?: (key: string) => string | undefined;
} = {}) {
  const onColumnsReorder = vi.fn();
  const table = React.createElement(ComponentRegistry.get('data-table') as React.ComponentType<{ schema: object }>, {
    schema: { type: 'data-table', data: [{ id: '1', name: 'Bob', status: 'open', owner: 'Ada' }], columns, pagination: false, onColumnsReorder },
  });
  render(
    <GridFieldAuthoringProvider value={authoring ?? null}>
      <GridHeaderMenuProvider value={headerMenu} describeColumn={describeColumn}>{table}</GridHeaderMenuProvider>
    </GridFieldAuthoringProvider>,
  );
  return { onColumnsReorder };
}

const header = (key: string) => document.querySelector<HTMLElement>(`thead th[data-column-key="${key}"]`)!;
const order = () => [...document.querySelectorAll('thead th[data-column-key]')].map((th) => th.getAttribute('data-column-key'));
const openMenu = (key: string) => {
  fireEvent.click(header(key));
  return screen.getByTestId('column-context-menu');
};
const moves = (key: string) => {
  const found = within(openMenu(key)).getAllByRole('menuitem').map((item) => item.textContent).filter((text) => text?.startsWith('Move'));
  fireEvent.click(header(key));
  return found;
};

describe('data-table — moving a column from its menu (objectstack#45521)', () => {
  it('one place at a time, reported to the host in the new order', () => {
    const { onColumnsReorder } = mount();
    fireEvent.click(within(openMenu('status')).getByText('Move left'));
    expect(order().slice(0, 3)).toEqual(['status', 'name', 'owner']);
    expect(onColumnsReorder).toHaveBeenCalledTimes(1);
    fireEvent.click(within(openMenu('status')).getByText('Move right'));
    expect(order().slice(0, 3)).toEqual(['name', 'status', 'owner']);
  });

  it('not past either end, nor past a column the table adds', () => {
    mount();
    expect(moves('name')).toEqual(['Move right']);
    expect(moves('status')).toEqual(['Move left', 'Move right']);
    expect(moves('owner')).toEqual(['Move left']);
  });

  it('not in or out of the pinned columns', () => {
    mount({ columns: [{ ...column('name', 'Name'), pinned: 'left' }, column('status', 'Status'), column('owner', 'Owner')] });
    expect(moves('name')).toEqual([]);
    expect(moves('status')).toEqual(['Move right']);
  });

  it('"left" is the reader\'s left in a right-to-left page', () => {
    document.documentElement.style.direction = 'rtl';
    mount();
    fireEvent.click(within(openMenu('status')).getByText('Move left'));
    expect(order().slice(0, 3)).toEqual(['name', 'owner', 'status']);
  });
});

describe('data-table — what a host says about a column\'s field (objectstack#45521)', () => {
  it('its entry ends the menu of the columns it is for, and runs once the menu is closed', async () => {
    const onSelect = vi.fn(() => { expect(screen.queryByTestId('column-context-menu')).toBeNull(); });
    mount({ authoring: { columnMenuEntry: { label: 'Edit field', note: 'For everyone', offers: (key) => key === 'status', onSelect } } });
    expect(within(openMenu('name')).queryByTestId('column-menu-field')).toBeNull();
    fireEvent.click(header('name'));
    const items = within(openMenu('status')).getAllByRole('menuitem');
    expect(items[items.length - 1]).toHaveTextContent('Edit fieldFor everyone');
    fireEvent.click(items[items.length - 1]);
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith('status'));
  });

  it('the header carries the name being saved, and the description under it on hover', () => {
    mount({ authoring: { columnLabels: { status: 'Stage' } }, describeColumn: (key) => (key === 'status' ? 'Where it stands' : undefined) });
    expect(within(header('status')).getByText('Stage')).toHaveAttribute('title', 'Stage\nWhere it stands');
    expect(within(header('name')).getByText('Name')).toHaveAttribute('title', 'Name');
  });
});
