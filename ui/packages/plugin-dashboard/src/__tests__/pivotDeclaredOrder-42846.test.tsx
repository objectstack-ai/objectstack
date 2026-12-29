/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
import { render, cleanup, waitFor, fireEvent } from '@testing-library/react';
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
    // `To Do` is the option's label: the metadata, and the order it declares, are drawn.
    await waitFor(() => expect(rowLabels(c)).toContain('To Do'));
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
    // The column's label comes from the same metadata read, so it has been drawn.
    await waitFor(() => expect(headers(c, 1)).toEqual(['Low']));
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

/**
 * Two customers named Acme (c1, c2) and Globex (c3), by stage. The server groups
 * by the stored id and answers the label, so c1 and c2 are rows that read alike.
 */
describe('dataset pivot — two records of one name stay two groups (objectstack#44356)', () => {
  const NAME: Row = { c1: 'Acme', c2: 'Acme', c3: 'Globex' };
  const label = (row: Row): Row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, NAME[String(v)] ?? v]));
  const without = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'amount'));
  const RAW: Row[] = [
    { stage: 'won', customer: 'c1', amount: 200 },
    { stage: 'won', customer: 'c2', amount: 45 },
    { stage: 'proposal', customer: 'c1', amount: 120 },
    { stage: 'proposal', customer: 'c2', amount: 81 },
    { stage: 'proposal', customer: 'c3', amount: 60 },
  ];
  const STAGES: Row[] = [{ stage: 'won', amount: 245 }, { stage: 'proposal', amount: 261 }];
  const CUSTOMERS: Row[] = [{ customer: 'c1', amount: 320 }, { customer: 'c2', amount: 126 }, { customer: 'c3', amount: 60 }];

  function draw(dimensions: string[], raw: Row[], totals: Array<{ dimensions: string[]; rows: Row[] }>, sidecars: Row = {}, fields: Row = {}) {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ item: { name: 'deal', fields } }) })));
    const dataSource = {
      queryDataset: vi.fn(async () => ({
        rows: raw.map(label),
        fields: [...dimensions, 'amount'].map((name) => ({ name, type: name === 'amount' ? 'number' : 'string' })),
        object: 'deal',
        dimensionFields: Object.fromEntries(dimensions.map((d) => [d, d])),
        drillScopes: { amount: {} },
        totals: totals.map((t) => ({ ...t, rows: t.rows.map(label) })),
        drillRawRows: raw.map(without),
        drillRawTotals: totals.map((t) => t.rows.map(without)),
        ...sidecars,
      })),
    };
    return render(
      <DatasetWidget widget={{ type: 'pivot', dataset: 'deals', dimensions, values: ['amount'], drillDown: { enabled: true } }} dataSource={dataSource as never} />,
    ).container;
  }
  const body = (c: HTMLElement) =>
    [...c.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
  const GRAND = { dimensions: [], rows: [{ amount: 506 }] };

  it('across: a column each, every cell and total right, and a cell opens its own record', async () => {
    const c = draw(['stage', 'customer'], RAW, [{ dimensions: ['stage'], rows: STAGES }, { dimensions: ['customer'], rows: CUSTOMERS }, GRAND]);
    await waitFor(() => expect(headers(c, 1)).toEqual(['Acme', 'Acme', 'Globex', 'Total']));
    expect(body(c)).toEqual([
      ['won', '200', '45', '—', '245'],
      ['proposal', '120', '81', '60', '261'],
      ['Total', '320', '126', '60', '506'],
    ]);
    for (const [i, customer] of [[0, 'c1'], [1, 'c2']] as const) {
      fireEvent.click(c.querySelectorAll('[data-testid="dataset-drill-cell"]')[i]);
      await waitFor(() => expect(drawerFilters.at(-1)).toEqual({ stage: 'won', customer }));
    }
  });

  it('down: a row each, every cell and total right', async () => {
    const c = draw(['customer', 'stage'], RAW, [{ dimensions: ['customer'], rows: CUSTOMERS }, { dimensions: ['stage'], rows: STAGES }, GRAND]);
    await waitFor(() => expect(rowLabels(c)).toEqual(['Acme', 'Acme', 'Globex', 'Total']));
    expect(body(c)).toEqual([
      ['Acme', '200', '120', '320'],
      ['Acme', '45', '81', '126'],
      ['Globex', '—', '60', '60'],
      ['Total', '245', '261', '506'],
    ]);
  });

  it('both axes: neither side merges', async () => {
    const raw: Row[] = [
      { customer: 'c1', partner: 'c1', amount: 1 },
      { customer: 'c1', partner: 'c2', amount: 2 },
      { customer: 'c2', partner: 'c1', amount: 4 },
      { customer: 'c2', partner: 'c2', amount: 8 },
    ];
    const c = draw(['customer', 'partner'], raw, [
      { dimensions: ['customer'], rows: [{ customer: 'c1', amount: 3 }, { customer: 'c2', amount: 12 }] },
      { dimensions: ['partner'], rows: [{ partner: 'c1', amount: 5 }, { partner: 'c2', amount: 10 }] },
      { dimensions: [], rows: [{ amount: 15 }] },
    ]);
    await waitFor(() => expect(headers(c, 1)).toEqual(['Acme', 'Acme', 'Total']));
    expect(body(c)).toEqual([['Acme', '1', '2', '3'], ['Acme', '4', '8', '12'], ['Total', '5', '10', '15']]);
  });

  it('a declared option order inside a stacked axis keeps each record\'s rows together', async () => {
    const options = ['proposal', 'won'].map((value) => ({ value, label: value }));
    const raw = RAW.map((r) => ({ ...r, partner: 'c3' }));
    const c = draw(['customer', 'stage', 'partner'], raw, [], {}, { stage: { type: 'select', options } });
    await waitFor(() =>
      expect(rowLabels(c, 2)).toEqual(['Acme / proposal', 'Acme / won', 'Acme / proposal', 'Acme / won', 'Globex / proposal']));
    expect(body(c).map((r) => r[2])).toEqual(['120', '200', '81', '45', '60']);
  });

  it.each([
    ['no stored values', { drillRawRows: undefined, drillRawTotals: undefined }],
    ['stored values for the rows alone', { drillRawTotals: undefined }],
  ])('with %s it draws what it always drew, its totals not blank', async (_name, sidecars) => {
    const c = draw(['stage', 'customer'], RAW, [{ dimensions: ['stage'], rows: STAGES }, { dimensions: ['customer'], rows: CUSTOMERS }, GRAND], sidecars);
    await waitFor(() => expect(headers(c, 1)).toEqual(['Acme', 'Globex', 'Total']));
    expect(body(c)[2]).toEqual(['Total', '126', '60', '506']);
  });
});
