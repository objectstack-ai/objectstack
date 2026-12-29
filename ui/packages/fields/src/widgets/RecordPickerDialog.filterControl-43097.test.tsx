/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The control the picker's filter panel draws for a column `lookupFilters`
 * names follows the FIELD's type, not the limit's operator (objectstack#43097).
 *
 * A limit such as `close_date gte 2026-01-01` drew a number box, so no date
 * could be typed and whatever was typed found nothing. A `notIn` limit drew an
 * empty dropdown on a field with no options, and offered the values it leaves
 * out on a field with some.
 *
 * Rows are matched by a data source that evaluates the filter it is given, and
 * the filter is read back through the server's own parser.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ValueDataSource, convertFiltersToAST, setDisplayTimeZone } from '@object-ui/core';
import { isFilterAST, parseFilterAST } from '@objectstack/spec/data';
import { LookupField } from './LookupField';
import { RecordPickerDialog } from './RecordPickerDialog';
import type { RecordPickerDialogProps, RecordPickerFilterBarProps } from './RecordPickerDialog';

type Entries = NonNullable<RecordPickerDialogProps['lookupFilters']>;

const FIELDS = {
  name: { type: 'text' },
  close_date: { type: 'date' },
  created_at: { type: 'datetime' },
  amount: { type: 'currency' },
  score: { type: 'rating' },
  active: { type: 'boolean' },
  owner: { type: 'lookup', reference: 'sys_user' },
  tags: { type: 'multiselect', options: [{ label: 'Hot', value: 'hot' }, { label: 'Cold', value: 'cold' }] },
  stage: {
    type: 'select',
    options: [
      { label: 'Open', value: 'open' },
      { label: 'Won', value: 'won' },
      { label: 'Lost', value: 'lost' },
    ],
  },
  bare_stage: { type: 'select' },
};

/** `created_at` is 23:30 on March 9, 00:10 and 23:59:30 on March 10, and 00:00 on March 11, in Shanghai. */
const ROWS = [
  { id: 'a', name: 'Deal A', close_date: '2026-03-09', created_at: '2026-03-09T15:30:00.000Z', amount: 5 },
  { id: 'b', name: 'Deal B', close_date: '2026-03-10', created_at: '2026-03-09T16:10:00.000Z', amount: 10 },
  { id: 'c', name: 'Deal C', close_date: '2026-03-10', created_at: '2026-03-10T15:59:30.000Z', amount: 20 },
  { id: 'd', name: 'Deal D', close_date: '2026-03-11', created_at: '2026-03-10T16:00:00.000Z', amount: 10 },
];

function makeDataSource() {
  const ds = new ValueDataSource({ items: ROWS as Record<string, unknown>[] });
  return Object.assign(ds, { find: vi.fn(ds.find.bind(ds)) });
}

type Props = Partial<RecordPickerDialogProps>;

const dialog = (ds: ReturnType<typeof makeDataSource>, props: Props) => (
  <RecordPickerDialog
    open
    onOpenChange={vi.fn()}
    onSelect={vi.fn()}
    objectName="opportunity"
    dataSource={ds as any}
    {...props}
  />
);

async function openPicker(props: Props) {
  const ds = makeDataSource();
  const view = render(dialog(ds, props));
  await waitFor(() => expect(ds.find).toHaveBeenCalled());
  fireEvent.click(within(await screen.findByTestId('record-picker-filter-bar')).getByRole('button'));
  const panel = await screen.findByTestId('record-picker-filter-panel');
  return {
    panel,
    input: () => panel.querySelector('input')!,
    type: (value: string) => fireEvent.change(panel.querySelector('input')!, { target: { value } }),
    lastFilter: () => (ds.find.mock.calls.at(-1)?.[1] as { $filter?: Record<string, unknown> })?.$filter,
    rerender: (next: Props) => view.rerender(dialog(ds, next)),
  };
}

/** The filter columns the panel is given. */
async function columnsFor(props: Props) {
  const renderFilterBar = vi.fn((_: RecordPickerFilterBarProps) => null);
  render(dialog(makeDataSource(), { fieldsMeta: FIELDS, renderFilterBar, ...props }));
  await waitFor(() => expect(renderFilterBar).toHaveBeenCalled());
  return renderFilterBar.mock.lastCall![0].filterColumns;
}

const expectRows = (names: string[]) =>
  waitFor(() => expect(screen.queryAllByText(/^Deal [A-D]$/).map((n) => n.textContent)).toEqual(names));

/** The filter as the server reads it. */
const onTheServer = (filter: Record<string, unknown> | undefined) => {
  const wire = convertFiltersToAST(filter!);
  expect(isFilterAST(wire)).toBe(true);
  return parseFilterAST(wire as never);
};

afterEach(() => setDisplayTimeZone(undefined));

const CLOSED_FROM: Entries = [{ field: 'close_date', operator: 'gte', value: '2026-01-01' }];
const CREATED_FROM: Entries = [{ field: 'created_at', operator: 'gte', value: '2026-01-01' }];

describe('a value typed in the control finds its records', () => {
  it('date: a date control, and the day is sent as it is stored', async () => {
    const { input, type, lastFilter } = await openPicker({ lookupFilters: CLOSED_FROM, fieldsMeta: FIELDS });
    expect(input().type).toBe('date');
    type('2026-03-10');
    await expectRows(['Deal B', 'Deal C']);
    expect(onTheServer(lastFilter())).toEqual({
      $and: [{ close_date: { $gte: '2026-01-01' } }, { close_date: '2026-03-10' }],
    });
  });

  it('date-time: the day finds every record of that day in the workspace zone', async () => {
    setDisplayTimeZone('Asia/Shanghai');
    const { input, type, lastFilter } = await openPicker({ lookupFilters: CREATED_FROM, fieldsMeta: FIELDS });
    expect(input().type).toBe('date');
    type('2026-03-10');
    await expectRows(['Deal B', 'Deal C']);
    expect(onTheServer(lastFilter())).toEqual({
      $and: [
        { created_at: { $gte: '2026-01-01' } },
        {
          $and: [
            { created_at: { $gte: '2026-03-09T16:00:00.000Z' } },
            { created_at: { $lt: '2026-03-10T16:00:00.000Z' } },
          ],
        },
      ],
    });
  });

  it('date-time: a workspace zone that arrives late moves the day', async () => {
    setDisplayTimeZone('UTC');
    const { type } = await openPicker({ lookupFilters: CREATED_FROM, fieldsMeta: FIELDS });
    type('2026-03-10');
    await expectRows(['Deal C', 'Deal D']);
    act(() => setDisplayTimeZone('Asia/Shanghai'));
    await expectRows(['Deal B', 'Deal C']);
  });

  it('date-time: a day of 23 hours ends where the next one starts', async () => {
    setDisplayTimeZone('America/New_York');
    const { type, lastFilter } = await openPicker({ lookupFilters: CREATED_FROM, fieldsMeta: FIELDS });
    type('2026-03-08');
    await waitFor(() => expect(lastFilter()?.$and).toEqual([
      { created_at: { $gte: '2026-03-08T05:00:00.000Z', $lt: '2026-03-09T04:00:00.000Z' } },
    ]));
  });

  it('date-time: a year still being typed is no condition', async () => {
    const { type, lastFilter } = await openPicker({ lookupFilters: CREATED_FROM, fieldsMeta: FIELDS });
    type('0202-03-10');
    await act(async () => {});
    expect(lastFilter()).toEqual({ created_at: { $gte: '2026-01-01' } });
  });

  it('number: keeps its number control and sends a number', async () => {
    const { input, type, lastFilter } = await openPicker({
      lookupFilters: [{ field: 'amount', operator: 'gte', value: 10 }],
      fieldsMeta: FIELDS,
    });
    expect(input().type).toBe('number');
    type('10');
    await expectRows(['Deal B', 'Deal D']);
    expect(lastFilter()).toEqual({ amount: { $gte: 10 }, $and: [{ amount: 10 }] });
  });

  it('a `notIn` limit on a text field takes text', async () => {
    const { input, type } = await openPicker({
      lookupFilters: [{ field: 'name', operator: 'notIn', value: ['Deal A'] }],
      fieldsMeta: FIELDS,
    });
    expect(input().type).toBe('text');
    type('B');
    await expectRows(['Deal B']);
  });
});

describe('the control follows metadata that arrives late', () => {
  it('is the operator\'s until then, and drops what was typed in it', async () => {
    const { input, type, lastFilter, rerender } = await openPicker({ lookupFilters: CLOSED_FROM });
    expect(input().type).toBe('number');
    type('2026');
    await waitFor(() => expect(lastFilter()?.$and).toEqual([{ close_date: 2026 }]));

    rerender({ lookupFilters: CLOSED_FROM, fieldsMeta: FIELDS });
    expect(input().type).toBe('date');
    await waitFor(() => expect(lastFilter()).toEqual({ close_date: { $gte: '2026-01-01' } }));
    type('2026-03-11');
    await expectRows(['Deal D']);
  });
});

describe('which control and which options', () => {
  const cases: [string, Entries, string, string[] | undefined][] = [
    ['date, `notIn`', [{ field: 'close_date', operator: 'notIn', value: ['2026-01-01'] }], 'date', undefined],
    ['date, `in`: its members', [{ field: 'close_date', operator: 'in', value: ['2026-03-10'] }], 'select', ['2026-03-10']],
    ['number written as text', [{ field: 'amount', operator: 'ne', value: '{current_quota}' }], 'number', undefined],
    ['rating, `notIn`', [{ field: 'score', operator: 'notIn', value: [1] }], 'number', undefined],
    ['boolean, `notIn`', [{ field: 'active', operator: 'notIn', value: [false] }], 'boolean', undefined],
    ['lookup, `notIn`', [{ field: 'owner', operator: 'notIn', value: ['u1'] }], 'text', undefined],
    ['a field the metadata does not know, `notIn`', [{ field: 'other', operator: 'notIn', value: ['x'] }], 'text', undefined],
    ['select with no options, `notIn`', [{ field: 'bare_stage', operator: 'notIn', value: ['x'] }], 'text', undefined],
    ['select, `notIn`', [{ field: 'stage', operator: 'notIn', value: ['lost'] }], 'select', ['open', 'won']],
    ['select, `ne`', [{ field: 'stage', operator: 'ne', value: 'lost' }], 'select', ['open', 'won']],
    ['select, `eq`', [{ field: 'stage', operator: 'eq', value: 'open' }], 'select', ['open']],
    ['select, `eq` on no option', [{ field: 'stage', operator: 'eq', value: '{x}' }], 'select', ['open', 'won', 'lost']],
    [
      'select, `in` and `notIn`',
      [
        { field: 'stage', operator: 'notIn', value: ['won'] },
        { field: 'stage', operator: 'in', value: ['open', 'won'] },
      ],
      'select',
      ['open'],
    ],
    ['multi-value options, `notIn`', [{ field: 'tags', operator: 'notIn', value: ['hot'] }], 'select', ['cold']],
    ['multi-value options, `contains`', [{ field: 'tags', operator: 'contains', value: 'hot' }], 'text', undefined],
  ];
  it.each(cases)('%s', async (_, lookupFilters, control, options) => {
    const [column] = await columnsFor({ lookupFilters });
    expect(column.type).toBe(control);
    expect(column.options?.map((o) => o.value)).toEqual(options);
  });
});

describe('a picker that declares its own filter columns', () => {
  it('keeps the declared control and options, whatever the field\'s type', async () => {
    const filterColumns: RecordPickerDialogProps['filterColumns'] = [
      { field: 'close_date', type: 'text' },
      { field: 'bare_stage', type: 'select' },
      { field: 'stage', type: 'select' },
    ];
    const columns = await columnsFor({
      filterColumns,
      lookupFilters: [{ field: 'stage', operator: 'notIn', value: ['lost'] }],
    });
    expect(columns).toMatchObject([
      { field: 'close_date', type: 'text' },
      { field: 'bare_stage', type: 'select' },
      { field: 'stage', type: 'select', options: FIELDS.stage.options },
    ]);
    expect(columns[1].options).toBeUndefined();
  });

  it('sends a day on a date field as it is stored', async () => {
    const { type, lastFilter } = await openPicker({
      filterColumns: [{ field: 'close_date', type: 'date' }],
      fieldsMeta: FIELDS,
    });
    type('2026-03-11');
    await expectRows(['Deal D']);
    expect(lastFilter()).toEqual({ close_date: '2026-03-11' });
  });

  it('a lookup with a typed date-time column finds the records of the day picked', async () => {
    setDisplayTimeZone('Asia/Shanghai');
    const ds = makeDataSource();
    const dataSource = Object.assign(ds, {
      getObjectSchema: vi.fn(async () => ({ name: 'opportunity', nameField: 'name', fields: FIELDS })),
    });
    render(
      <LookupField
        value={null}
        onChange={vi.fn()}
        field={{
          name: 'deal',
          type: 'lookup',
          reference: 'opportunity',
          lookupColumns: [{ field: 'name' }, { field: 'created_at', label: 'Created', type: 'datetime' }],
        } as any}
        {...({ dataSource } as any)}
      />,
    );
    fireEvent.click(screen.getByTestId('browse-all-records'));
    fireEvent.click((await screen.findByTestId('record-picker-filter-bar')).querySelector('button')!);
    const input = (await screen.findByTestId('record-picker-filter-panel')).querySelector('input')!;
    expect(input.type).toBe('date');
    fireEvent.change(input, { target: { value: '2026-03-10' } });
    const table = within(screen.getByTestId('record-picker-dialog'));
    await waitFor(() =>
      expect(table.queryAllByText(/^Deal [A-D]$/).map((n) => n.textContent)).toEqual(['Deal B', 'Deal C']));
    expect((ds.find.mock.calls.at(-1)?.[1] as any).$filter).toEqual({
      created_at: { $gte: '2026-03-09T16:00:00.000Z', $lt: '2026-03-10T16:00:00.000Z' },
    });
  });
});

describe('an entry that only leaves one record out by its id (#43730)', () => {
  const NOT_A: Entries = [{ field: 'id', operator: 'ne', value: 'a' }];

  it('alone: no filter button, and the record is not listed', async () => {
    const ds = makeDataSource();
    render(dialog(ds, { fieldsMeta: FIELDS, lookupFilters: NOT_A }));
    await expectRows(['Deal B', 'Deal C', 'Deal D']);
    expect(screen.queryByTestId('record-picker-filter-bar')).toBeNull();
  });

  it('beside another entry: the panel draws the other one only', async () => {
    const columns = await columnsFor({ lookupFilters: [...CLOSED_FROM, ...NOT_A] });
    expect(columns.map((c) => c.field)).toEqual(['close_date']);
  });

  it('beside a list of allowed ids: the control stays, without the record left out', async () => {
    const columns = await columnsFor({ lookupFilters: [{ field: 'id', operator: 'in', value: ['a', 'b'] }, ...NOT_A] });
    expect(columns.map((c) => [c.field, c.type, c.options?.map((o) => o.value)])).toEqual([['id', 'select', ['b']]]);
  });
});
