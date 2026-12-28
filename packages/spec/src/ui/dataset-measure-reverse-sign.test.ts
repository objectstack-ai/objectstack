// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46445] `DatasetMeasureSchema.reverseSign`: a sum answered with the opposite
 * sign. Only a sum over a field takes it; anything else is refused when the
 * dataset is parsed.
 */

import { describe, expect, it } from 'vitest';
import { DatasetMeasureSchema } from './dataset.zod';

const parse = (measure: Record<string, unknown>) => DatasetMeasureSchema.safeParse({ name: 'sold_qty', ...measure });

describe('DatasetMeasureSchema.reverseSign', () => {
  it('goes with a sum, beside its own filter and a balance', () => {
    const sum = { aggregate: 'sum', field: 'qty', reverseSign: true };
    expect(parse(sum).data?.reverseSign).toBe(true);
    expect(parse({ ...sum, filter: { reason: 'sale' }, balance: { at: 'end' } }).success).toBe(true);
  });

  it('absent stays absent, and false is a plain sum', () => {
    expect(parse({ aggregate: 'sum', field: 'qty' }).data).not.toHaveProperty('reverseSign');
    for (const measure of [{ aggregate: 'sum', field: 'qty' }, { aggregate: 'count' }, { derived: { op: 'sum', of: ['opening', 'moved'] } }]) {
      expect(parse({ ...measure, reverseSign: false }).success).toBe(true);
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
    const parsed = parse({ ...measure, reverseSign: true });
    expect(parsed.error?.issues.map((i) => i.path)).toEqual([['reverseSign']]);
    expect(parsed.error?.issues[0].message).toContain("`aggregate: 'sum'`");
  });

  // The remedy must turn the number the author asked for. Two turned operands
  // leave a ratio or a product with the sign it had.
  it.each([
    ['sum', 'EVERY'],
    ['difference', 'EVERY'],
    ['ratio', 'ONE'],
    ['product', 'ONE'],
  ])('tells a derived %s which of its measures to turn', (op, which) => {
    const message = parse({ derived: { op, of: ['opening', 'moved'] }, reverseSign: true }).error?.issues[0].message;
    expect(message).toContain('Delete it here');
    expect(message).toMatch(new RegExp(`A ${op} changes its sign when ${which} `));
  });

  it('does not send a duration that is a sum already to a sum', () => {
    const message = parse({ aggregate: 'sum', duration: { from: 'a', to: 'b', unit: 'days' }, reverseSign: true }).error?.issues[0].message;
    expect(message).toContain('Delete it');
    expect(message).not.toContain('make the measure');
  });

  it('points the words of other tools at the key', () => {
    for (const key of ['negate', 'negated', 'oppositeSign', 'showOppositeSign']) {
      expect(parse({ aggregate: 'sum', field: 'qty', [key]: true }).error?.issues[0].message).toContain('`reverseSign`');
    }
  });
});
