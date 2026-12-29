/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `resolveCreateDefaults` walks the fields as `ObjectQL.applyFieldDefaults`
 * does (objectstack#44589): once, in declared order, over the payload.
 */
import { describe, it, expect } from 'vitest';
import { expressionDefaultFields, resolveCreateDefaults } from '../expressionDefaults';

const cel = (source: string) => ({ dialect: 'cel', source });
const NOW = new Date('2026-12-24T12:00:00.000Z');
const FACTS = { now: NOW, timeZone: 'UTC', currentUserId: 'u1', scope: { current_user: { id: 'u1', positions: [] } } };
const resolve = (fields: Record<string, any>, payload: Record<string, unknown> = {}, facts = {}) =>
  resolveCreateDefaults({ name: 'quote', fields }, payload, { ...FACTS, ...facts });

const MONTH_END = "addDays(addMonths(addDays(record.quote_date, -date(record.quote_date).getDayOfMonth()), record.period == 'quarterly' ? 3 : 1), -1)";
const QUOTE = {
  period: { type: 'select', options: [{ value: 'monthly', default: true }, { value: 'quarterly' }] },
  quote_date: { type: 'date', defaultValue: cel('today()') },
  valid_until: { type: 'date', defaultValue: cel('addDays(record.quote_date, 30)') },
  reminder: { type: 'date', defaultValue: cel('addDays(record.valid_until, -7)') },
};

describe('resolveCreateDefaults', () => {
  it('settles a chain in one pass, each default over the ones before it', () => {
    expect(resolve(QUOTE)).toEqual({ quote_date: '2026-12-24', valid_until: '2027-01-23', reminder: '2027-01-16' });
    expect(resolve(QUOTE, { quote_date: '2026-01-01' })).toEqual({ valid_until: '2026-01-31', reminder: '2026-01-24' });
  });

  it('reads a static default, a marked option and the acting user the payload leaves out', () => {
    expect(
      resolve({
        rate: { type: 'number', defaultValue: 5 },
        period: QUOTE.period,
        seller: { type: 'user', defaultValue: 'current_user' },
        code: { type: 'text', defaultValue: cel("record.period + '/' + record.seller") },
        twice: { type: 'number', defaultValue: cel('record.rate * 2') },
      }, { rate: null }),
    ).toEqual({ code: 'monthly/u1', twice: 10 });
  });

  it('answers nothing for a default that reads a field declared after it, as the server stores nothing', () => {
    expect(resolve({ a: { type: 'date', defaultValue: cel('addDays(record.b, 1)') }, b: { type: 'date', defaultValue: cel('today()') } })).toEqual({ b: '2026-12-24' });
  });

  it('two defaults that read each other answer nothing', () => {
    expect(resolve({ a: { type: 'number', defaultValue: cel('record.b + 1') }, b: { type: 'number', defaultValue: cel('record.a + 1') } })).toEqual({});
  });

  it('never answers the NOW() token, nor a default that reads one', () => {
    expect(
      resolve({
        at: { type: 'datetime', defaultValue: 'NOW()' },
        day: { type: 'date', defaultValue: 'NOW()' },
        later: { type: 'datetime', defaultValue: cel('addDays(record.at, 1)') },
      }),
    ).toEqual({});
  });

  it('never answers a column the server stamps, nor a default that reads one, whatever the form holds', () => {
    const fields = {
      owner_id: { type: 'lookup', defaultValue: cel('os.user.id') },
      org: { type: 'text', system: true },
      a: { type: 'text', defaultValue: cel('record.owner_id') },
      b: { type: 'text', defaultValue: cel('record.org') },
      c: { type: 'text', defaultValue: cel("has(record.not_declared) ? 'x' : 'y'") },
    };
    expect(resolve(fields, { owner_id: 'u9', org: 'o1' })).toEqual({});
    expect(expressionDefaultFields({ fields })).toEqual(['a', 'b', 'c']);
  });

  it("the issue's quote: a quarter moves the month end two months on", () => {
    const fields = { ...QUOTE, valid_until: { type: 'date', defaultValue: cel(MONTH_END) } };
    expect(resolve(fields).valid_until).toBe('2026-12-31');
    expect(resolve(fields, { period: 'quarterly' }).valid_until).toBe('2027-02-28');
  });
});
