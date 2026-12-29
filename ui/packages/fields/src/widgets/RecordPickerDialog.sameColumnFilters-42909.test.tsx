/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Two `lookupFilters` entries on ONE column both reach the query.
 *
 * `lookupFilters` is a list of entries that all apply. The record form keyed
 * each plain entry by its column, so the second replaced the first and a
 * from/to range filtered by one bound.
 */

import { render, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { convertFiltersToAST } from '@object-ui/core';
import { PeoplePicker } from './PeoplePicker';
import { RecordPickerDialog, lookupFiltersToRecord } from './RecordPickerDialog';

type Entries = Parameters<typeof lookupFiltersToRecord>[0];

const FROM = { field: 'close_date', operator: 'gte', value: '2026-01-01' } as const;
const TO = { field: 'close_date', operator: 'lte', value: '2026-12-31' } as const;

function makeDataSource() {
  return { find: vi.fn(async () => ({ data: [{ id: 'r1', name: 'One' }], total: 1 })) } as any;
}

/** The `$filter` of the most recent query. */
function lastFilter(ds: any) {
  return ds.find.mock.calls.at(-1)[1]?.$filter;
}

describe('lookupFiltersToRecord — several entries on one column', () => {
  it('keeps both bounds of a from/to range', () => {
    expect(lookupFiltersToRecord([FROM, TO])).toEqual({
      close_date: { $gte: '2026-01-01', $lte: '2026-12-31' },
    });
  });

  it('keeps two entries with the same operator, the second as a member of $and', () => {
    expect(
      lookupFiltersToRecord([
        { field: 'name', operator: 'contains', value: 'north' },
        { field: 'name', operator: 'contains', value: 'east' },
      ]),
    ).toEqual({ name: { $contains: 'north' }, $and: [{ name: { $contains: 'east' } }] });
    expect(
      lookupFiltersToRecord([
        { field: 'stage', operator: 'eq', value: 'open' },
        { field: 'stage', operator: 'eq', value: 'won' },
      ]),
    ).toEqual({ stage: 'open', $and: [{ stage: 'won' }] });
  });

  it('keeps an eq beside a range, whichever comes first', () => {
    const eq = { field: 'close_date', operator: 'eq', value: '2026-06-30' } as const;
    const all = { close_date: { $eq: '2026-06-30', $gte: '2026-01-01', $lte: '2026-12-31' } };
    expect(lookupFiltersToRecord([eq, FROM, TO])).toEqual(all);
    expect(lookupFiltersToRecord([FROM, TO, eq])).toEqual(all);
  });

  it('keeps an eq null beside another entry in its own shape', () => {
    const isNull = { field: 'owner', operator: 'eq', value: null } as const;
    const ne = { field: 'owner', operator: 'ne', value: 'u1' } as const;
    expect(lookupFiltersToRecord([isNull, ne])).toEqual({ owner: null, $and: [{ owner: { $ne: 'u1' } }] });
    expect(lookupFiltersToRecord([ne, isNull])).toEqual({ owner: { $ne: 'u1' }, $and: [{ owner: null }] });
  });

  it('every ordered pair of the nine operators reaches the lowered query as two conditions', () => {
    const comparands = {
      eq: 1, ne: 2, gt: 3, lt: 4, gte: 5, lte: 6, contains: '7', in: [8], notIn: [9],
    } as const;
    const operators = Object.keys(comparands) as (keyof typeof comparands)[];
    const alone = (entry: Entries[number]) => convertFiltersToAST(lookupFiltersToRecord([entry]));
    for (const first of operators) {
      for (const second of operators) {
        const pair: Entries = [first, second].map((operator) => ({
          field: 'amount',
          operator,
          value: comparands[operator],
        }));
        // The same operator twice: the second entry is lowered from the `$and` group.
        const last = first === second ? ['and', alone(pair[1])] : alone(pair[1]);
        expect(convertFiltersToAST(lookupFiltersToRecord(pair)), `${first} + ${second}`).toEqual([
          'and',
          alone(pair[0]),
          last,
        ]);
      }
    }
  });

  it('puts $and members of both kinds in one list', () => {
    expect(
      lookupFiltersToRecord([
        { field: 'valid_to', operator: 'gte', value: 'a', orEmpty: true },
        { field: 'stage', operator: 'ne', value: 'won' },
        { field: 'stage', operator: 'ne', value: 'lost' },
      ]),
    ).toEqual({
      stage: { $ne: 'won' },
      $and: [
        { $or: [{ valid_to: { $gte: 'a' } }, { valid_to: { $null: true } }] },
        { stage: { $ne: 'lost' } },
      ],
    });
  });

  it('leaves one entry per column in the shape it had, orEmpty included', () => {
    const record = lookupFiltersToRecord([
      { field: 'stage', operator: 'eq', value: 'open' },
      { field: 'amount', operator: 'gte', value: 10 },
      { field: 'region', operator: 'in', value: ['a', 'b'] },
      { field: 'amount', operator: 'lte', value: 90, orEmpty: true },
    ]);
    expect(JSON.stringify(record)).toBe(
      '{"stage":"open","amount":{"$gte":10},"region":{"$in":["a","b"]},'
      + '"$and":[{"$or":[{"amount":{"$lte":90}},{"amount":{"$null":true}}]}]}',
    );
  });
});

describe('the pickers send every entry on one column', () => {
  const props = { open: true, onOpenChange: vi.fn(), objectName: 'opportunity', onSelect: vi.fn() };

  it('RecordPickerDialog requests both bounds of a range', async () => {
    const ds = makeDataSource();
    render(<RecordPickerDialog {...props} dataSource={ds} lookupFilters={[FROM, TO]} />);
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    expect(lastFilter(ds)).toEqual({ close_date: { $gte: '2026-01-01', $lte: '2026-12-31' } });
  });

  it('PeoplePicker requests both bounds of a range', async () => {
    const ds = makeDataSource();
    render(<PeoplePicker {...props} dataSource={ds} lookupFilters={[FROM, TO]} />);
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    expect(lastFilter(ds)).toEqual({ close_date: { $gte: '2026-01-01', $lte: '2026-12-31' } });
  });

  it('a record baseFilter still replaces every merged entry on its column', async () => {
    const ds = makeDataSource();
    render(
      <RecordPickerDialog
        {...props}
        dataSource={ds}
        lookupFilters={[
          { field: 'account', operator: 'ne', value: 'x' },
          { field: 'account', operator: 'eq', value: 'stale' },
        ]}
        baseFilter={{ account: 'a1' }}
      />,
    );
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    expect(lastFilter(ds)).toEqual({ account: 'a1' });
  });

  it('a record baseFilter with its own $and does not drop the $and members of lookupFilters', async () => {
    const ds = makeDataSource();
    render(
      <RecordPickerDialog
        {...props}
        dataSource={ds}
        lookupFilters={[
          { field: 'stage', operator: 'ne', value: 'won' },
          { field: 'stage', operator: 'ne', value: 'lost' },
        ]}
        baseFilter={{ $and: [{ region: 'emea' }] }}
      />,
    );
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    expect(lastFilter(ds)).toEqual({
      stage: { $ne: 'won' },
      $and: [{ stage: { $ne: 'lost' } }, { region: 'emea' }],
    });
  });
});
