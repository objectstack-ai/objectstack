/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The form's reading of a blank is the insert's (objectstack#44589), compared
 * with the server's rule itself over every field type.
 */
import { describe, it, expect } from 'vitest';
import { FIELD_TYPES } from '@objectstack/spec/browser-safe';
// The server's rule, read from its source: the console has no dependency on this server package.
import { blankAsNullColumns, blankStorageForm } from '../../../../../packages/core/src/utils/blank-storage-form';
import { isStoredAsNull } from '../insertBlanks';
import { resolveCreateDefaults } from '../expressionDefaults';

const cel = (source: string) => ({ dialect: 'cel', source });

describe('isStoredAsNull', () => {
  it('answers as the insert does for every field type, flag and blank', () => {
    const flags = [{}, { required: true }, { multiple: true }, { unique: true }, { unique: 'organization' }, { unique: 'company' }, { readonly: true }, { multiple: true, readonly: true }];
    const differing: string[] = [];
    let judged = 0;
    for (const type of FIELD_TYPES) {
      for (const flag of flags) {
        for (const indexes of [undefined, [{ fields: ['f'], unique: true }]]) {
          const schema = { fields: { f: { type, ...flag } }, indexes };
          const reach = blankAsNullColumns(schema as Parameters<typeof blankAsNullColumns>[0]).get('f');
          for (const value of ['', '  ', [], 'x', 0, false, ['x'], null, undefined]) {
            judged += 1;
            if (isStoredAsNull('f', value, schema) !== (blankStorageForm(value, reach) === null)) {
              differing.push(JSON.stringify({ type, flag, indexes, value }));
            }
          }
        }
      }
    }
    expect(differing).toEqual([]);
    expect(judged).toBeGreaterThan(1000);
  });
});

describe('a default that asks whether another field is empty', () => {
  const schema = {
    name: 'plan',
    fields: {
      end_date: { type: 'date' },
      note: { type: 'text' },
      start_time: { type: 'time', defaultValue: '09:00' },
      days: { type: 'number', defaultValue: cel('record.end_date == null ? 30 : 0') },
      label: { type: 'text', defaultValue: cel("record.note == null ? 'none' : 'some'") },
      slot: { type: 'text', defaultValue: cel("'at ' + record.start_time") },
    },
  };
  const answers = (payload: Record<string, unknown>) => resolveCreateDefaults(schema, payload, { timeZone: 'UTC' });

  it('reads a cleared date as empty, and a cleared time as its own default', () => {
    expect(answers({ end_date: '2026-12-31' })).toMatchObject({ days: 0 });
    expect(answers({ end_date: '' })).toMatchObject({ days: 30 });
    expect(answers({ start_time: '' })).toMatchObject({ slot: 'at 09:00' });
  });

  it('reads a field nobody touched as the missing key the insert gets, not as null', () => {
    const asking = (source: string) => ({
      name: 'plan',
      fields: { end_date: { type: 'date' }, days: { type: 'number', defaultValue: cel(source) } },
    });
    const has = asking('has(record.end_date) ? 0 : 30');
    expect(resolveCreateDefaults(has, { end_date: undefined }, {})).toEqual({ days: 30 });
    expect(resolveCreateDefaults(has, { end_date: null }, {})).toEqual({ days: 0 });
    // A plain read of a missing key faults on the server, which then stores nothing.
    expect(resolveCreateDefaults(asking('record.end_date == null ? 30 : 0'), { end_date: undefined }, {})).toEqual({});
  });

  it('keeps a cleared text as the empty text the insert stores', () => {
    expect(answers({ note: '' })).toMatchObject({ label: 'some' });
  });
});
