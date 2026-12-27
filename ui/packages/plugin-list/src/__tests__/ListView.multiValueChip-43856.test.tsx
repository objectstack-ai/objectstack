// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43856 — a toolbar chip on a field that holds several values
 * asked `=` / `in`, which the server refuses with 400, so every pick put an
 * error in place of the list. Pinned on the real `ListView` and its real
 * chips: what the read asks, what the host is told to save, and that a view
 * saved with the refused `in` is read.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { SchemaRendererProvider } from '@object-ui/react';
import type { ListViewSchema } from '@object-ui/types';
import { ListView, type ListViewProps } from '../ListView';

const OBJECT_DEF = {
  name: 'ticket',
  fields: {
    name: { type: 'text', label: 'Name' },
    areas: { type: 'select', multiple: true, label: 'Areas', options: [{ value: 'ui', label: 'UI' }, { value: 'api', label: 'API' }] },
    status: { type: 'select', label: 'Status', options: [{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }] },
  },
};
const CHIPS = { element: 'dropdown', fields: [{ field: 'areas' }, { field: 'status' }] };

let previousGrid: ReturnType<typeof ComponentRegistry.get>;

function mount(schema: Record<string, unknown>, props: Partial<ListViewProps> = {}) {
  const dataSource = {
    find: vi.fn().mockResolvedValue({ data: [{ id: '1', name: 'A', areas: ['ui'] }], total: 1 }),
    findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    getObjectSchema: vi.fn().mockResolvedValue(OBJECT_DEF),
  };
  const onToolbarFiltersChange = vi.fn();
  render(
    <SchemaRendererProvider dataSource={dataSource as never}>
      <ListView
        schema={{ type: 'list-view', objectName: 'ticket', viewType: 'grid', fields: ['name', 'areas'], ...schema } as unknown as ListViewSchema}
        dataSource={dataSource as never}
        onToolbarFiltersChange={onToolbarFiltersChange}
        {...props}
      />
    </SchemaRendererProvider>,
  );
  return {
    asked: () => dataSource.find.mock.calls.at(-1)?.[1]?.$filter,
    everyAsk: () => JSON.stringify(dataSource.find.mock.calls.map((call) => call[1]?.$filter)),
    told: () => onToolbarFiltersChange.mock.calls.at(-1)?.[0],
  };
}

const pick = async (field: string, ...options: number[]) => {
  fireEvent.click(await screen.findByTestId(`filter-badge-${field}`));
  const boxes = (await screen.findByTestId(`filter-options-${field}`)).querySelectorAll('input');
  options.forEach((option) => fireEvent.click(boxes[option]));
};

beforeEach(() => {
  previousGrid = ComponentRegistry.get('object-grid');
  ComponentRegistry.register('object-grid', () => <div data-testid="grid-stub" />);
});

afterEach(() => {
  cleanup();
  if (previousGrid) ComponentRegistry.register('object-grid', previousGrid as never);
});

describe('objectstack#43856 — a chip on a field that holds several values', () => {
  it('asks for the records that hold the picked value, and tells the host the same', async () => {
    const list = mount({ userFilters: CHIPS });
    await pick('areas', 0);
    await waitFor(() => expect(list.asked()).toEqual(['areas', 'contains', 'ui']));
    expect(list.told()).toEqual({ conditions: [['areas', 'contains', 'ui']], chipsChanged: true });
  });

  it('asks for any of several picked values', async () => {
    const list = mount({ userFilters: CHIPS });
    await pick('areas', 0, 1);
    const anyOf = ['or', ['areas', 'contains', 'ui'], ['areas', 'contains', 'api']];
    await waitFor(() => expect(list.asked()).toEqual(anyOf));
    expect(list.told()).toEqual({ conditions: [anyOf], chipsChanged: true });
  });

  it('leaves a chip on a single-value field as it was', async () => {
    const list = mount({ userFilters: CHIPS });
    await pick('status', 1);
    await waitFor(() => expect(list.asked()).toEqual(['status', '=', 'done']));
    expect(list.told()).toEqual({ conditions: [['status', 'in', ['done']]], chipsChanged: true });
  });

  it('a default chip is the view\'s own: asked as membership, and no change', async () => {
    const list = mount({ userFilters: { element: 'dropdown', fields: [{ field: 'areas', defaultValues: ['ui'] }] } });
    await waitFor(() => expect(list.asked()).toEqual(['areas', 'contains', 'ui']));
    expect(list.told()).toEqual({ conditions: [], chipsChanged: false });
  });

  const SAVED = { field: 'areas', operator: 'in', value: ['ui', 'api'] };
  it.each<[string, Record<string, unknown>, Partial<ListViewProps>]>([
    ['as the view\'s own filter', { filter: [SAVED] }, {}],
    ['as a row of the Filter panel', {}, { initialFilters: { id: 'root', logic: 'and', conditions: [{ id: 'view-0', ...SAVED }] } as never }],
  ])('a view saved with the refused "in", held %s, is read', async (_where, schema, props) => {
    const list = mount({ userFilters: CHIPS, ...schema }, props);
    await waitFor(() => expect(JSON.stringify(list.asked())).toContain('["areas","contains","ui"],["areas","contains","api"]'));
    expect(list.everyAsk()).not.toMatch(/"areas","(in|=)"/);
  });
});
