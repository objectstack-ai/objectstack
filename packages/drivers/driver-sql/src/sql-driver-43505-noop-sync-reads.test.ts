// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A schema sync reads an unchanged table's columns once (#43505).
 *
 * `initObjects` asked the catalog for the same table's columns at three steps,
 * and the drift check asked twice more (facts, then order). On PostgreSQL that
 * view costs about 6 ms a read, so a sync that changed nothing took 4.8 s over
 * 142 tables, and a package install runs two. The sync now keeps one read per
 * table and reads again only once a column has changed.
 *
 * Two halves, and neither stands alone:
 *   - the COUNT of column reads for a table with nothing to change (never the
 *     time, which is the machine's);
 *   - a table that DOES change: the steps after the change must see it. A read
 *     kept too long shows up as a skipped index or a false drift warning.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Knex } from 'knex';
import { SqlDriver } from '../src/index.js';
import { isHashShadowColumn } from './schema-drift.js';
import { readTablesTogether } from './schema-reading.js';
import { declareDialectCell, dialectCell, MYSQL_CELL, PG_CELL, type DialectCell } from './live-dialect-matrix.testkit.js';

const T = 'os43505_task';

const FIELDS = {
  code: { type: 'text', maxLength: 100, unique: true },
  stage: { type: 'text', maxLength: 100 },
  amount: { type: 'number' },
  due: { type: 'date' },
  seen: { type: 'datetime' },
};
const objectOf = (fields: Record<string, unknown> = FIELDS, indexes: unknown[] = [{ fields: ['stage'] }]) =>
  ({ name: T, tenancy: { enabled: false }, fields, indexes }) as any;

/**
 * Column reads of one unchanged table. MySQL's second is the narrow
 * `data_type = 'timestamp'` filter of the legacy widening; SQLite's second is
 * the order PRAGMA beside `columnInfo()`'s. Counted from the second sync on:
 * MySQL's collation check reads the columns too, once per table per boot.
 */
const READS = { pg: 1, mysql: 2, sqlite: 2 } as const;

function declareCell(cell: DialectCell): void {
  describe(`one column read per unchanged table — ${cell.label} (#43505)`, () => {
    let driver: SqlDriver;
    let knex: Knex;
    let sql: string[];
    let warn: ReturnType<typeof vi.fn>;

    const open = (extra: Record<string, unknown> = {}) => {
      driver = new SqlDriver({ ...(cell.config() as any), ...extra });
      warn = vi.fn();
      (driver as any).logger = { warn, info: vi.fn(), debug: vi.fn(), error: warn };
      knex = (driver as any).knex;
      sql = [];
      knex.on('query', (q: { sql: string }) => sql.push(q.sql));
    };
    const columnReads = () => sql.filter((s) => /information_schema\.columns|pragma table_info/i.test(s));
    const alters = () => sql.filter((s) => /^\s*alter table/i.test(s));
    const names = async () => Object.keys(await knex(T).columnInfo());
    const indexesOver = async (column: string) =>
      (await (driver as any).introspectIndexes(T)).filter((i: { columns: string[] }) => i.columns.includes(column));
    /** Warnings and errors a sync logged; a stale read is reported here as drift or as a missing column. */
    const complaints = () => warn.mock.calls.map((c) => String(c[0]));

    beforeEach(async () => {
      open();
      await knex.schema.dropTableIfExists(T);
    });
    afterEach(async () => {
      await knex.schema.dropTableIfExists(T).catch(() => {});
      await driver.disconnect();
    });

    it('reads the columns of an unchanged table once', async () => {
      await driver.initObjects([objectOf()]);
      await driver.syncSchema(T, objectOf());
      sql.length = 0;
      await driver.syncSchema(T, objectOf());
      expect(columnReads()).toHaveLength(READS[cell.id]);
      expect(alters()).toEqual([]);
      expect(complaints()).toEqual([]);
    });

    it('a formula field, which has no column to find, costs no further read', async () => {
      const obj = objectOf({ ...FIELDS, total: { type: 'formula' } });
      await driver.initObjects([obj]);
      await driver.syncSchema(T, obj);
      sql.length = 0;
      await driver.syncSchema(T, obj);
      expect(columnReads()).toHaveLength(READS[cell.id]);
    });

    it('an added column is seen by the index step and the drift check of the same sync', async () => {
      await driver.initObjects([objectOf()]);
      await driver.syncSchema(T, objectOf(
        { ...FIELDS, region: { type: 'text', maxLength: 50 } },
        [{ fields: ['stage'] }, { fields: ['region'] }],
      ));
      expect(await names()).toContain('region');
      expect(await indexesOver('region')).toHaveLength(1);
      expect(complaints()).toEqual([]);
    });

    it('a carried rename is seen by every later step: no second column, and the index is built', async () => {
      await driver.initObjects([objectOf()]);
      await knex(T).insert({ id: 'a', code: 'c1', stage: 'open' });
      const { stage, ...rest } = FIELDS;
      await driver.syncSchema(T, objectOf(
        { ...rest, phase: { ...stage, renamedFrom: ['stage'] } },
        [{ fields: ['phase'] }],
      ));
      expect(await names()).toContain('phase');
      expect(await names()).not.toContain('stage');
      expect((await knex(T).where({ id: 'a' }).first()).phase).toBe('open');
      expect(await indexesOver('phase')).toHaveLength(1);
      expect(complaints()).toEqual([]);
    });

    it('an empty table keyed by `_id` is rebuilt, and the index step reads the new table', async () => {
      await knex.schema.createTable(T, (t) => { t.string('_id').primary(); t.string('old'); });
      await driver.initObjects([objectOf()]);
      expect(await names()).toEqual(expect.arrayContaining(['id', 'code', 'stage']));
      expect(await names()).not.toContain('_id');
      expect(await indexesOver('stage')).toHaveLength(1);
      expect(complaints()).toEqual([]);
    });

    if (cell.id !== 'sqlite') {
      it('a column the dev reconcile widened is judged by a fresh read', async () => {
        await driver.initObjects([objectOf()]);
        await driver.disconnect();
        open({ autoMigrate: 'safe', schemaMode: 'managed' });
        await driver.syncSchema(T, objectOf({ ...FIELDS, code: { ...FIELDS.code, maxLength: 200 } }));
        expect(Number((await knex(T).columnInfo() as any).code.maxLength)).toBe(200);
        expect(complaints()).toEqual([]);
      });

      it('the one-query read answers what `columnInfo()` and the order read answered', async () => {
        await knex.schema.createTable(T, (t) => {
          t.string('zeta', 40).notNullable().defaultTo('NULL-ish');
          t.string('id').primary();
          t.text('body');
          t.decimal('price', 12, 3).defaultTo(1.5);
          t.timestamp('at').nullable();
          t.boolean('on').notNullable().defaultTo(false);
          t.string('alpha').nullable().defaultTo(null);
        });
        const facts = await knex(T).columnInfo() as Record<string, any>;
        const order: string[] = await (driver as any).introspectColumnOrder(T);
        const read = await (driver as any).introspectColumns(T);
        expect(order).toEqual(['zeta', 'id', 'body', 'price', 'at', 'on', 'alpha']);
        expect(read).toEqual(order.map((name) => ({
          name,
          type: facts[name].type,
          nullable: facts[name].nullable,
          defaultValue: facts[name].defaultValue,
          primaryKey: false,
          isUnique: false,
          maxLength: facts[name].maxLength || undefined,
          // `columnInfo()` does not answer a decimal's digits.
          ...(name === 'price' ? { numericPrecision: 12, numericScale: 3 } : {}),
        })));
        expect(await (driver as any).introspectColumns(`${T}_absent`)).toEqual([]);
      });
    }

    if (cell.id === 'pg') {
      it('a named schema is read in that schema, not in the current one', async () => {
        const other = `${T}_other`;
        await knex.schema.dropSchemaIfExists(other, true);
        try {
          await knex.schema.createSchema(other);
          await knex.schema.createTable(T, (t) => { t.string('here'); });
          await knex.schema.withSchema(other).createTable(T, (t) => { t.integer('there'); });
          const read = async (schema?: string) =>
            (await (driver as any).introspectColumns(T, schema)).map((c: { name: string; type: string }) => [c.name, c.type]);
          expect(await read(other)).toEqual([['there', 'integer']]);
          expect(await read()).toEqual([['here', 'character varying']]);
        } finally {
          await knex.schema.dropSchemaIfExists(other, true);
        }
      });
    }

    if (cell.id === 'mysql') {
      it('a hash shadow column the index step builds is not reported as drift by the kept read', async () => {
        const wide = { ...FIELDS, token: { type: 'text', maxLength: 1024 } };
        await driver.initObjects([objectOf(wide)]);
        const unique = objectOf({ ...wide, token: { ...wide.token, unique: true } });
        await driver.syncSchema(T, unique);
        expect((await names()).filter(isHashShadowColumn)).toHaveLength(1);
        expect(complaints().filter((c) => c.includes('[schema-drift]'))).toEqual([]);
      });
    }
  });
}

declareDialectCell(dialectCell('sqlite'), 'one column read per unchanged table (#43505)', declareCell);
declareDialectCell(PG_CELL, 'one column read per unchanged table (#43505)', declareCell);
declareDialectCell(MYSQL_CELL, 'one column read per unchanged table (#43505)', declareCell);

/**
 * [#48589] `syncSchemasBatch` reads the catalog for all of its tables together.
 *
 * Again two halves. The COUNT of statements an unchanged batch sends is the same
 * for two tables and for seven. And the read ahead decides nothing but "nothing
 * to do": a table that changed, before the batch or during it, is altered and
 * reported exactly as one sync at a time does it.
 */
function declareBatchCell(cell: DialectCell): void {
  describe(`a batch reads the catalog once for all its tables — ${cell.label} (#48589)`, () => {
    const B = (n: number) => `os48589_t${n}`;
    const COUNT = 7;
    let drivers: SqlDriver[];
    let driver: SqlDriver;
    let knex: Knex;
    let sql: string[];
    let warn: ReturnType<typeof vi.fn>;

    /** A driver as a start has it: nothing reported yet, nothing remembered. */
    const open = (extra: Record<string, unknown> = {}) => {
      driver = new SqlDriver({ ...(cell.config() as any), ...extra });
      drivers.push(driver);
      warn = vi.fn();
      (driver as any).logger = { warn, info: vi.fn(), debug: vi.fn(), error: warn };
      knex = (driver as any).knex;
      sql = [];
      knex.on('query', (q: { sql: string }) => sql.push(q.sql));
    };
    const batchOf = (...objects: any[]) => objects.map((o) => ({ object: o.name, schema: o }));
    const obj = (n: number, fields: Record<string, unknown> = FIELDS, indexes?: unknown[]) => ({ ...objectOf(fields, indexes), name: B(n) });
    const complaints = () => warn.mock.calls.map((c) => String(c[0]));
    const ddl = () => sql.filter((s) => /^\s*(alter|create|drop)\b/i.test(s));
    const names = async (n: number) => Object.keys(await knex(B(n)).columnInfo());
    const indexesOver = async (n: number, column: string) =>
      (await (driver as any).introspectIndexes(B(n))).filter((i: { columns: string[] }) => i.columns.includes(column));
    const clean = async () => {
      for (let n = 1; n <= COUNT; n++) await knex.schema.dropTableIfExists(B(n));
    };
    /** What a start says and alters when it syncs `objects` one at a time, and when it syncs them as a batch. */
    const bothWays = async (objects: any[], extra: Record<string, unknown> = {}) => {
      open(extra);
      for (const o of objects) await driver.syncSchema(o.name, o);
      const single = { complaints: complaints(), ddl: ddl() };
      open(extra);
      await driver.syncSchemasBatch(batchOf(...objects));
      return { single, batch: { complaints: complaints(), ddl: ddl() } };
    };

    beforeEach(async () => {
      drivers = [];
      open();
      await clean();
    });
    afterEach(async () => {
      await clean().catch(() => {});
      for (const d of drivers) await d.disconnect();
    });

    it('an unchanged batch sends the same few statements for two tables and for seven', async () => {
      const all = Array.from({ length: COUNT }, (_, i) => obj(i + 1, { ...FIELDS, at: { type: 'time' }, total: { type: 'formula' } }));
      await driver.syncSchemasBatch(batchOf(...all));
      // MySQL's collation check reads each table once per process; see READS above.
      await driver.syncSchemasBatch(batchOf(...all));
      for (const some of [all.slice(0, 2), all]) {
        sql.length = 0;
        await driver.syncSchemasBatch(batchOf(...some));
        // `SELECT 1`, the columns, the indexes. The `time` column is the one
        // MySQL's widening has to ask about, table by table.
        const perTable = sql.filter((s) => /data_type = 'time'/.test(s));
        expect(sql.length - perTable.length).toBe(3);
        expect(perTable).toHaveLength(cell.id === 'mysql' ? some.length : 0);
      }
      expect(complaints()).toEqual([]);
    });

    it('the read ahead says of each table what its own reads say', async () => {
      await driver.initObjects([obj(1), obj(2, { ...FIELDS, price: { type: 'number' }, notes: { type: 'textarea' } })]);
      await knex.schema.createTable(B(3), (t) => {
        t.string('zeta', 40).notNullable().defaultTo('NULL-ish');
        t.string('id').primary();
        t.decimal('price', 12, 3).defaultTo(1.5);
        t.boolean('on').notNullable().defaultTo(false);
        t.string('alpha').nullable().unique();
      });
      await knex.raw(cell.id === 'pg'
        ? `create index ${B(3)}_expr on ${B(3)} (lower(alpha), zeta) where price > 0`
        : `create index ${B(3)}_expr on ${B(3)} ((lower(alpha)), zeta)`);
      await knex.schema.createTable(B(4), (t) => { t.string('id'); });
      const reading = await readTablesTogether(knex, cell.id === 'pg' ? 'postgres' : 'mysql', [1, 2, 3, 4, 5].map(B));
      expect([...reading.keys()].sort()).toEqual([1, 2, 3, 4].map(B));
      for (const n of [1, 2, 3, 4]) {
        expect(reading.get(B(n))).toEqual({
          columns: await (driver as any).introspectColumns(B(n)),
          indexes: await (driver as any).introspectIndexes(B(n)),
        });
      }
    });

    it('what changed since the last start is altered: a table, a column and an index', async () => {
      await driver.initObjects([obj(1), obj(2), obj(3)]);
      await knex.schema.dropTable(B(1));
      await knex.schema.alterTable(B(3), (t) => t.dropIndex(['stage'], `idx_${B(3)}_stage`));
      expect(await indexesOver(3, 'stage')).toHaveLength(0);
      await driver.syncSchemasBatch(batchOf(
        obj(1),
        obj(2, { ...FIELDS, region: { type: 'text', maxLength: 50 } }, [{ fields: ['stage'] }, { fields: ['region'] }]),
        obj(3),
      ));
      expect(await names(1)).toContain('stage');
      expect(await names(2)).toContain('region');
      expect(await indexesOver(2, 'region')).toHaveLength(1);
      expect(await indexesOver(3, 'stage')).toHaveLength(1);
      expect(complaints()).toEqual([]);
    });

    it('a table another replica changes after the read ahead is read again', async () => {
      await driver.initObjects([obj(1), obj(2)]);
      const other = new SqlDriver(cell.config() as any);
      drivers.push(other);
      const next = obj(2, { ...FIELDS, region: { type: 'text', maxLength: 50 } }, [{ fields: ['stage'] }, { fields: ['region'] }]);
      const sync = driver.initObjects.bind(driver);
      vi.spyOn(driver, 'initObjects').mockImplementation(async (objects, reading) => {
        // The first table of the batch is being synced: the other replica gets to the second one first.
        if (objects[0]!.name === B(1)) await other.initObjects([next]);
        return sync(objects, reading);
      });
      sql.length = 0;
      await driver.syncSchemasBatch(batchOf(obj(1), next));
      expect(ddl()).toEqual([]);
      expect(await indexesOver(2, 'region')).toHaveLength(1);
      expect(complaints()).toEqual([]);
    });

    it('a column another replica changes after the read ahead is not changed back, though an index is missing', async () => {
      // `code` holds 20 characters at the read ahead and 300 by the time table 2
      // is synced, by a start of a newer version: nothing to report or to alter.
      const narrow = obj(2, { ...FIELDS, code: { ...FIELDS.code, maxLength: 20 } });
      const wide = obj(2, { ...FIELDS, code: { ...FIELDS.code, maxLength: 300 } });
      await driver.initObjects([obj(1), narrow]);
      await knex.schema.alterTable(B(2), (t) => t.dropIndex(['stage'], `idx_${B(2)}_stage`));
      const other = new SqlDriver(cell.config() as any);
      drivers.push(other);
      open({ autoMigrate: 'safe' });
      const sync = driver.initObjects.bind(driver);
      vi.spyOn(driver, 'initObjects').mockImplementation(async (objects, reading) => {
        if (objects[0]!.name === B(1)) {
          expect(reading?.get(B(2))?.columns?.find((c) => c.name === 'code')?.maxLength).toBe(20);
          await (other as any).knex.schema.alterTable(B(2), (t: any) => t.string('code', 300).nullable().alter());
        }
        return sync(objects, reading);
      });
      await driver.syncSchemasBatch(batchOf(obj(1), wide));
      expect(ddl().filter((s) => !/index/i.test(s))).toEqual([]);
      expect(await indexesOver(2, 'stage')).toHaveLength(1);
      expect(complaints()).toEqual([]);
    });

    it('two objects over one table: the second reads the table as the first left it', async () => {
      await driver.initObjects([obj(1)]);
      const wider = obj(1, { ...FIELDS, region: { type: 'text', maxLength: 50 } });
      await driver.syncSchemasBatch(batchOf(wider, wider));
      expect(await names(1)).toContain('region');
      expect(complaints()).toEqual([]);
    });

    it('a start reports the same drift, and alters as little, as one table at a time', async () => {
      await driver.initObjects([obj(1), obj(2), obj(3)]);
      await knex.schema.alterTable(B(1), (t) => { t.string('left_behind').notNullable().defaultTo('x'); });
      await knex.schema.alterTable(B(2), (t) => { t.index(['amount'], `idx_${B(2)}_amount`); });
      const { single, batch } = await bothWays([obj(1), obj(2), obj(3, { ...FIELDS, code: { ...FIELDS.code, maxLength: 200 } })]);
      expect(single.complaints.length).toBeGreaterThanOrEqual(3);
      expect(batch).toEqual(single);
      expect(batch.ddl).toEqual([]);
    });

    it('an object that fails stops the batch with its own error', async () => {
      await knex.schema.createTable(B(1), (t) => { t.string('_id').primary(); });
      await knex(B(1)).insert({ _id: 'a' });
      await expect(driver.syncSchemasBatch(batchOf(obj(1), obj(2)))).rejects.toThrow(/_id/);
      expect(await knex.schema.hasTable(B(2))).toBe(false);
    });

    if (cell.id === 'pg') {
      it('an INVALID index is reported and built as one table at a time does it', async () => {
        await driver.initObjects([obj(1)]);
        const unique = obj(1, { ...FIELDS, stage: { ...FIELDS.stage, unique: true } }, []);
        await knex(B(1)).insert([{ id: 'a', code: 'A', stage: 'x' }, { id: 'b', code: 'B', stage: 'x' }]);
        const { name } = (driver as any).uniqueIndexesFromFields(B(1), unique.fields, null).find((i: { fields: string[] }) => i.fields.includes('stage'));
        await expect(knex.raw(`create unique index concurrently "${name}" on "${B(1)}" (stage)`)).rejects.toThrow();
        expect((await readTablesTogether(knex, 'postgres', [B(1)])).size).toBe(0);
        const { single, batch } = await bothWays([unique]);
        expect(single.complaints.length).toBeGreaterThan(0);
        expect(batch).toEqual(single);
        await knex(B(1)).where({ id: 'b' }).update({ stage: 'y' });
        await driver.syncSchemasBatch(batchOf(unique));
        const built: any = await knex.raw('select indisvalid from pg_index where indexrelid = ?::regclass', [`"${name}"`]);
        expect(built.rows).toEqual([{ indisvalid: true }]);
      });
    }
  });
}

declareDialectCell(PG_CELL, 'a batch reads the catalog once for all its tables (#48589)', declareBatchCell);
declareDialectCell(MYSQL_CELL, 'a batch reads the catalog once for all its tables (#48589)', declareBatchCell);
