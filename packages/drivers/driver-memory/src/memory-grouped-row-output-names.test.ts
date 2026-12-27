// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A grouped row carries the output names the query gives.
 *
 * An output name is `alias ?? field` for a grouping entry
 * (`GroupByNodeSchema.alias`) and `alias` for an aggregation. It is ONE name: a
 * dot in it separates nothing. `driver-sql` answers it as one identifier
 * (`sql-driver-13714-aggregate-alias-single-identifier.test.ts`) and objectql's
 * in-memory grouping keys its rows the same way, and both doors of this driver
 * that group — `find()` and `aggregate(AST)` — are held to it here.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import type { DriverQuery } from '@objectstack/spec/contracts';
import { InMemoryDriver } from './memory-driver.js';

const TABLE = 'delivery';

/** Any string is an output name, the names an object literal already answers to included. */
const LITERAL_NAMES = Object.getOwnPropertyNames(Object.getPrototypeOf({}));
const OUTPUT_NAMES = [...LITERAL_NAMES, ...LITERAL_NAMES.map((n) => `${n}.status`), 'delivery.status', 'a.b.c', 'status'];

describe('a grouped row carries the output names the query gives', () => {
  let driver: InMemoryDriver;
  const doors: Record<string, (query: DriverQuery) => Promise<any[]>> = {
    find: (query) => driver.find(TABLE, query),
    aggregate: (query) => driver.aggregate(TABLE, query),
  };

  beforeEach(async () => {
    driver = new InMemoryDriver();
    await driver.create(TABLE, { id: '1', status: 'open', hours: 2, address: { city: 'Oslo' } });
    await driver.create(TABLE, { id: '2', status: 'done', hours: 5, address: { city: 'Bern' } });
    await driver.create(TABLE, { id: '3', status: 'open', hours: 1, address: { city: 'Oslo' } });
  });

  for (const door of ['find', 'aggregate']) {
    it(`${door}: a grouping alias with a dot is one column`, async () => {
      const rows = await doors[door]({
        groupBy: [{ field: 'status', alias: 'delivery.status' }],
        aggregations: [{ function: 'count', alias: 'delivery.count' }],
      });
      expect(rows).toEqual([
        { 'delivery.status': 'open', 'delivery.count': 2 },
        { 'delivery.status': 'done', 'delivery.count': 1 },
      ]);
    });

    it(`${door}: a grouping field that is a path is read by its path and named by its text`, async () => {
      const rows = await doors[door]({
        groupBy: ['address.city'],
        aggregations: [{ function: 'count', alias: 'n' }],
      });
      expect(rows).toEqual([{ 'address.city': 'Oslo', n: 2 }, { 'address.city': 'Bern', n: 1 }]);
    });

    it(`${door}: two aliases that share a first part are two columns`, async () => {
      const rows = await doors[door]({
        groupBy: [{ field: 'status', alias: 'g' }, { field: 'status', alias: 'g.status' }],
        aggregations: [{ function: 'count', alias: 'n' }],
      });
      expect(rows).toEqual([{ g: 'open', 'g.status': 'open', n: 2 }, { g: 'done', 'g.status': 'done', n: 1 }]);
    });

    it(`${door}: every output name is the row's own column, for a grouping entry and for an aggregation`, async () => {
      for (const name of OUTPUT_NAMES) {
        const grouped = await doors[door]({
          groupBy: [{ field: 'status', alias: name }],
          aggregations: [{ function: 'count', alias: 'n' }],
        });
        expect(grouped.map((r) => Object.entries(r))).toEqual([
          [[name, 'open'], ['n', 2]],
          [[name, 'done'], ['n', 1]],
        ]);

        const measured = await doors[door]({
          groupBy: [{ field: 'status', alias: 'g' }],
          aggregations: [{ function: 'sum', field: 'hours', alias: name }],
        });
        expect(measured.map((r) => Object.entries(r))).toEqual([
          [['g', 'open'], [name, 3]],
          [['g', 'done'], [name, 5]],
        ]);
      }
    });
  }

  it('find: the order and the field list name a grouped column by its output name', async () => {
    const query: DriverQuery = {
      groupBy: [{ field: 'status', alias: 'delivery.status' }],
      aggregations: [{ function: 'count', alias: 'n' }],
      orderBy: [{ field: 'delivery.status', order: 'asc' }],
    };
    expect((await driver.find(TABLE, query)).map((r) => r['delivery.status'])).toEqual(['done', 'open']);
    expect(await driver.find(TABLE, { ...query, fields: ['delivery.status'] })).toEqual([
      { 'delivery.status': 'done' },
      { 'delivery.status': 'open' },
    ]);
  });

  it('control: an ungrouped read still walks a path into the stored record', async () => {
    const rows = await driver.find(TABLE, { orderBy: [{ field: 'address.city', order: 'asc' }], fields: ['address.city'] });
    expect(rows.map((r) => r['address.city'])).toEqual(['Bern', 'Oslo', 'Oslo']);
  });
});
