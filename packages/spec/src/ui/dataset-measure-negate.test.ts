// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46445] `DatasetMeasureSchema.negate`: a sum answered with the opposite
 * sign. Only a sum over a field takes it; anything else is refused when the
 * dataset is parsed.
 */

import { describe, expect, it } from 'vitest';
import { DatasetMeasureSchema } from './dataset.zod';

const parse = (measure: Record<string, unknown>) => DatasetMeasureSchema.safeParse({ name: 'sold_qty', ...measure });

describe('DatasetMeasureSchema.negate', () => {
  it('goes with a sum, beside its own filter and a balance', () => {
    const sum = { aggregate: 'sum', field: 'qty', negate: true };
    expect(parse(sum).data?.negate).toBe(true);
    expect(parse({ ...sum, filter: { reason: 'sale' }, balance: { at: 'end' } }).success).toBe(true);
  });

  it('absent stays absent, and false is a plain sum', () => {
    expect(parse({ aggregate: 'sum', field: 'qty' }).data).not.toHaveProperty('negate');
    for (const measure of [{ aggregate: 'sum', field: 'qty' }, { aggregate: 'count' }, { derived: { op: 'sum', of: ['opening', 'moved'] } }]) {
      expect(parse({ ...measure, negate: false }).success).toBe(true);
    }
  });

  it.each([
    ['a count', { aggregate: 'count' }],
    ['a distinct count', { aggregate: 'count_distinct', field: 'qty' }],
    ['an average', { aggregate: 'avg', field: 'qty' }],
    ['a minimum', { aggregate: 'min', field: 'qty' }],
    ['a derived measure', { derived: { op: 'sum', of: ['opening', 'moved'] } }],
    ['a duration', { aggregate: 'sum', duration: { from: 'a', to: 'b', unit: 'days' } }],
  ])('refuses %s', (_name, measure) => {
    const parsed = parse({ ...measure, negate: true });
    expect(parsed.error?.issues.map((i) => i.path)).toEqual([['negate']]);
    expect(parsed.error?.issues[0].message).toContain("`aggregate: 'sum'`");
  });

  it('sends a derived measure to the sums it names', () => {
    expect(parse({ derived: { op: 'sum', of: ['opening', 'moved'] }, negate: true }).error?.issues[0].message).toContain('the sums it names');
  });

  it('points the words of other tools at the key', () => {
    for (const key of ['negated', 'negative', 'invert', 'reverseSign', 'oppositeSign', 'showOppositeSign']) {
      expect(parse({ aggregate: 'sum', field: 'qty', [key]: true }).error?.issues[0].message).toContain('`negate`');
    }
  });
});
