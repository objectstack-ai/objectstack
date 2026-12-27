// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43735] `find` orders a field by its declared option codes when the engine
 * hands them down (`memory-option-order.ts`): ascending is the declared order,
 * descending its reverse, a value no option lists comes after every listed one
 * in both directions, and no value after those.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import type { DriverQuery } from '@objectstack/spec/contracts';
import { InMemoryDriver } from './memory-driver.js';
import { OPTION_ORDER_DIRECTIVE } from './memory-option-order.js';

type OrderBy = NonNullable<DriverQuery['orderBy']>;

const CODES = new Map([['priority', ['low', 'normal', 'high']]]);
const PRIORITIES = ['high', 'low', 'normal', null, 'archived', 'high', 'low', 'zz_old', null];
const ROWS = PRIORITIES.map((priority, i) => ({ id: `t${i + 1}`, priority, day: Math.floor(i / 3) }));
const ASCENDING = ['t2', 't7', 't3', 't1', 't6', 't5', 't8', 't4', 't9'];
/** Rows of one code stay in arrival order: this driver's stable sort needs no tie-breaker to page. */
const DESCENDING = ['t1', 't6', 't3', 't2', 't7', 't8', 't5', 't4', 't9'];

const declared = (query: DriverQuery): DriverQuery => ({ ...query, [OPTION_ORDER_DIRECTIVE]: CODES }) as DriverQuery;
const by = (order: 'asc' | 'desc'): OrderBy => [{ field: 'priority', order }];

describe('[#43735] driver-memory sorts an option field in its declared order', () => {
  const driver = new InMemoryDriver({ persistence: false });
  const ids = async (query: DriverQuery) => (await driver.find('ticket', query)).map((row) => row.id);

  beforeAll(async () => {
    await driver.connect();
    for (const row of ROWS) await driver.create('ticket', { ...row });
  });

  it('ascending is the declared order, descending its reverse; unlisted then empty come last in both', async () => {
    expect(await ids(declared({ orderBy: by('asc'), limit: 100 }))).toEqual(ASCENDING);
    expect(await ids(declared({ orderBy: by('desc'), limit: 100 }))).toEqual(DESCENDING);
  });

  it('pages are cut from that order, each row once', async () => {
    const seen: unknown[] = [];
    for (let offset = 0; offset < ROWS.length; offset += 2) {
      seen.push(...await ids(declared({ orderBy: by('asc'), limit: 2, offset })));
    }
    expect(seen).toEqual(ASCENDING);
  });

  it('as a later key', async () => {
    const orderBy: OrderBy = [{ field: 'day', order: 'desc' }, { field: 'priority', order: 'desc' }];
    expect(await ids(declared({ orderBy, limit: 100 }))).toEqual(['t7', 't8', 't9', 't6', 't5', 't4', 't1', 't3', 't2']);
  });

  it('findOne answers the first of that order', async () => {
    const row = await driver.findOne('ticket', declared({ where: { day: 0 }, orderBy: by('desc') }));
    expect(row?.id).toBe('t1');
  });

  it('without the codes, or with codes for another field, the stored values sort as before', async () => {
    const stored = ['t5', 't1', 't6', 't2', 't7', 't3', 't8', 't4', 't9'];
    expect(await ids({ orderBy: by('asc'), limit: 100 })).toEqual(stored);
    const other = { orderBy: by('asc'), limit: 100, [OPTION_ORDER_DIRECTIVE]: new Map([['stage', ['a']]]) } as DriverQuery;
    expect(await ids(other)).toEqual(stored);
  });
});
