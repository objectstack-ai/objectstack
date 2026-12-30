// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45965] Which server answers a MySQL client. The driver says it from `connect()`
 * on, and what it declares follows the server and not the client's name.
 */

import type { Knex } from 'knex';
import { afterEach, describe, expect, it } from 'vitest';
import { SqlDriver, type SqlDriverConfig } from './sql-driver.js';
import { mysqlServerProduct } from './mysql-server-identity.js';
import { declareDialectCell, MYSQL_CELL } from './live-dialect-matrix.testkit.js';

describe('the product behind VERSION() and @@version_comment (#45965)', () => {
  it.each([
    ['8.0.46', 'MySQL Community Server - GPL', 'mysql'],
    ['8.4.13', 'MySQL Community Server - GPL', 'mysql'],
    ['8.0.35-27', 'Percona Server (GPL), Release 27', 'mysql'],
    ['8.0.39-google', '(Google)', 'mysql'],
    ['5.7.44-log', 'MySQL Community Server (GPL)', 'mysql'],
    ['11.4.14-MariaDB-ubu2404', 'mariadb.org binary distribution', 'mariadb'],
    ['8.0.11-TiDB-v8.5.0', 'TiDB Server (Apache License 2.0) Community Edition, MySQL 8.0 compatible', 'other'],
    // TiDB with `server-version` set answers any version it was given.
    ['8.0.46', 'TiDB Server (Apache License 2.0) Community Edition, MySQL 8.0 compatible', 'other'],
    ['8.0.30-Vitess', 'Version: 21.0.0', 'other'],
    ['', '', 'other'],
    [undefined, undefined, 'other'],
  ])('%s · %s: %s', (version, comment, product) => expect(mysqlServerProduct(version, comment)).toBe(product));
});

/** A MySQL driver whose server answers `version` and `comment` to every statement. */
function driverOn(version: string, comment: string): SqlDriver {
  return answering(async () => [[{ sv: version, vc: comment }], []]);
}

function answering(raw: (sql: string) => Promise<unknown>): SqlDriver {
  const driver = new SqlDriver({ client: 'mysql2', connection: {} } as SqlDriverConfig);
  const { client } = (driver as unknown as { knex: Knex }).knex;
  (driver as unknown as { knex: unknown }).knex = { client, raw, destroy: () => client.destroy() };
  return driver;
}

describe('what a MySQL driver declares (#45965)', () => {
  let driver: SqlDriver | undefined;
  afterEach(() => driver?.disconnect());

  it.each([
    ['8.0.46', 'MySQL Community Server - GPL', 'mysql', true],
    ['5.7.44-log', 'MySQL Community Server (GPL)', 'mysql', false],
    ['11.4.14-MariaDB', 'mariadb.org binary distribution', 'mariadb', true],
    ['10.5.29-MariaDB', 'mariadb.org binary distribution', 'mariadb', false],
    ['8.0.46', 'TiDB Server (Apache License 2.0) Community Edition', 'other', false],
  ])('%s · %s: product %s, skipLockedRows %s', async (version, comment, product, skips) => {
    driver = driverOn(version, comment);
    // Before `connect()` no server has answered: the bit speaks for the driver.
    expect(driver.serverProduct).toBeUndefined();
    expect(driver.supports.skipLockedRows).toBe(true);
    await driver.connect();
    expect(driver.serverProduct).toBe(product);
    expect(driver.supports.skipLockedRows).toBe(skips);
  });

  it.each([
    ['PROTOCOL_CONNECTION_LOST', undefined],
    ['ER_SERVER_SHUTDOWN', '08S01'],
  ])('a connect that loses the server at the question fails: %s', async (code, sqlState) => {
    const lost = Object.assign(new Error('Connection lost'), { code, sqlState });
    driver = answering(async (sql) => { if (/version/i.test(sql)) throw lost; return [[], []]; });
    await expect(driver.connect()).rejects.toBe(lost);
    expect(driver.serverProduct).toBeUndefined();
  });

  it('a server that refuses the question is another product, and the connect holds', async () => {
    const refused = Object.assign(new Error('Unknown system variable'), { code: 'ER_UNKNOWN_SYSTEM_VARIABLE', sqlState: 'HY000' });
    driver = answering(async (sql) => { if (/version/i.test(sql)) throw refused; return [[], []]; });
    await driver.connect();
    expect(driver.serverProduct).toBe('other');
    expect(driver.supports.skipLockedRows).toBe(false);
  });

  it('window functions are asked for by running one, whatever the version says (#47173)', async () => {
    const refused = Object.assign(new Error('You have an error in your SQL syntax'), { code: 'ER_PARSE_ERROR', sqlState: '42000' });
    for (const [version, has] of [['5.7.44-log', false], ['10.1.48-MariaDB', false], ['8.0.46', true], ['5.7.25-TiDB-v7.5.0', true]] as const) {
      const on = answering(async (sql) => { if (!has && /over \(/i.test(sql)) throw refused; return [[{ sv: version }], []]; });
      expect(on.serverWindowFunctions, 'before connect() it speaks for the driver').toBe(true);
      await on.connect();
      expect(on.serverWindowFunctions, version).toBe(has);
      await on.disconnect();
    }
    const lost = Object.assign(new Error('Connection lost'), { code: 'PROTOCOL_CONNECTION_LOST' });
    driver = answering(async (sql) => { if (/over \(/i.test(sql)) throw lost; return [[{ sv: '8.0.46' }], []]; });
    await expect(driver.connect()).rejects.toBe(lost);
  });

  it('another dialect names no product', async () => {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    expect(driver.serverProduct).toBeUndefined();
    expect(driver.serverWindowFunctions).toBe(true);
  });
});

declareDialectCell(MYSQL_CELL, 'the server names itself at connect (#45965)', (c) => {
  it('is MySQL, and skips held rows', async () => {
    const driver = new SqlDriver(c.config());
    try {
      await driver.connect();
      expect(driver.serverProduct).toBe('mysql');
      expect(driver.supports.skipLockedRows).toBe(true);
      expect(driver.serverWindowFunctions).toBe(true);
    } finally {
      await driver.disconnect();
    }
  });
});
