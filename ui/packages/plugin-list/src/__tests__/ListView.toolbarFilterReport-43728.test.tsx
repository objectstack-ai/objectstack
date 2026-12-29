/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43728 — a host can only save what the list tells it. Three
 * changes the unsaved-changes bar named never reached the host: a toolbar
 * chip's condition, a chip the view turns on and the reader cleared (which was
 * not even named), and a row colour picked in the View settings menu. Pinned
 * here on the real `ListView` and its real chips and menu; that the host keeps
 * them is `ObjectView.saveAsKeepsList-43728.test.tsx` in app-shell.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { SchemaRendererProvider } from '@object-ui/react';
import type { ListViewSchema } from '@object-ui/types';
import { ListView, type ListViewProps } from '../ListView';
import { defaultUserFilterConditions } from '../UserFilters';

const OBJECT_DEF = {
  name: 'ticket',
  fields: {
    name: { type: 'text', label: 'Name' },
    status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }] },
    urgent: { type: 'boolean', label: 'Urgent' },
    due: { type: 'date', label: 'Due' },
  },
};

const STATUS_ON = { element: 'dropdown', fields: [{ field: 'status', defaultValues: ['open'] }, { field: 'urgent' }] };
const STATUS = { element: 'dropdown', fields: [{ field: 'status' }, { field: 'urgent' }, { field: 'due', type: 'date-range' }] };

let previousGrid: ReturnType<typeof ComponentRegistry.get>;

function mount(schema: Record<string, unknown>, props: Partial<ListViewProps> = {}) {
  const dataSource = {
    find: vi.fn().mockResolvedValue({ data: [{ id: '1', name: 'A', status: 'open' }], total: 1 }),
    findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    getObjectSchema: vi.fn().mockResolvedValue(OBJECT_DEF),
  };
  const onToolbarFiltersChange = vi.fn();
  const onPersonalizationChange = vi.fn();
  render(
    <SchemaRendererProvider dataSource={dataSource as never}>
      <ListView
        schema={{ type: 'list-view', objectName: 'ticket', viewType: 'grid', fields: ['name', 'status'], ...schema } as unknown as ListViewSchema}
        dataSource={dataSource as never}
        onToolbarFiltersChange={onToolbarFiltersChange}
        onPersonalizationChange={onPersonalizationChange}
        {...props}
      />
    </SchemaRendererProvider>,
  );
  return {
    told: () => onToolbarFiltersChange.mock.calls.at(-1)?.[0],
    parts: () => onPersonalizationChange.mock.calls.at(-1)?.[0],
    everyPart: () => onPersonalizationChange.mock.calls.flatMap((c) => c[0]),
  };
}

beforeEach(() => {
  previousGrid = ComponentRegistry.get('object-grid');
  ComponentRegistry.register('object-grid', () => <div data-testid="grid-stub" />);
});

afterEach(() => {
  cleanup();
  if (previousGrid) ComponentRegistry.register('object-grid', previousGrid as never);
});

const pick = async (field: string, option: number) => {
  fireEvent.click(await screen.findByTestId(`filter-badge-${field}`));
  const options = await screen.findByTestId(`filter-options-${field}`);
  fireEvent.click(options.querySelectorAll('input')[option]);
};

describe('the list tells its host what the quick filters add to the view (objectstack#43728)', () => {
  it('nothing, while no chip is set', async () => {
    const list = mount({ userFilters: STATUS });
    await screen.findByTestId('grid-stub');
    await waitFor(() => expect(list.told()).toEqual({ conditions: [], chipsChanged: false }));
    expect(list.parts()).toEqual([]);
  });

  it('a picked chip, with the value the field holds, beside the `filters` part', async () => {
    const list = mount({ userFilters: STATUS });
    await pick('status', 1);
    await waitFor(() => expect(list.told()).toEqual({ conditions: [['status', 'in', ['done']]], chipsChanged: true }));
    expect(list.parts()).toEqual(['filters']);
  });

  it('chips a link restored, a date range\'s two bounds and a typed yes/no among them', async () => {
    const list = mount({ userFilters: STATUS }, { userFilterSelections: { urgent: ['true'], due: ['{today}', '2026-12-31'] } });
    await waitFor(() => expect(list.told()).toEqual({
      conditions: [['urgent', 'in', [true]], ['due', '>=', '{today}'], ['due', '<=', '2026-12-31']],
      chipsChanged: true,
    }));
  });

  it('chips the view turns on are the view: nothing is told and no part is named, at any moment', async () => {
    const list = mount({ userFilters: STATUS_ON });
    await screen.findByTestId('filter-clear-status');
    await screen.findByTestId('grid-stub');
    expect(list.told()).toEqual({ conditions: [], chipsChanged: false });
    expect(list.everyPart()).toEqual([]);
  });

  it('one of those cleared is a change, though it leaves no condition', async () => {
    const list = mount({ userFilters: STATUS_ON });
    fireEvent.click(await screen.findByTestId('filter-clear-status'));
    await waitFor(() => expect(list.told()).toEqual({ conditions: [], chipsChanged: true }));
    expect(list.parts()).toEqual(['filters']);
  });

  it('one more beside those tells every chip on screen, the view\'s own included', async () => {
    const list = mount({ userFilters: STATUS_ON });
    await pick('urgent', 0);
    await waitFor(() => expect(list.told()).toEqual({
      conditions: [['status', 'in', ['open']], ['urgent', 'in', [true]]],
      chipsChanged: true,
    }));
  });
});

describe('defaultUserFilterConditions — what each bar applies untouched', () => {
  it.each([
    ['no bar', undefined, []],
    ['a dropdown bar', STATUS_ON, [['status', 'in', ['open']]]],
    ['a bar that names no style', { fields: STATUS_ON.fields }, [['status', 'in', ['open']]]],
    ['a range with one bound', { element: 'dropdown', fields: [{ field: 'due', type: 'date-range', defaultValues: ['{today}', ''] }] }, [['due', '>=', '{today}']]],
    ['a toggle bar', { element: 'toggle', fields: [{ field: 'status', defaultValues: ['open'] }, { field: 'due' }] }, [['status', 'in', ['open']]]],
    ['the default tab', { element: 'tabs', tabs: [{ name: 'a', label: 'A', filter: [] }, { name: 'b', label: 'B', isDefault: true, filter: [{ field: 'status', operator: 'equals', value: 'done' }] }] }, [['status', 'equals', 'done']]],
    ['tabs that open on all records', { element: 'tabs', tabs: [{ name: 'a', label: 'A', filter: [{ field: 'status', operator: 'equals', value: 'done' }] }] }, []],
  ])('%s', (_what, config, conditions) => {
    expect(defaultUserFilterConditions(config as never)).toEqual(conditions);
  });
});

describe('a row colour set in the View settings menu reaches the host (objectstack#43728)', () => {
  it('cleared there, it is told as none', async () => {
    const onRowColorChange = vi.fn();
    mount(
      { rowColor: { field: 'status', colors: { open: 'red' } }, userActions: { rowColor: true } },
      { onRowColorChange },
    );
    fireEvent.click(await screen.findByTestId('toolbar-display-trigger'));
    fireEvent.click(await screen.findByTestId('options-row-color'));
    fireEvent.click(await screen.findByTestId('options-color-clear'));
    expect(onRowColorChange.mock.calls).toEqual([[null]]);
  });
});
