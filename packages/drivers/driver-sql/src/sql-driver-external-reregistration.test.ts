// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43047] Registering an external object again replaces its whole binding.
 *
 * `registerExternalObject` wrote the schema and the column map a definition
 * declares and never cleared them when the next one declares none. An object
 * whose `external.remoteSchema` was removed kept reading the table of the old
 * schema, with no error, until the process restarted; a removed `columnMap`
 * kept renaming columns.
 *
 * [#43780] An object registered as managed after it was external keeps nothing
 * of the old binding. It went on reading, writing and deleting in the old
 * remote table until the process restarted, also where the datasource refuses
 * the DDL of the object's own table.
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

describe('registering an external object as a managed one', () => {
  it.each(['pg', 'mysql2', 'mssql'])('%s: compiles the statement of an object that was never external', (client) => {
    const driver = open({ client, connection: { host: 'nowhere.invalid', server: 'nowhere.invalid' } });
    driver.registerExternalObject({ name: 'o', fields: FIELDS, external: { remoteName: 'customers', remoteSchema: 'old' } });
    driver.registerObjectMetadata([{ name: 'o', fields: FIELDS }]);
    expect(driver.compiled('o')).toBe(driver.compiled('never').replace('never', 'o'));
  });

  it.each([{ remoteName: 'customers' }, { remoteName: 'customers', columnMap: { full_name: 'name' } }])(
    'reads, writes and deletes in its own table at once: %j',
    async (external) => {
      const driver = sqlite();
      await driver.getKnex().raw('create table customers (id text primary key, name text, full_name text)');
      await driver.getKnex().raw("insert into customers values ('r1', 'remote', 'remote')");
      driver.registerExternalObject({ name: 'o', fields: FIELDS, external });
      expect(await driver.count('o', {} as never, BYPASS)).toBe(1);

      await driver.syncSchema('o', { name: 'o', fields: FIELDS });
      expect(await driver.find('o', {} as never, BYPASS)).toEqual([]);
      await driver.create('o', { id: 'n1', name: 'new' }, BYPASS);
      await driver.update('o', 'n1', { name: 'changed' }, BYPASS);
      expect(await driver.delete('o', 'r1', BYPASS)).toBe(false);
      expect((await driver.find('o', { where: { name: 'changed' } } as never, BYPASS)).map((r: any) => r.id)).toEqual(['n1']);
      expect(await driver.getKnex()('customers').select()).toEqual([{ id: 'r1', name: 'remote', full_name: 'remote' }]);
    },
  );

  it("schemaMode 'external': the refused sync still ends the use of the remote table", async () => {
    const driver = open({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
      schemaMode: 'external',
    });
    await driver.getKnex().raw('create table customers (id text primary key, name text)');
    await driver.getKnex().raw("insert into customers values ('r1', 'remote')");
    driver.registerExternalObject({ name: 'o', fields: FIELDS, external: { remoteName: 'customers' } });

    await expect(driver.syncSchema('o', { name: 'o', fields: FIELDS })).rejects.toMatchObject({
      code: 'EXTERNAL_SCHEMA_MODE_VIOLATION',
    });
    await expect(driver.find('o', {} as never, BYPASS)).rejects.toMatchObject({ code: 'DATABASE_ERROR' });
    await expect(driver.create('o', { id: 'n1', name: 'new' }, BYPASS)).rejects.toThrow(/no such table: o/);
    await expect(driver.delete('o', 'r1', BYPASS)).rejects.toThrow(/no such table: o/);
    expect(await driver.getKnex()('customers').select()).toEqual([{ id: 'r1', name: 'remote' }]);
  });

  it('gives the old table up, to another object still bound to it if there is one', () => {
    const driver = sqlite();
    driver.registerExternalObject({ name: 'stays', fields: FIELDS, external: { remoteName: 'customers' } });
    driver.registerExternalObject({ name: 'o', fields: FIELDS, external: { remoteName: 'customers' } });
    driver.registerObjectMetadata([{ name: 'o', fields: FIELDS }]);
    expect(driver.owner('customers')).toBe('stays');
    driver.registerObjectMetadata([{ name: 'stays', fields: FIELDS }]);
    expect(driver.owner('customers')).toBeUndefined();
  });

  it('forgets what was read from the old table, for that object only', () => {
    const driver = sqlite();
    for (const reading of driver.catalogReadings()) {
      reading.set('o', new Set(['old']));
      reading.set('other', new Set(['kept']));
    }
    driver.registerObjectMetadata([{ name: 'o', fields: FIELDS }]);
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

    it('as a managed object, uses its own table and leaves the remote rows alone', async () => {
      const name = 'os43780_own';
      await driver.execute(`drop table if exists ${name}`);
      driver.registerExternalObject({ name, fields: FIELDS, external: { remoteName: 'os43047_t', remoteSchema: OFF_PATH } });
      expect(await driver.count(name, {} as never, BYPASS)).toBe(1);
      await driver.syncSchema(name, { name, fields: FIELDS });
      try {
        await driver.create(name, { id: '3', name: 'own' }, BYPASS);
        expect(await driver.delete(name, '2', BYPASS)).toBe(false);
        expect((await driver.find(name, {} as never, BYPASS)).map((r: any) => r.name)).toEqual(['own']);
        expect(await driver.getKnex().withSchema(OFF_PATH).from('os43047_t').select()).toEqual([{ id: 2, name: 'old' }]);
      } finally {
        await driver.execute(`drop table if exists ${name}`);
      }
    });
  });
}

declareDialectCell(PG_CELL, 'external object re-registration', declareLiveSuite);
