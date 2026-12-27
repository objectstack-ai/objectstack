// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43735] The rows of an external plugin driver are ordered here, so a field
 * whose declared option codes ride on the query sorts by them, as the built-in
 * drivers do; the driver behind the floor is never handed the codes.
 */

import { describe, it, expect } from 'vitest';
import type { DriverQuery, IDataDriver } from '@objectstack/spec/contracts';
import { applyDriverQueryInMemory, type DriverQueryInMemory } from './driver-query-in-memory.js';
import { createExternalDriverFloor } from './external-driver-floor.js';

const OPTION_ORDER = Symbol.for('objectstack.driver.find.optionOrder');
const CODES = new Map([['priority', ['low', 'normal', 'high']]]);
const PRIORITIES = ['high', 'low', 'normal', null, 'archived', 'high', 'low', 'zz_old', undefined];
const ROWS = PRIORITIES.map((priority, i) => ({ id: `t${i + 1}`, priority }));
const ASCENDING = ['t2', 't7', 't3', 't1', 't6', 't5', 't8', 't4', 't9'];
const DESCENDING = ['t6', 't1', 't3', 't7', 't2', 't8', 't5', 't9', 't4'];

const by = (order: 'asc' | 'desc') => [{ field: 'priority', order }];

describe('[#43735] an option field sorts in its declared order in memory', () => {
  const ids = (query: DriverQueryInMemory) => applyDriverQueryInMemory(ROWS, query).map((row) => row.id);
  const declared = (query: DriverQueryInMemory): DriverQueryInMemory => Object.assign({}, query, { [OPTION_ORDER]: CODES });

  it('ascending is the declared order, descending its reverse; unlisted then empty come last in both', () => {
    expect(ids(declared({ orderBy: by('asc'), limit: 100 }))).toEqual(ASCENDING);
    expect(ids(declared({ orderBy: by('desc'), limit: 100 }))).toEqual(DESCENDING);
  });

  it('a page is cut from that order', () => {
    expect(ids(declared({ orderBy: by('asc'), limit: 3, offset: 2 }))).toEqual(ASCENDING.slice(2, 5));
  });

  it('without the codes the stored values sort as before', () => {
    expect(ids({ orderBy: by('asc'), limit: 100 })).toEqual(['t5', 't1', 't6', 't2', 't7', 't3', 't8', 't4', 't9']);
  });
});

describe('[#43735] the floor orders by the declared options and keeps the codes from the driver', () => {
  it('pages the complete set in declared order', async () => {
    const asked: DriverQuery[] = [];
    const remote = {
      name: 'remote',
      find: async (_object: string, query: DriverQuery) => {
        asked.push(query);
        return ROWS.map((row) => ({ ...row }));
      },
    } as unknown as IDataDriver;
    const floor = createExternalDriverFloor(remote, {
      datasource: 'remote',
      fieldsOf: () => ({ priority: { type: 'select' } }),
      logger: { warn: () => {} },
    });
    const query = Object.assign({ orderBy: by('desc'), limit: 3 } as DriverQuery, { [OPTION_ORDER]: CODES });
    const rows = await floor.find('ticket', query);
    expect(rows.map((row) => row.id)).toEqual(DESCENDING.slice(0, 3));
    expect(asked).toHaveLength(1);
    expect(Object.getOwnPropertySymbols(asked[0]!)).not.toContain(OPTION_ORDER);
  });
});
