// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48227] The reads behind the names `referenceNameVisible` serves. That the
 * engine serves them, and to whom, is measured against the real engine and
 * security plugin in the dogfood suite; here, what is asked and what is kept.
 */

import { describe, expect, it, vi } from 'vitest';
import { createDeclaredReferenceNameReader, MAX_POINT_READS, type DeclaredReferenceNameHost } from '../declared-reference-names.js';

const SCOPE = { organization_id: 'org_A' };
const CONTEXT = { userId: 'u1' } as never;
/** What `$expand` answers for each record: refused with a name, readable, or an id of no record. */
const EXPANDED: Record<string, unknown> = {
  c1: { id: 'w1', name: 'Zoe', readRefused: true },
  c2: { id: 'w2', name: 'Mia' },
  c3: 'w3',
};

function host(idType?: string, overrides: Partial<DeclaredReferenceNameHost> = {}) {
  const warn = vi.fn();
  const aggregate = vi.fn(async () => [{ worker: 'w1', carrier: 'c1' }, { worker: 'w2', carrier: 'c2' }, { worker: 'w3', carrier: 'c3' }]);
  const find = vi.fn(async (_object: string, query: any) => {
    const worker = JSON.stringify(query.where).match(/"worker":"w(\d)"/)?.[1];
    if (worker) return [{ id: `c${worker}` }];
    if (query.limit === 1) return [];
    return Object.entries(EXPANDED).map(([id, value]) => ({ id, worker: value }));
  });
  const read = createDeclaredReferenceNameReader({
    fieldsOf: () => ({ worker: { type: 'lookup' }, ...(idType ? { id: { type: idType } } : {}) }),
    assertScopeRunnable: () => {},
    aggregate,
    recordReader: () => find as never,
    logger: { warn },
    ...overrides,
  });
  return { ask: (ids: unknown[]) => read('cost', 'worker', 'person', ids, SCOPE, CONTEXT), aggregate, find, warn };
}

describe('createDeclaredReferenceNameReader', () => {
  it('names only what the engine marks as refused, keeps the id it leaves as it is, reading one record an id as the caller', async () => {
    const { ask, aggregate, find } = host();
    expect(await ask(['w1', 'w2', 'w3'])).toEqual(new Map([['w1', 'Zoe'], ['w3', 'w3']]));
    expect(aggregate.mock.calls).toEqual([['cost', {
      groupBy: ['worker'],
      aggregations: [{ field: 'id', method: 'min', alias: 'carrier' }],
      filter: { $and: [{ worker: { $in: ['w1', 'w2', 'w3'] } }, SCOPE] },
      context: CONTEXT,
    }]]);
    expect(find.mock.calls).toEqual([['cost', {
      where: { $and: [{ id: { $in: ['c1', 'c2', 'c3'] } }, SCOPE] },
      fields: ['id', 'worker'],
      expand: { worker: { object: 'person', fields: ['id'] } },
      limit: 3,
      context: CONTEXT,
    }]]);
  });

  it('an object that declares its id as text, which no aggregate compares, is read a record an id', async () => {
    const { ask, aggregate, find } = host('text');
    expect(await ask(['w1', 'w2', 'w3'])).toEqual(new Map([['w1', 'Zoe'], ['w3', 'w3']]));
    expect(aggregate).not.toHaveBeenCalled();
    expect(find).toHaveBeenCalledTimes(4);
    expect(find.mock.calls[0][1]).toEqual({ where: { $and: [{ worker: 'w1' }, SCOPE] }, fields: ['id'], limit: 1, context: CONTEXT });
  });

  it('such reads are bounded, and the bound is logged', async () => {
    const { ask, find, warn } = host('text');
    await ask(Array.from({ length: MAX_POINT_READS + 50 }, (_, i) => `x${i}`));
    expect(find).toHaveBeenCalledTimes(MAX_POINT_READS);
    expect(warn).toHaveBeenCalledOnce();
  });

  it('a refused read names nothing and says nothing; a failed one names nothing and is logged', async () => {
    const refused = host(undefined, { aggregate: async () => { throw Object.assign(new Error('no'), { status: 403 }); } });
    expect(await refused.ask(['w1'])).toEqual(new Map());
    expect(refused.warn).not.toHaveBeenCalled();
    const failed = host(undefined, { aggregate: async () => { throw new Error('the database is away'); } });
    expect(await failed.ask(['w1'])).toEqual(new Map());
    expect(failed.warn).toHaveBeenCalledOnce();
  });

  it('a host with no record read names nothing', async () => {
    const { ask, aggregate } = host(undefined, { recordReader: () => undefined });
    expect(await ask(['w1'])).toEqual(new Map());
    expect(aggregate).not.toHaveBeenCalled();
  });
});
