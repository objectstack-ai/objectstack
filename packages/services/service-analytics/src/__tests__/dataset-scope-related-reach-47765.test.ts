// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47765] When a rule on a related object, which only supplies the value of a
 * group, makes an answer partial (`dataset-row-restriction.ts`). The dogfood
 * file of the same number holds the real rules, the joined reads and the tool's
 * sentence; this one holds the cases a running server cannot reach at will: a
 * middleware that hides a related record though no read scope names the object,
 * and a strategy that does not say what it found.
 */

import { describe, expect, it } from 'vitest';
import type { AnalyticsStrategy, StrategyContext } from '@objectstack/spec/contracts';
import { AnalyticsService } from '../analytics-service.js';
import type { RowRestrictionRequest } from '../dataset-row-restriction.js';

const dataset = {
  name: 'claims',
  label: 'Claims',
  object: 'claim',
  include: ['person'],
  dimensions: [
    { name: 'department', label: 'Department', field: 'person.department', type: 'string' },
  ],
  measures: [{ name: 'amount', label: 'Amount', aggregate: 'sum', field: 'amount' }],
} as never;

const PEOPLE = [{ id: 'p1', department: 'sales' }, { id: 'p2', department: null }];

/** Ask for `selection` over claims filed under `keys`, where only {@link PEOPLE} can be read. */
async function restricted(
  keys: Array<string | null>,
  config: { scope?: Record<string, unknown>; gated?: string; strategy?: AnalyticsStrategy } = {},
  selection: Record<string, unknown> = { dimensions: ['department'] },
): Promise<boolean | undefined> {
  const service = new AnalyticsService({
    queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: !config.strategy, inMemory: false }),
    relationshipResolver: (_object: string, field: string) => (field === 'person' ? { targetObject: 'person' } : undefined),
    hasObjectMiddleware: (object: string) => object === (config.gated ?? 'person'),
    getReadScope: (object: string) => (object === 'person' ? config.scope : undefined),
    executeAggregate: async (object: string) => (object === 'person'
      ? PEOPLE.map((person) => ({ ...person, _c: 1 }))
      : keys.map((person) => ({ person, amount: 1 }))),
    ...(config.strategy ? { strategies: [config.strategy] } : {}),
  } as never);
  const rowRestriction: RowRestrictionRequest = {};
  await service.queryDataset(dataset, { measures: ['amount'], ...selection } as never, { userId: 'u1' } as never, { rowRestriction });
  return rowRestriction.restricted;
}

describe('[#47765] a rule on a related object that only names the groups', () => {
  it('leaves the answer whole when the read gave every related record, one without a value included', async () => {
    expect(await restricted(['p1', 'p2'])).toBe(false);
    expect(await restricted(['p1', 'p2'], { scope: { active: true } })).toBe(false);
  });

  it('makes it partial when a middleware hid one, though no read scope names the object', async () => {
    expect(await restricted(['p1', 'p3'])).toBe(true);
    // The hidden group is not on the page that came back.
    expect(await restricted(['p1', 'p3'], {}, { dimensions: ['department'], order: { department: 'desc' }, limit: 1 })).toBe(true);
  });

  it('a record with no related record hides nothing, but stands with the hidden ones under a read scope', async () => {
    expect(await restricted(['p1', null])).toBe(false);
    expect(await restricted(['p1', null], { scope: { active: true } })).toBe(true);
  });

  it('a middleware on the base object keeps it partial', async () => {
    expect(await restricted(['p1'], { gated: 'claim' })).toBe(true);
  });

  it('a strategy that does not say what it found keeps it partial', async () => {
    const silent: AnalyticsStrategy = {
      name: 'HostStrategy',
      priority: 1,
      canHandle: () => true,
      execute: async (_query: unknown, _ctx: StrategyContext) => ({ rows: [{ department: 'sales', amount: 1 }], fields: [] }),
      generateSql: async () => ({ sql: '', params: [] }),
    };
    expect(await restricted(['p1'], { strategy: silent })).toBe(true);
    // CONTROL: with no rule on the related object there is nothing to say.
    expect(await restricted(['p1'], { strategy: silent, gated: 'nothing' })).toBe(false);
  });
});
