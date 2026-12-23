// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Introspection of PostgreSQL tables whose names must be quoted: an upper-case
 * letter, a space, a dot, and a double quote, which quoting must escape.
 *
 * `introspectPrimaryKeys` bound the raw catalog name into `?::regclass`, which
 * parses it as an identifier: `ERP_ORDERS` folded to `erp_orders`, the read
 * threw, and `introspectSchema` failed for the whole database because of one
 * table. `introspectIndexes` passed the same raw name to `to_regclass(?)`,
 * which answers NULL, so such a table reported no index. With a lower-case
 * twin beside it, both answered with the TWIN's key.
 *
 * PostgreSQL only: the other arms compare the name as data or read it another
 * way, and none of them casts it to a relation.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { SqlDriver } from '../src/index.js';
import {
  PG_CELL,
  currentLiveSchema,
  declareDialectCell,
  type DialectCell,
} from './live-dialect-matrix.testkit.js';

const MATRIX = 'introspection of table names that need quoting';

/** A schema that is on no session's `search_path`; reached by `schema.table` only. */
const OFF_PATH = 'os42872_Off';

/** The read helpers are `protected`; this is the narrowest way to reach them. */
class ProbeDriver extends SqlDriver {
  /** Runs before the primary-key read of each table `introspectSchema` lists. */
  beforePrimaryKeys?: (table: string) => Promise<void>;

  primaryKeys(table: string) {
    return this.introspectPrimaryKeys(table);
  }
  indexes(table: string) {
    return this.introspectIndexes(table);
  }
  protected override async introspectPrimaryKeys(
    ...args: Parameters<SqlDriver['introspectPrimaryKeys']>
  ): Promise<string[]> {
    await this.beforePrimaryKeys?.(args[0]);
    return super.introspectPrimaryKeys(...args);
  }
}

/** Each table's key is declared out of column order, so a key read as columns shows. */
const QUOTED: ReadonlyArray<{ what: string; name: string }> = [
  { what: 'an upper-case letter', name: 'ERP_ORDERS' },
  { what: 'a space', name: 'order items' },
  { what: 'a dot', name: 'erp.lines' },
  { what: 'a double quote', name: 'odd"name' },
];

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;

function declareQuotedNameSuite(cell: DialectCell): void {
  describe(`introspection of table names that need quoting — ${cell.label}`, () => {
    let driver: ProbeDriver;
    let here: string;

    beforeAll(async () => {
      here = currentLiveSchema();
      driver = new ProbeDriver(cell.config());
      await driver.execute(`drop schema if exists ${q(OFF_PATH)} cascade`);
      await driver.execute(`create schema ${q(OFF_PATH)}`);
      for (const [i, { name }] of QUOTED.entries()) {
        await driver.execute(`drop table if exists ${q(name)} cascade`);
        await driver.execute(
          `create table ${q(name)} (region text, code integer, note text, primary key (code, region))`,
        );
        await driver.execute(`create index q42872_note_${i} on ${q(name)} (note)`);
      }
      // A pair that differs by case only: folding answers one with the other's key.
      await driver.execute(`drop table if exists "Twin", twin cascade`);
      await driver.execute(`create table "Twin" ("Upper" integer primary key)`);
      await driver.execute(`create table twin (lower_id integer primary key)`);
      await driver.execute(`create table ${q(OFF_PATH)}."Cust" ("Num" integer primary key)`);
    });

    afterAll(async () => {
      await driver.execute(`drop schema if exists ${q(OFF_PATH)} cascade`).catch(() => {});
      for (const { name } of QUOTED) {
        await driver.execute(`drop table if exists ${q(name)} cascade`).catch(() => {});
      }
      await driver.execute(`drop table if exists "Twin", twin cascade`).catch(() => {});
      await driver.disconnect().catch(() => {});
    });

    it('lists every table, each with its columns and primary key', async () => {
      const { tables } = await driver.introspectSchema();

      expect(Object.keys(tables).sort()).toEqual([...QUOTED.map((t) => t.name), 'Twin', 'twin'].sort());
      for (const { name } of QUOTED) {
        expect(tables[name].primaryKeys, name).toEqual(['code', 'region']);
        expect(tables[name].columns.map((c) => [c.name, c.primaryKey]), name).toEqual([
          ['region', true],
          ['code', true],
          ['note', false],
        ]);
      }
      // [#42915] Only the table whose own name contains a dot is marked.
      expect(Object.values(tables).filter((t) => 'ownName' in t).map((t) => t.ownName)).toEqual(['erp.lines']);
      // [#43039] Each names the schema it was read from, which the bare name leaves out.
      expect(new Set(Object.values(tables).map((t) => t.ownSchema))).toEqual(new Set([here]));
    });

    it.each(QUOTED.map((t, i) => ({ ...t, i })))('reads the indexes of a table with $what in its name', async ({ name, i }) => {
      const indexes = await driver.indexes(name);

      expect(indexes.filter((x) => x.primary).map((x) => x.columns)).toEqual([['code', 'region']]);
      expect(indexes.filter((x) => !x.primary).map((x) => [x.name, x.columns])).toEqual([
        [`q42872_note_${i}`, ['note']],
      ]);
    });

    it('never answers for a table that differs by case only', async () => {
      expect(await driver.primaryKeys('Twin')).toEqual(['Upper']);
      expect(await driver.primaryKeys('twin')).toEqual(['lower_id']);
      expect((await driver.indexes('Twin')).map((x) => x.columns)).toEqual([['Upper']]);
      expect((await driver.indexes('twin')).map((x) => x.columns)).toEqual([['lower_id']]);
    });

    it('reads a `schema.table` argument in the schema it names', async () => {
      // Not on the path: only the qualified spelling can reach the first one.
      expect(await driver.primaryKeys(`${OFF_PATH}.Cust`)).toEqual(['Num']);
      expect((await driver.indexes(`${OFF_PATH}.Cust`)).map((x) => x.columns)).toEqual([['Num']]);
      expect(await driver.primaryKeys(`${here}.twin`)).toEqual(['lower_id']);
    });

    it('reads a table that does not exist as before: no key is an error, no index is an empty list', async () => {
      await expect(driver.primaryKeys('No_Such')).rejects.toMatchObject({ code: '42P01' });
      expect(await driver.indexes('No_Such')).toEqual([]);
    });

    it('names the table it could not read, instead of leaving it out', async () => {
      // A table dropped between the listing and its own read: a real failed
      // read, on the live server.
      const other = new SqlDriver(cell.config());
      await other.execute(`create table "Gone" (id integer primary key)`);
      driver.beforePrimaryKeys = async (table) => {
        if (table === 'Gone') await other.execute(`drop table "Gone"`);
      };
      try {
        const thrown: any = await driver.introspectSchema().then(
          () => undefined,
          (e) => e,
        );
        expect(thrown, 'a table that could not be read must not be left out of a success').toBeDefined();
        expect({ code: thrown.code, status: thrown.status }).toEqual({ code: 'DATABASE_ERROR', status: 500 });
        expect(thrown.message).toContain(`'Gone'`);
        expect(thrown.message).not.toMatch(/select/i);
        expect(thrown.cause).toMatchObject({ code: '42P01' });
      } finally {
        driver.beforePrimaryKeys = undefined;
        await other.execute(`drop table if exists "Gone"`).catch(() => {});
        await other.disconnect().catch(() => {});
      }
    });
  });
}

declareDialectCell(PG_CELL, MATRIX, declareQuotedNameSuite);
