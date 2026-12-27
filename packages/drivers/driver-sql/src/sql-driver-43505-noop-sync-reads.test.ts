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
