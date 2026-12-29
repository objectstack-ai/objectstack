/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A value typed in the picker's filter panel NARROWS the author's limit.
 *
 * The panel's condition was spread over `lookupFilters` by column, so typing a
 * value dropped the limit on that column and offered records outside it. The
 * panel also drew one input per entry, so a from/to range showed it twice.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ValueDataSource, convertFiltersToAST } from '@object-ui/core';
import { isFilterAST, parseFilterAST } from '@objectstack/spec/data';
import { RecordPickerDialog } from './RecordPickerDialog';
import type { RecordPickerDialogProps, RecordPickerFilterBarProps } from './RecordPickerDialog';

type Entries = NonNullable<RecordPickerDialogProps['lookupFilters']>;

const FROM = { field: 'amount', operator: 'gte', value: 10 } as const;
const TO = { field: 'amount', operator: 'lte', value: 20 } as const;
const ROWS = [5, 10, 15, 20, 50].map((amount) => ({ id: `r${amount}`, name: `Amount ${amount}`, amount }));

/** A data source that evaluates the filter it is given, with its `find` observed. */
function makeDataSource(items: Record<string, unknown>[] = ROWS) {
  const ds = new ValueDataSource({ items });
  return Object.assign(ds, { find: vi.fn(ds.find.bind(ds)) });
}

const lastQuery = (ds: ReturnType<typeof makeDataSource>) => ds.find.mock.calls.at(-1)?.[1];
const lastFilter = (ds: ReturnType<typeof makeDataSource>) => lastQuery(ds)?.$filter;

async function openPicker(ds: ReturnType<typeof makeDataSource>, props: Partial<RecordPickerDialogProps>) {
  render(
    <RecordPickerDialog
      open
      onOpenChange={vi.fn()}
      onSelect={vi.fn()}
      objectName="opportunity"
      dataSource={ds as any}
      {...props}
    />,
  );
  await waitFor(() => expect(ds.find).toHaveBeenCalled());
  fireEvent.click(within(await screen.findByTestId('record-picker-filter-bar')).getByRole('button'));
  return screen.findByTestId('record-picker-filter-panel');
}

const type = (panel: HTMLElement, value: string) =>
  fireEvent.change(panel.querySelector('input')!, { target: { value } });

/** The names in the table, once it shows exactly `names`. */
const expectRows = (names: string[]) =>
  waitFor(() => expect(screen.queryAllByText(/^Amount \d+$/).map((n) => n.textContent)).toEqual(names));

describe('a typed value narrows the limit on its column', () => {
  const cases: { limit: string; lookupFilters: Entries; held: unknown; all: string[]; outside: string }[] = [
    {
      limit: 'one entry',
      lookupFilters: [FROM],
      held: { $gte: 10 },
      all: ['Amount 10', 'Amount 15', 'Amount 20', 'Amount 50'],
      outside: '5',
    },
    {
      limit: 'a range',
      lookupFilters: [FROM, TO],
      held: { $gte: 10, $lte: 20 },
      all: ['Amount 10', 'Amount 15', 'Amount 20'],
      outside: '50',
    },
  ];

  it.each(cases)('$limit: inside it finds the record, outside it finds none, cleared it lists the limit', async ({
    lookupFilters, held, all, outside,
  }) => {
    const ds = makeDataSource();
    const panel = await openPicker(ds, { lookupFilters });
    await expectRows(all);

    type(panel, '15');
    await expectRows(['Amount 15']);
    expect(lastFilter(ds)).toEqual({ amount: held, $and: [{ amount: 15 }] });

    type(panel, outside);
    await expectRows([]);
    expect(lastFilter(ds)).toEqual({ amount: held, $and: [{ amount: Number(outside) }] });

    type(panel, '');
    await expectRows(all);
    expect(lastFilter(ds)).toEqual({ amount: held });
  });

  it('is lowered to a filter the server accepts, with every condition in it', async () => {
    const ds = makeDataSource();
    const panel = await openPicker(ds, { lookupFilters: [FROM, TO] });
    type(panel, '15');
    await expectRows(['Amount 15']);
    const wire = convertFiltersToAST(lastFilter(ds) as Record<string, unknown>);
    expect(isFilterAST(wire)).toBe(true);
    expect(parseFilterAST(wire as never)).toEqual({
      $and: [{ amount: { $gte: 10 } }, { amount: { $lte: 20 } }, { amount: 15 }],
    });
  });

  it('joins the $and members lookupFilters already has', async () => {
    const ds = makeDataSource();
    const panel = await openPicker(ds, {
      lookupFilters: [
        { field: 'name', operator: 'contains', value: 'Amount' },
        { field: 'name', operator: 'contains', value: '0' },
      ],
    });
    type(panel, '1');
    await expectRows(['Amount 10']);
    expect(lastFilter(ds)).toEqual({
      name: { $contains: 'Amount' },
      $and: [{ name: { $contains: '0' } }, { name: { $contains: '1' } }],
    });
  });

  it('narrows beside a rule-array baseFilter too', async () => {
    const ds = makeDataSource();
    const panel = await openPicker(ds, {
      lookupFilters: [FROM, TO],
      baseFilter: [{ field: 'name', operator: 'contains', value: 'Amount' }],
    });
    type(panel, '15');
    await expectRows(['Amount 15']);
    type(panel, '50');
    await expectRows([]);
  });

  it('keeps a typed value on a column without a limit under that column', async () => {
    const ds = makeDataSource();
    const panel = await openPicker(ds, {
      lookupFilters: [TO],
      filterColumns: [{ field: 'name', type: 'text' }],
    });
    type(panel, '0');
    await expectRows(['Amount 10', 'Amount 20']);
    expect(lastFilter(ds)).toEqual({ amount: { $lte: 20 }, name: { $contains: '0' } });
  });

  it('a cascaded value still replaces both the limit and the typed value on its column', async () => {
    const ds = makeDataSource();
    const panel = await openPicker(ds, { lookupFilters: [FROM, TO], baseFilter: { amount: 5 } });
    type(panel, '15');
    await act(async () => {});
    await expectRows(['Amount 5']);
    expect(lastFilter(ds)).toEqual({ amount: 5 });
  });

  it('search and paging carry the narrowed filter, and the count is its count', async () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, name: `Amount ${i}`, amount: i }));
    const ds = makeDataSource(items);
    const panel = await openPicker(ds, {
      pageSize: 2,
      lookupFilters: [{ field: 'name', operator: 'contains', value: '1' }],
    });
    type(panel, '2'); // 12 and 21
    const narrowed = { name: { $contains: '1' }, $and: [{ name: { $contains: '2' } }] };
    await expectRows(['Amount 12', 'Amount 21']);
    expect((await ds.find.mock.results.at(-1)!.value).total).toBe(2);

    type(panel, 'Amount'); // 0-29 with a 1 in them: 12 records, six pages
    const wide = { name: { $contains: '1' }, $and: [{ name: { $contains: 'Amount' } }] };
    await expectRows(['Amount 1', 'Amount 10']);
    expect((await ds.find.mock.results.at(-1)!.value).total).toBe(12);
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    await expectRows(['Amount 11', 'Amount 12']);
    expect(lastQuery(ds)).toMatchObject({ $skip: 2, $filter: wide });

    type(panel, '2');
    await expectRows(['Amount 12', 'Amount 21']);
    fireEvent.change(screen.getByTestId('record-picker-search'), { target: { value: '21' } });
    await expectRows(['Amount 21']);
    expect(lastQuery(ds)).toMatchObject({ $search: '21', $skip: 0, $filter: narrowed });
  });
});

describe('one column has one filter control', () => {
  it('draws one input for a range, with no duplicate-key warning', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const panel = await openPicker(makeDataSource(), { lookupFilters: [FROM, TO] });
      expect(panel.querySelectorAll('input[type="number"]')).toHaveLength(1);
      expect(consoleError.mock.calls.filter(([message]) => String(message).includes('same key'))).toEqual([]);
    } finally {
      consoleError.mockRestore();
    }
  });

  /** The filter columns the panel is given for these entries. */
  async function columnsFor(props: Partial<RecordPickerDialogProps>) {
    const renderFilterBar = vi.fn((_: RecordPickerFilterBarProps) => null);
    const ds = makeDataSource();
    render(
      <RecordPickerDialog
        open
        onOpenChange={vi.fn()}
        onSelect={vi.fn()}
        objectName="opportunity"
        dataSource={ds as any}
        renderFilterBar={renderFilterBar}
        {...props}
      />,
    );
    await waitFor(() => expect(renderFilterBar).toHaveBeenCalled());
    return renderFilterBar.mock.lastCall![0].filterColumns;
  }

  it('an `in` list gives the control its options, wherever it stands among the entries', async () => {
    const columns = await columnsFor({
      lookupFilters: [
        { field: 'stage', operator: 'ne', value: 'lost' },
        FROM,
        { field: 'stage', operator: 'in', value: ['open', 'won'] },
        TO,
      ],
    });
    expect(columns.map(({ field, type: control }) => [field, control])).toEqual([
      ['stage', 'select'],
      ['amount', 'number'],
    ]);
    expect(columns[0].options?.map((o) => o.value)).toEqual(['open', 'won']);
  });

  it('a `notIn` list offers the schema options, not the values it leaves out', async () => {
    const columns = await columnsFor({
      lookupFilters: [{ field: 'stage', operator: 'notIn', value: ['lost'] }],
      fieldsMeta: {
        stage: { type: 'select', options: [{ label: 'Open', value: 'open' }, { label: 'Won', value: 'won' }] },
      },
    });
    expect(columns[0].options?.map((o) => o.value)).toEqual(['open', 'won']);
  });
});
