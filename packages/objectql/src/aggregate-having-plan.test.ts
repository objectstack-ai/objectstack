// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47176] Which `having` an ordered or cut aggregate's statement can apply
 * (`aggregate-having-plan.ts`), and what is handed to the driver for it. A
 * small evaluator of the handed condition stands in for the driver's SQL, so
 * every planned condition is held to the groups `applyHaving` keeps; what
 * `driver-sql` compiles from it is pinned in
 * `driver-sql/src/sql-driver-aggregate-having.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { planAggregateHaving, AGGREGATE_HAVING_VALUES_MAX, type AggregateGroupCondition } from './aggregate-having-plan.js';
import { applyHaving, type AggregatedColumnClass } from './having-filter.js';

const CLASSES = new Map<string, AggregatedColumnClass | undefined>([
  ['total', 'numeric'], ['least', 'numeric'], ['region', 'text'], ['last', 'date'], ['odd', undefined],
]);
const ROWS = [
  { region: 'north', total: 60, least: 10, last: '2026-02-05' },
  { region: 'south', total: 50, least: 0, last: '2026-02-07' },
  { region: 'west', total: 0, least: null, last: '2026-03-06' },
  { region: null, total: 20.5, least: -3, last: null },
];

/** The handed condition over a row, two-valued: no comparison holds of a column with no value. */
function holds(c: AggregateGroupCondition, row: any): boolean {
  switch (c.kind) {
    case 'and': return c.of.every((x) => holds(x, row));
    case 'or': return c.of.some((x) => holds(x, row));
    case 'not': return !holds(c.of, row);
    case 'empty': return row[c.column] === null;
    case 'in': return row[c.column] !== null && c.values.includes(row[c.column]);
    case 'compare': {
      const v = row[c.column];
      if (v === null) return false;
      return c.op === '=' ? v === c.value : c.op === '>' ? v > c.value : c.op === '>=' ? v >= c.value : c.op === '<' ? v < c.value : v <= c.value;
    }
  }
}

describe('[#47176] planAggregateHaving', () => {
  it.each([
    { total: 50 },
    { least: null },
    { total: null },
    { total: { $eq: 50 } },
    { least: { $eq: null } },
    { least: { $ne: 0 } },
    { least: { $ne: null } },
    { total: { $gt: 20.5 } },
    { total: { $gte: 20.5, $lt: 60 } },
    { least: { $lte: 0 } },
    { total: { $between: [20, 50] } },
    { least: { $between: [-3, 0] } },
    { least: { $in: [10] } },
    { least: { $in: [] } },
    { least: { $nin: [0, 10] } },
    { least: { $nin: [] } },
    { region: { $null: true } },
    { region: { $null: false } },
    { last: { $exists: true } },
    { last: { $exists: false } },
    { $or: [{ total: 60 }, { least: null }] },
    { $or: [] },
    { $and: [] },
    { $and: [{ total: { $gt: 0 } }, { region: { $null: false } }] },
    { $not: { least: { $gt: 0 } } },
    { $not: { $or: [{ total: { $lt: 30 } }, { least: { $between: [5, 15] } }] } },
    { $not: {} },
    { total: { $gt: 10 }, least: { $lt: 5 } },
  ] as any[])('%j keeps the groups the engine keeps', (having) => {
    const plan = planAggregateHaving(having, CLASSES);
    if (!('condition' in plan)) throw new Error(plan.reason);
    expect(ROWS.filter((r) => holds(plan.condition!, r))).toEqual(applyHaving(ROWS, having, CLASSES));
  });

  it.each([undefined, null, {}] as any[])('%j is no condition', (having) => {
    expect(planAggregateHaving(having, CLASSES)).toEqual({ condition: undefined });
  });

  it.each([
    [{ region: 'north' }, 'region'],
    [{ region: { $icontains: 'TH' } }, 'region'],
    [{ region: { $in: ['north'] } }, 'region'],
    [{ last: { $gte: '2026-01-01' } }, 'last'],
    [{ last: new Date(0) }, 'last'],
    [{ odd: { $gt: 1 } }, 'odd'],
    [{ total: { $gt: { $field: 'least' } } }, 'total'],
    [{ total: { $gt: null } }, 'total'],
    [{ total: { $between: [null, 5] } }, 'total'],
    [{ total: { $eq: true } }, 'total'],
    [{ total: { $gt: Infinity } }, 'total'],
    [{ total: { $in: [1, '2'] } }, 'total'],
    [{ total: { $in: [1, null] } }, 'total'],
    [{ total: { $gt: NaN } }, 'total'],
    [{ total: { $empty: true } }, 'total'],
    [{ total: {} }, 'total'],
    [{ total: [1] }, 'total'],
    [{ $and: [{ total: 1 }, { $not: { region: 'north' } }] }, 'region'],
    [{ total: { $in: Array.from({ length: AGGREGATE_HAVING_VALUES_MAX + 1 }, (_, i) => i) } }, String(AGGREGATE_HAVING_VALUES_MAX)],
  ] as any[])('%j is not handed down, and the reason names it', (having, named) => {
    const plan = planAggregateHaving(having, CLASSES);
    expect(plan).not.toHaveProperty('condition');
    expect((plan as { reason: string }).reason).toContain(named);
  });
});
