/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/** The pure half of an import with a fixed value (objectstack#42538). */
import { describe, it, expect } from 'vitest';
import type { ImportRowResult } from '@object-ui/types';
import {
  conflictingFixedCell, savedMappingSourceOf, toFileRows, withFixedValues, type ImportFixedValue,
} from './importFixedValues';
import type { SavedMapping, SavedMappingEntry } from './savedMapping';

const ACME: ImportFixedValue = { field: 'account', value: 'acc_1', label: 'Acme', accepts: ['ACC-0001'] };

describe('conflictingFixedCell', () => {
  it.each(['', '   ', 'acc_1', ' Acme ', 'ACC-0001'])('takes %j: blank, or the same record', (cell) => {
    expect(conflictingFixedCell(cell, ACME)).toBeUndefined();
  });

  it.each([['Globex', 'Globex'], [' acc_2 ', 'acc_2'], ['acme', 'acme']])('refuses %j, naming it', (cell, named) => {
    expect(conflictingFixedCell(cell, ACME)).toBe(named);
  });
});

describe('savedMappingSourceOf', () => {
  const mapping = (...fieldMapping: SavedMappingEntry[]): SavedMapping => ({ name: 'm', targetObject: 'contact', fieldMapping });

  it.each([undefined, 'none', 'lookup', 'trim'])('reads the header of a plain column (transform %s)', (transform) => {
    expect(savedMappingSourceOf(mapping({ source: 'Company', target: 'account', transform }), 'account')).toBe('Company');
  });

  it.each<[string, SavedMappingEntry[]]>([
    ['never targets the field', [{ source: 'Name', target: 'name' }]],
    ['computes it', [{ source: 'Company', target: 'account', transform: 'constant', params: { value: 'x' } }]],
    ['maps its values', [{ source: 'Company', target: 'account', transform: 'map', params: { valueMap: {} } }]],
    ['joins several columns into it', [{ source: ['A', 'B'], target: 'account', transform: 'join' }]],
    ['reads the same header for another field too', [
      { source: 'Company', target: 'account' }, { source: 'Company', target: 'billing_name' },
    ]],
    ['writes it twice', [{ source: 'Company', target: 'account' }, { source: 'Firm', target: 'account' }]],
  ])('answers none for a mapping that %s', (_why, entries) => {
    expect(savedMappingSourceOf(mapping(...entries), 'account')).toBeUndefined();
  });
});

describe('the request rows and the answer', () => {
  it('leaves the refused rows out and writes the fixed cell over what the file held', () => {
    expect(withFixedValues(
      [{ name: 'A', account: 'Acme' }, { name: 'B', account: 'Globex' }, { name: 'C' }] as Array<Record<string, string>>,
      [0, 2],
      { account: 'acc_1' },
    )).toEqual([{ name: 'A', account: 'acc_1' }, { name: 'C', account: 'acc_1' }]);
  });

  it('puts the row results back on the file row numbers, a request-level one kept', () => {
    const results: ImportRowResult[] = [
      { row: 0, ok: false, action: 'failed', error: 'request' },
      { row: 1, ok: true, action: 'created' },
      { row: 2, ok: true, action: 'created' },
    ];
    expect(toFileRows(results, [1, 4]).map((r) => r.row)).toEqual([0, 2, 5]);
  });

  it('renumbers the row list inside a duplicate-key sentence', () => {
    const error = 'Rows 1, 3 of this import have the same match key (Email)';
    const duplicate = (row: number): ImportRowResult => ({ row, ok: false, action: 'failed', code: 'DUPLICATE_MATCH_KEY', error });
    const [first, , third] = toFileRows([duplicate(3), { row: 2, ok: true, action: 'created' }, duplicate(1)], [0, 2, 3]);
    expect(first).toMatchObject({ row: 4, error: 'Rows 1, 4 of this import have the same match key (Email)' });
    expect(third).toMatchObject({ row: 1, error: first.error });
  });
});
