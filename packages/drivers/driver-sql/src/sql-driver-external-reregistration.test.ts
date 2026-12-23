// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43047] Registering an external object again replaces its whole binding.
 *
 * `registerExternalObject` wrote the schema and the column map a definition
 * declares and never cleared them when the next one declares none. An object
 * whose `external.remoteSchema` was removed kept reading the table of the old
 * schema, with no error, until the process restarted; a removed `columnMap`
 * kept renaming columns.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SqlDriver } from '../src/index.js';
import { PG_CELL, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const BYPASS = { bypassTenantAudit: true };

/** The bookkeeping is `protected`; this is the narrowest way to reach it. */
class ProbeDriver extends SqlDriver {
  compiled(object: string): string {
    return this.getBuilder(object).toSQL().sql;
  }
  owner(table: string): string | undefined {
    return this.objectByPhysicalTable[table];
  }
  catalogReadings() {
    return [this.mssqlPagingKeyByObject, this.mssqlGuidColumnsByObject, this.oracleRawUuidFieldsByObject] as Map<string, unknown>[];
  }
}

const opened: SqlDriver[] = [];
afterEach(async () => {
  while (opened.length) await opened.pop()!.getKnex().destroy();
});

function open(config: Record<string, unknown>): ProbeDriver {
  const driver = new ProbeDriver(config as never);
  opened.push(driver);
  return driver;
}

const sqlite = () =>
  open({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });

const FIELDS = { name: { type: 'text' } };

describe('registering an external object again', () => {
  it.each(['pg', 'mysql2', 'mssql'])('%s: without remoteSchema, leaves the old schema out of the statement', (client) => {
    const driver = open({ client, connection: { host: 'nowhere.invalid', server: 'nowhere.invalid' } });
    driver.registerExternalObject({ name: 'once', fields: FIELDS, external: { remoteName: 'customers' } });
    driver.registerExternalObject({ name: 'o', fields: FIELDS, external: { remoteName: 'customers', remoteSchema: 'old' } });
    expect(driver.compiled('o')).toContain('old');

    driver.registerExternalObject({ name: 'o', fields: FIELDS, external: { remoteName: 'customers' } });
    expect(driver.compiled('o')).toBe(driver.compiled('once'));
  });

  it('without columnMap, reads and filters by the columns the table has', async () => {
    const driver = sqlite();
    await driver.getKnex().raw('create table customers (id integer primary key, name text, full_name text)');
    await driver.getKnex().raw("insert into customers values (1, 'own', 'mapped')");
    const register = (external: Record<string, unknown>) =>
      driver.registerExternalObject({ name: 'o', fields: FIELDS, external: { remoteName: 'customers', ...external } });
    const names = async (value: string) =>
      (await driver.find('o', { where: { name: value } } as never, BYPASS)).map((r: any) => r.name);

    register({ columnMap: { full_name: 'name' } });
    expect(await names('mapped')).toEqual(['mapped']);
    register({});
    expect(await names('own')).toEqual(['own']);
    expect(await names('mapped')).toEqual([]);
  });

  it('without remoteName, reads the table named after the object, and gives the old table up', async () => {
    const driver = sqlite();
    driver.registerExternalObject({ name: 'o', fields: FIELDS, external: { remoteName: 'customers' } });
    expect(driver.owner('customers')).toBe('o');
    driver.registerExternalObject({ name: 'o', fields: FIELDS, external: {} });
    expect(driver.compiled('o')).toContain('`o`');
    expect(driver.owner('customers')).toBeUndefined();
    expect(driver.owner('o')).toBe('o');
  });

  it('hands the old table to another object still bound to it', () => {
    const driver = sqlite();
    driver.registerExternalObject({ name: 'stays', fields: FIELDS, external: { remoteName: 'customers' } });
    driver.registerExternalObject({ name: 'moves', fields: FIELDS, external: { remoteName: 'customers' } });
    driver.registerExternalObject({ name: 'moves', fields: FIELDS, external: { remoteName: 'clients' } });
    expect(driver.owner('customers')).toBe('stays');
    expect(driver.owner('clients')).toBe('moves');
  });

  it('forgets what was read from the old table, for that object only', () => {
    const driver = sqlite();
    for (const reading of driver.catalogReadings()) {
      reading.set('o', new Set(['old']));
      reading.set('other', new Set(['kept']));
    }
    driver.registerExternalObject({ name: 'o', fields: FIELDS, external: { remoteName: 'clients' } });
    expect(driver.catalogReadings().map((reading) => [...reading.keys()])).toEqual([['other'], ['other'], ['other']]);
  });
});

function declareLiveSuite(cell: DialectCell): void {
  describe(`registering an external object again — ${cell.label}`, () => {
    const OFF_PATH = 'os43047_old';
    let driver: SqlDriver;

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      await driver.execute(`drop schema if exists ${OFF_PATH} cascade`);
      await driver.execute(`create schema ${OFF_PATH}`);
      await driver.execute('drop table if exists os43047_t');
      await driver.execute('create table os43047_t (id integer primary key, name text)');
      await driver.execute(`create table ${OFF_PATH}.os43047_t (id integer primary key, name text)`);
      await driver.execute("insert into os43047_t values (1, 'new')");
      await driver.execute(`insert into ${OFF_PATH}.os43047_t values (2, 'old')`);
    });

    afterAll(async () => {
      await driver.execute(`drop schema if exists ${OFF_PATH} cascade`).catch(() => {});
      await driver.execute('drop table if exists os43047_t').catch(() => {});
      await driver.disconnect().catch(() => {});
    });

    it('reads the rows of the table it now names', async () => {
      const read = async (external: Record<string, unknown>) => {
        driver.registerExternalObject({ name: 'o', fields: FIELDS, external: { remoteName: 'os43047_t', ...external } });
        return (await driver.find('o', {} as never, BYPASS)).map((r: any) => r.name);
      };
      expect(await read({ remoteSchema: OFF_PATH })).toEqual(['old']);
      expect(await read({})).toEqual(['new']);
    });
  });
}

declareDialectCell(PG_CELL, 'external object re-registration', declareLiveSuite);
