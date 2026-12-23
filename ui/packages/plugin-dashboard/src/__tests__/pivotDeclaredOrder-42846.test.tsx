/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42846 — a pivot draws its rows AND its columns in the order their
 * select fields declare their options, on both pivots this package has.
 *
 * The dataset answers its groups in the stored values' alphabetical order, so
 * the showcase's `Tasks by Status × Priority` read Backlog, Done, In Progress …
 * down and High, Low, Medium, Urgent across. The charts (objectui#11809) and
 * the report matrix already followed the declared order.
 *
 * Pinned beside the order: undeclared values then the empty bucket come last;
 * a second row dimension is ordered inside each group of the first; a moved
 * cell keeps its own number and drills into its own records; and, as CONTROLS,
 * an authored `options.sortBy` and a field with no options keep the dataset's
 * order.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, waitFor, act, fireEvent } from '@testing-library/react';
import { formatDimensionValue } from '@object-ui/core';
import { DatasetWidget } from '../DatasetWidget';
import { ObjectPivotTable } from '../ObjectPivotTable';
import { PivotTable } from '../PivotTable';

/** Observe the drill drawer's filter: which records a click opened. */
const drawerFilters: Array<Record<string, unknown>> = [];
vi.mock('../DrillDownDrawer', () => ({
  DrillDownDrawer: ({ filter }: { filter: Record<string, unknown> }) => {
    drawerFilters.push(filter);
    return null;
  },
}));

afterEach(() => {
  cleanup();
  drawerFilters.length = 0;
  vi.unstubAllGlobals();
});

const TASK = {
  name: 'showcase_task',
  fields: {
    status: {
      type: 'select',
      options: [
        { value: 'backlog', label: 'Backlog' },
        { value: 'todo', label: 'To Do' },
        { value: 'done', label: 'Done' },
      ],
    },
    priority: {
      type: 'select',
      options: [
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
      ],
    },
    area: { type: 'text' },
  },
};

type Row = Record<string, unknown>;

/** What a dataset pivot prints for the empty bucket. */
const EMPTY = formatDimensionValue(null);

/** In the stored values' alphabetical order, the empty bucket first: the input that showed the defect. */
const ROWS: Row[] = [
  { status: null, priority: 'high', task_count: 1 },
  { status: 'backlog', priority: 'high', task_count: 2 },
  { status: 'backlog', priority: 'low', task_count: 3 },
  { status: 'done', priority: null, task_count: 4 },
  { status: 'done', priority: 'medium', task_count: 5 },
  { status: 'legacy', priority: 'low', task_count: 6 },
  { status: 'todo', priority: 'high', task_count: 7 },
];

const headers = (c: HTMLElement, skip: number) =>
  [...c.querySelectorAll('thead th')].slice(skip).map((th) => th.textContent);
const rowLabels = (c: HTMLElement, depth = 1) =>
  [...c.querySelectorAll('tbody tr')].map((tr) =>
    [...tr.querySelectorAll('td')].slice(0, depth).map((td) => td.textContent).join(' / '),
  );

function renderDatasetPivot(rows: Row[], widget: Row = {}) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ item: TASK }) })));
  const dataSource = {
    queryDataset: vi.fn(async () => ({
      rows,
      fields: [
        { name: 'status', type: 'string', label: 'Status' },
        { name: 'priority', type: 'string', label: 'Priority' },
        { name: 'area', type: 'string', label: 'Area' },
        { name: 'task_count', type: 'number', label: 'Tasks' },
      ],
      object: 'showcase_task',
      dimensionFields: { status: 'status', priority: 'priority', area: 'area' },
      drillScopes: { task_count: {} },
      drillRawRows: rows,
    })),
  };
  return render(
    <DatasetWidget
      widget={{
        type: 'pivot',
        dataset: 'showcase_task_metrics',
        dimensions: ['status', 'priority'],
        values: ['task_count'],
        drillDown: { enabled: true },
        ...widget,
      }}
      dataSource={dataSource}
    />,
  ).container;
}

/** The dimension metadata read has answered and been drawn. */
const metadataDrawn = async () => {
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/v1/meta/object/showcase_task', expect.anything()));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
};

describe('dataset pivot — declared option order (objectstack#42846)', () => {
  it('orders the rows and the columns, then undeclared values, then the empty bucket', async () => {
    const c = renderDatasetPivot(ROWS);
    await waitFor(() => expect(rowLabels(c)).toEqual(['Backlog', 'To Do', 'Done', 'legacy', EMPTY]));
    expect(headers(c, 1)).toEqual(['Low', 'Medium', 'High', EMPTY]);
  });

  it('keeps each number in its own cell and drills into that cell\'s records', async () => {
    const c = renderDatasetPivot(ROWS);
    await waitFor(() => expect(rowLabels(c)[1]).toBe('To Do'));
    const cells = [...c.querySelectorAll('tbody tr')[1].querySelectorAll('td')];
    // To Do has one group, High: the third column.
    expect(cells[3].textContent).toBe('7');
    fireEvent.click(cells[3].querySelector('button, [role="button"]') ?? cells[3]);
    await waitFor(() => expect(drawerFilters.length).toBeGreaterThan(0));
    expect(drawerFilters[drawerFilters.length - 1]).toEqual({ status: 'todo', priority: 'high' });
  });

  it('orders a second row dimension inside each group of the first', async () => {
    const c = renderDatasetPivot(
      [
        { status: 'done', priority: 'high', area: 'x', task_count: 1 },
        { status: 'backlog', priority: 'high', area: 'x', task_count: 2 },
        { status: 'done', priority: 'low', area: 'x', task_count: 3 },
        { status: 'backlog', priority: 'low', area: 'x', task_count: 4 },
      ],
      { dimensions: ['status', 'priority', 'area'] },
    );
    await waitFor(() =>
      expect(rowLabels(c, 2)).toEqual(['Backlog / Low', 'Backlog / High', 'Done / Low', 'Done / High']),
    );
  });

  it('CONTROL — an authored options.sortBy keeps the order the dataset answered', async () => {
    const byCount = [...ROWS].reverse();
    const c = renderDatasetPivot(byCount, { options: { sortBy: 'task_count', sortOrder: 'desc' } });
    await metadataDrawn();
    expect(rowLabels(c)).toEqual(['To Do', 'legacy', 'Done', 'Backlog', EMPTY]);
    expect(headers(c, 1)).toEqual(['High', 'Low', 'Medium', EMPTY]);
  });

  it('CONTROL — a field with no options keeps the order the dataset answered', async () => {
    const c = renderDatasetPivot(
      [
        { area: 'platform', priority: 'low', task_count: 1 },
        { area: 'billing', priority: 'low', task_count: 2 },
      ],
      { dimensions: ['area', 'priority'] },
    );
    await metadataDrawn();
    expect(rowLabels(c)).toEqual(['platform', 'billing']);
  });
});

describe('object pivot — declared option order (objectstack#42846)', () => {
  const schema = {
    type: 'pivot',
    rowField: 'status',
    columnField: 'priority',
    valueField: 'task_count',
    aggregation: 'sum',
    data: ROWS,
  };

  it('orders the rows and the columns, then undeclared values, then the empty bucket', async () => {
    const { container } = render(
      <ObjectPivotTable
        schema={{ ...schema, objectName: 'showcase_task' } as never}
        dataSource={{ find: vi.fn(async () => ({ data: [] })), getObjectSchema: vi.fn(async () => TASK) } as never}
      />,
    );
    await waitFor(() => expect(rowLabels(container).slice(0, 4)).toEqual(['Backlog', 'To Do', 'Done', 'legacy']));
    expect(rowLabels(container)).toHaveLength(5);
    expect(headers(container, 1).slice(0, 3)).toEqual(['Low', 'Medium', 'High']);
  });

  it('CONTROL — an inline pivot bound to no object keeps its rows\' own order', () => {
    const { container } = render(<PivotTable schema={schema as never} />);
    expect(rowLabels(container).slice(1)).toEqual(['backlog', 'done', 'legacy', 'todo']);
  });
});
