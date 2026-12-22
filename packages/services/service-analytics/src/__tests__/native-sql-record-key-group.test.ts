// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A report grouped by a RECORD KEY answers the key the record read door answers
 * (`presentRecordKey`), so its drill-down reaches that record.
 *
 * `NativeSQLStrategy` presented a group key over a numeric column as one JS
 * double. For a key past 2^53 that is a neighbour's key: the groups of
 * 9007199254740992 and 9007199254740993 both answered 9007199254740992, and the
 * drill-down's filter on that number was refused. A column the host has no
 * declaration for took the dimension's own `number` instead, so the undeclared
 * keys `"0010"` and `"10"` both answered 10. A named column with no declaration is
 * now answered as stored, as the read door does.
 *
 * Two kinds of table, because two strategies answer them:
 *  - an object whose table the platform owns is answered by the native strategy,
 *    where both defects were measured, on every dialect;
 *  - an external object, whose key may be a real `bigint`, is declined by the
 *    native strategy (ADR-0062 D6) and answered by the ObjectQL strategy, which
 *    was already right. It is held here so both keep one answer.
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

const EVEN = '9007199254740992';
const ODD = '9007199254740993';

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null },
];

const measures = [{ name: 'row_count', aggregate: 'count' }, { name: 'last_key', aggregate: 'max', field: 'id' }];

/** One family of objects and datasets: a numeric key, a relation to it, and a key with no declaration. */
const family = (prefix: string, extra: Record<string, unknown>) => {
  const [order, line, part] = [`${prefix}_order`, `${prefix}_line`, `${prefix}_part`];
  const object = (name: string, fields: Record<string, unknown>) => ({ name, label: name, tenancy: { enabled: false }, ...extra, fields });
  const id = { name: 'id', type: 'number' };
  const title = { name: 'title', type: 'text' };
  const dataset = (name: string, base: string, dimensions: unknown[], more = {}) =>
    ({ name: `${name}_set`, label: name, object: base, dimensions, measures, ...more });
  return {
    order, line, part,
    objects: [
      object(order, { id, title }),
      object(line, { id, parent: { name: 'parent', type: 'lookup', reference: order } }),
      object(part, { title }),
    ],
    orders: dataset(order, order, [{ name: 'key', field: 'id', type: 'number' }, { name: 'key_untyped', field: 'id' }]),
    lines: dataset(line, line, [{ name: 'order_key', field: 'parent.id', type: 'number' }], { include: ['parent'] }),
    parts: dataset(part, part, [{ name: 'key', field: 'id', type: 'number' }]),
  };
};

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as any;
type Answer = Record<string, unknown>;

const KINDS = [
  { kind: 'a platform-owned table, on the native strategy', native: true, driverOptions: {}, objects: family('os43007_own', {}), idColumn: undefined },
  {
    kind: 'an external table keyed by a bigint, on the ObjectQL strategy',
    native: false,
    driverOptions: { schemaMode: 'external' },
    objects: family('os43007_ext', { external: { writable: true } }),
    idColumn: 'bigint',
  },
] as const;

for (const { label, config } of CELLS) {
  describe.skipIf(!config).each(KINDS)(`analytics grouped by a record key (${label}): $kind`, ({ native, driverOptions, objects: f, idColumn }) => {
    let driver: SqlDriver;
    let engine: ObjectQL;
    let analytics: AnalyticsService;
    let rawSql = 0;

    const drop = async () => {
      for (const table of [f.line, f.order, f.part]) await driver.execute(`drop table if exists ${table}`);
    };

    /** The dataset door, as JSON carries it, with the strategy proven by the raw statements it ran. */
    const read = async (dataset: unknown, dimension?: string) => {
      const before = rawSql;
      const selection = dimension ? { dimensions: [dimension], measures: ['row_count'] } : { measures: ['last_key'] };
      const res = await analytics.queryDataset(dataset as any, selection as any);
      expect(rawSql > before, 'the native strategy answered').toBe(native);
      return JSON.parse(JSON.stringify(res)) as { rows: Answer[]; drillRawRows?: Answer[] };
    };
    const byText = (a: unknown, b: unknown) => (String(a) < String(b) ? -1 : 1);
    const keys = (rows: Answer[] | undefined, dimension: string) => (rows ?? []).map((r) => r[dimension]).sort(byText);
    const readDoorKeys = async (object: string) => (await engine.find(object, {})).map((r: Answer) => r.id).sort(byText);

    beforeAll(async () => {
      driver = new SqlDriver({ ...config, ...driverOptions } as never);
      engine = new ObjectQL({ logger: quiet } as any);
      engine.registerDriver(driver as never, true);
      await engine.init();
      await drop();
      for (const object of f.objects) {
        const external = 'external' in object ? { external: { ...(object as any).external, remoteName: object.name } } : {};
        engine.registry.registerObject({ ...object, ...external } as never);
      }
      if (idColumn) {
        for (const object of f.objects) await engine.syncObjectSchema(object.name);
        await driver.execute(`create table ${f.order} (id ${idColumn} primary key, title varchar(50))`);
        await driver.execute(`create table ${f.line} (id ${idColumn} primary key, parent ${idColumn})`);
        await driver.execute(`create table ${f.part} (id varchar(20) primary key, title varchar(50))`);
      } else {
        await engine.syncSchemas();
      }
      // Written by SQL, so what the column holds is what this file says it holds.
      await driver.execute(`insert into ${f.order} (id, title) values ('7', 'small'), ('${EVEN}', 'even'), ('${ODD}', 'odd')`);
      await driver.execute(`insert into ${f.line} (id, parent) values ('1', '${EVEN}'), ('2', '${ODD}'), ('3', '${ODD}')`);
      await driver.execute(`insert into ${f.part} (id, title) values ('0010', 'padded'), ('10', 'plain')`);

      const realExecute = (engine as any).execute.bind(engine);
      (engine as any).execute = (sql: unknown, opts?: { object?: string }) => {
        if (opts?.object) rawSql += 1;
        return realExecute(sql, opts);
      };
      const registered: Record<string, unknown> = {};
      await new AnalyticsServicePlugin({} as any).init({
        getService: (name: string) => (name === 'data' ? engine : registered[name]),
        registerService: (name: string, svc: unknown) => { registered[name] = svc; },
        replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
        hook: () => {},
        logger: quiet,
      } as never);
      analytics = registered.analytics as AnalyticsService;
    });

    afterAll(async () => {
      if (!driver) return;
      await drop();
      await engine.destroy();
    });

    it.each(['key', 'key_untyped'])('grouped by %s, each group answers the key the read door answers', async (dimension) => {
      const res = await read(f.orders, dimension);
      expect(keys(res.rows, dimension)).toEqual([7, EVEN, ODD]);
      expect(keys(res.rows, dimension)).toEqual(await readDoorKeys(f.order));
      expect(keys(res.drillRawRows, dimension)).toEqual([7, EVEN, ODD]);
    });

    it('the drill value past 2^53 reaches its own record', async () => {
      const { drillRawRows = [] } = await read(f.orders, 'key');
      const titles: unknown[] = [];
      for (const { key } of drillRawRows.filter((r) => r.key !== 7)) {
        const found = await engine.find(f.order, { where: { id: key as string } });
        expect(found.map((r: Answer) => r.id)).toEqual([key]);
        titles.push(found[0].title);
      }
      expect(titles.sort()).toEqual(['even', 'odd']);
    });

    it('the key of a joined record is a record key too', async () => {
      const res = await read(f.lines, 'order_key');
      expect(res.rows.map((r) => [r.order_key, r.row_count]).sort(([a], [b]) => byText(a, b))).toEqual([[EVEN, 1], [ODD, 2]]);
    });

    it('the greatest key is a key, not a rounded total', async () => {
      expect((await read(f.orders)).rows).toEqual([{ last_key: ODD }]);
    });

    it('an undeclared key under a dimension declared number is answered as stored', async () => {
      const res = await read(f.parts, 'key');
      expect(keys(res.rows, 'key')).toEqual(['0010', '10']);
      expect(keys(res.rows, 'key')).toEqual(await readDoorKeys(f.part));
    });
  });
}
