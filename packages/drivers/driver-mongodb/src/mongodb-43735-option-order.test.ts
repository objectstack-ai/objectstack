// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43735] `find` orders a field by its declared option codes when the engine
 * hands them down (`mongodb-option-order.ts`): ascending is the declared order,
 * descending its reverse, a value no option lists comes after every listed one
 * in both directions, and no value after those.
 *
 * Which reads become a pipeline, and its stages, are asserted without a server;
 * the order itself against a real one, which is opt-in (`test-mongod.ts`).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import type { DriverQuery } from '@objectstack/spec/contracts';
import { MongoDBDriver } from './mongodb-driver.js';
import { OPTION_ORDER_DIRECTIVE, optionOrderPipeline } from './mongodb-option-order.js';
import { createTestMongod } from './test-mongod.js';

type OrderBy = NonNullable<DriverQuery['orderBy']>;

const CODES = new Map([['priority', ['low', 'normal', 'high']], ['stage', ['b', 'a']]]);
const declared = (query: DriverQuery): DriverQuery => ({ ...query, [OPTION_ORDER_DIRECTIVE]: CODES }) as DriverQuery;
const by = (order: 'asc' | 'desc'): OrderBy => [{ field: 'priority', order }];

describe('[#43735] which read becomes a pipeline', () => {
  const options = { sort: { priority: 1, id: 1 }, skip: 4, limit: 2, projection: { _id: 0 } } as const;

  it('none without the codes, or when the sort names no field that has them', () => {
    expect(optionOrderPipeline({}, {}, options)).toBeUndefined();
    expect(optionOrderPipeline(declared({}), {}, { ...options, sort: { name: 1 } })).toBeUndefined();
    expect(optionOrderPipeline(declared({}), {}, { projection: { _id: 0 } })).toBeUndefined();
  });

  it('matches first, sorts by the rank then the stored value, pages, and drops the rank', () => {
    const stages = optionOrderPipeline(declared({}), { day: 1 }, options)!;
    expect(stages.map((stage) => Object.keys(stage)[0])).toEqual(
      ['$match', '$addFields', '$sort', '$skip', '$limit', '$unset', '$project'],
    );
    expect(stages[0]).toEqual({ $match: { day: 1 } });
    expect(Object.entries(stages[2]!.$sort)).toEqual([['__os_option_rank_0', 1], ['priority', 1], ['id', 1]]);
    expect(stages[5]).toEqual({ $unset: ['__os_option_rank_0'] });
  });
});

const sharedMongod: MongoMemoryServer | undefined = await createTestMongod('declared option order');

describe.skipIf(!sharedMongod)('[#43735] an option field sorts in its declared order, real MongoDB', () => {
  const PRIORITIES = ['high', 'low', 'normal', null, 'archived', 'high', 'low', 'zz_old', undefined];
  const ROWS = PRIORITIES.map((priority, i) => ({
    id: `t${i + 1}`, day: Math.floor(i / 3), stage: i % 2 ? 'a' : 'b', ...(priority === undefined ? {} : { priority }),
  }));
  const ASCENDING = ['t2', 't7', 't3', 't1', 't6', 't5', 't8', 't4', 't9'];
  const DESCENDING = ['t6', 't1', 't3', 't7', 't2', 't8', 't5', 't9', 't4'];
  let driver: MongoDBDriver;
  const ids = async (query: DriverQuery) => (await driver.find('ticket', query)).map((row) => row.id);

  beforeAll(async () => {
    driver = new MongoDBDriver({ url: (sharedMongod as MongoMemoryServer).getUri(), database: 'option_order' });
    await driver.connect();
    for (const row of ROWS) await driver.create('ticket', { ...row });
  }, 90_000);

  afterAll(async () => {
    if (driver) await driver.disconnect();
    if (sharedMongod) await sharedMongod.stop();
  });

  it('ascending is the declared order, descending its reverse; unlisted then empty come last in both', async () => {
    expect(await ids(declared({ orderBy: by('asc'), limit: 100 }))).toEqual(ASCENDING);
    expect(await ids(declared({ orderBy: by('desc'), limit: 100 }))).toEqual(DESCENDING);
  });

  it('pages are cut from that order, each row once', async () => {
    const seen: unknown[] = [];
    for (let offset = 0; offset < ROWS.length; offset += 2) {
      seen.push(...await ids(declared({ orderBy: by('desc'), limit: 2, offset })));
    }
    expect(seen).toEqual(DESCENDING);
  });

  it('two option keys at once', async () => {
    const orderBy: OrderBy = [{ field: 'stage', order: 'asc' }, { field: 'priority', order: 'desc' }];
    expect(await ids(declared({ orderBy, limit: 100 }))).toEqual(['t1', 't3', 't7', 't5', 't9', 't6', 't2', 't8', 't4']);
  });

  it('findOne answers the first of that order, and a projection carries no helper field', async () => {
    const row = await driver.findOne('ticket', declared({ where: { day: 0 }, orderBy: by('desc') }));
    expect(row).toEqual(expect.objectContaining({ id: 't1' }));
    const [first] = await driver.find('ticket', declared({ orderBy: by('asc'), fields: ['id', 'priority'], limit: 1 }));
    expect(first).toEqual({ id: 't2', priority: 'low' });
  });
});
