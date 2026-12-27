// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A report over an external table finds the related record whichever form the
 * database client answers the lookup in (`keyedAsGiven`).
 *
 * node-postgres answers a `bigint` or `decimal` lookup as text, and mysql2 a
 * `decimal`, while the related record's numeric `id` is presented as a number.
 * Matched by JS type, the record was missed on both of the paths held here:
 *  - grouped by its field (`parent.title`), it fell into "(restricted)";
 *  - grouped by the lookup (`parent`), its id showed instead of its name, and
 *    the sort by that dimension sorted by the id.
 *
 * External objects only: they are the ones whose key can be a real `bigint`, and
 * the ObjectQL strategy answers them (the native one declines, ADR-0062 D6).
 *
 * The SQLite cell always runs. The live cells run where `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` is set, which the Temporal Conformance job sets for this
 * package. A live cell owns its tables, dropped before and after.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { keyedAsGiven } from '../strategies/related-record-key.js';

const EVEN = '9007199254740992';
const ODD = '9007199254740993';

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null },
];

/** The stored ids of records A, B and C, and the two column types that hold them. */
const SHAPES = [
  { shape: 'bigint', idType: 'number', key: 'bigint', lookup: 'bigint', ids: ['7', EVEN, ODD] },
  { shape: 'bigint_to_integer', idType: 'number', key: 'integer', lookup: 'bigint', ids: ['7', '8', '9'] },
  { shape: 'decimal', idType: 'number', key: 'decimal(20,0)', lookup: 'decimal(20,0)', ids: ['7', EVEN, ODD] },
  { shape: 'scaled_decimal', idType: 'number', key: 'decimal(20,2)', lookup: 'decimal(20,2)', ids: ['7', '8', '9'] },
  { shape: 'text', idType: 'text', key: 'varchar(30)', lookup: 'varchar(30)', ids: ['0010', '10', '7'] },
] as const;

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as any;

describe('keyedAsGiven', () => {
  it('finds a numeric id by its text, and answers under the key the caller holds', () => {
    const read = new Map<unknown, string>([[7, 'small'], [ODD, 'odd']]);
    expect([...keyedAsGiven(['7', ODD, '8'], read)]).toEqual([['7', 'small'], [ODD, 'odd']]);
    expect([...keyedAsGiven([7, '7.00'], read)]).toEqual([[7, 'small'], ['7.00', 'small']]);
  });

  it('never reaches a neighbour: past 2^53, or a text key that reads as the same number', () => {
    expect(keyedAsGiven([ODD], new Map([[EVEN, 'even']])).size).toBe(0);
    expect(keyedAsGiven(['0010'], new Map([['10', 'plain']])).size).toBe(0);
  });
});

for (const { label, config } of CELLS) {
  describe.skipIf(!config).each(SHAPES)(`a report through a lookup (${label}): $shape keys`, ({ shape, idType, key, lookup, ids }) => {
    const parent = `os43355_${shape}_parent`;
    const line = `os43355_${shape}_line`;
    let driver: SqlDriver;
    let engine: ObjectQL;
    let open: AnalyticsService;
    let withoutA: AnalyticsService;

    const drop = async () => {
      for (const table of [line, parent]) await driver.execute(`drop table if exists ${table}`);
    };

    const service = async (options: Record<string, unknown>) => {
      const registered: Record<string, unknown> = {};
      await new AnalyticsServicePlugin(options as any).init({
        getService: (name: string) => (name === 'data' ? engine : registered[name]),
        registerService: (name: string, svc: unknown) => { registered[name] = svc; },
        replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
        hook: () => {},
        logger: quiet,
      } as never);
      return registered.analytics as AnalyticsService;
    };

    const dataset = {
      name: 'lines_set',
      label: 'lines',
      object: line,
      include: ['parent'],
      dimensions: [{ name: 'title', field: 'parent.title' }, { name: 'parent', field: 'parent' }],
      measures: [{ name: 'row_count', aggregate: 'count' }],
    };
    const report = async (analytics: AnalyticsService, dimension: string, more = {}) => {
      const { rows } = await analytics.queryDataset(dataset as any, { dimensions: [dimension], measures: ['row_count'], ...more } as any);
      return (rows as Array<Record<string, unknown>>).map((r) => [r[dimension], Number(r.row_count)]);
    };

    beforeAll(async () => {
      driver = new SqlDriver({ ...config, schemaMode: 'external' } as never);
      engine = new ObjectQL({ logger: quiet } as any);
      engine.registerDriver(driver as never, true);
      await engine.init();
      await drop();
      const object = (name: string, fields: Record<string, unknown>) =>
        engine.registry.registerObject({ name, label: name, tenancy: { enabled: false }, external: { writable: true, remoteName: name }, fields } as never);
      object(parent, { id: { name: 'id', type: idType }, title: { name: 'title', type: 'text' } });
      object(line, { id: { name: 'id', type: 'number' }, parent: { name: 'parent', type: 'lookup', reference: parent } });
      for (const name of [parent, line]) await engine.syncObjectSchema(name);
      const [a, b, c] = ids;
      await driver.execute(`create table ${parent} (id ${key} primary key, title varchar(50))`);
      await driver.execute(`create table ${line} (id integer primary key, parent ${lookup})`);
      await driver.execute(`insert into ${parent} (id, title) values ('${a}', 'A'), ('${b}', 'B'), ('${c}', 'C')`);
      await driver.execute(`insert into ${line} (id, parent) values (1, '${a}'), (2, '${b}'), (3, '${c}'), (4, '${c}')`);
      open = await service({});
      withoutA = await service({ getReadScope: (object: string) => (object === parent ? { title: { $ne: 'A' } } : undefined) });
    });

    afterAll(async () => {
      if (!driver) return;
      await drop();
      await engine.destroy();
    });

    it("grouped by the related record's field, every record answers its own value", async () => {
      expect((await report(open, 'title')).sort()).toEqual([['A', 1], ['B', 1], ['C', 2]]);
    });

    it('grouped by the lookup, every group shows the name and sorts by it', async () => {
      expect(await report(open, 'parent', { order: { parent: 'desc' } })).toEqual([['C', 2], ['B', 1], ['A', 1]]);
    });

    it('a record hidden by a read rule stays hidden, and its line is still counted', async () => {
      expect((await report(withoutA, 'title')).sort()).toEqual([['(restricted)', 1], ['B', 1], ['C', 2]]);
      const byLookup = await report(withoutA, 'parent');
      const shown = byLookup.filter(([name]) => name === 'B' || name === 'C').sort();
      expect(shown).toEqual([['B', 1], ['C', 2]]);
      // The hidden record's group keeps its stored id, in whichever form the client answers it.
      const [hidden, ...rest] = byLookup.filter(([name]) => name !== 'B' && name !== 'C');
      expect(rest).toEqual([]);
      expect(idType === 'text' ? hidden : [Number(hidden![0]), hidden![1]]).toEqual([idType === 'text' ? ids[0] : 7, 1]);
    });
  });
}
