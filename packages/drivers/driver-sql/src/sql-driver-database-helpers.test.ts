// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42112] The character set of a database the driver creates on the MySQL
 * family, and what that means for the tables it then creates.
 *
 * The first block is pure: the statement text. The second runs on the live
 * MySQL cell only (the statement is MySQL-family DDL; SQLite has no databases
 * to create and PostgreSQL's statement is unchanged). It does not depend on the
 * server's own default: every connection of its drivers sets the session's
 * `character_set_server` to `latin1` first, which is exactly the value a
 * `CREATE DATABASE` with no character set clause takes, so the pin reds on a
 * utf8mb4 server as well as on a latin1 one.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import knexFactory from 'knex';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import { createDatabaseStatement } from './sql-driver-database-helpers.js';
import { MYSQL_CELL, PG_CELL, declareDialectCell, mysqlUrlForSchema } from './live-dialect-matrix.testkit.js';
import { MARIADB_EXACT_TEXT_COLLATION, MYSQL_EXACT_TEXT_COLLATION } from './mysql-text-collation.js';

describe('createDatabaseStatement', () => {
  it('creates a MySQL-family database utf8mb4, naming no collation, and only if it does not exist', () => {
    expect(createDatabaseStatement('mysql', 'acme')).toBe('CREATE DATABASE IF NOT EXISTS `acme` CHARACTER SET utf8mb4');
  });

  it('leaves the PostgreSQL statement as it was', () => {
    expect(createDatabaseStatement('postgres', 'acme')).toBe('CREATE DATABASE "acme"');
  });

  it('quotes the name as one identifier, its quote character doubled', () => {
    expect(createDatabaseStatement('postgres', 'a"b')).toBe('CREATE DATABASE "a""b"');
    expect(createDatabaseStatement('postgres', 'my db`1')).toBe('CREATE DATABASE "my db`1"');
    expect(createDatabaseStatement('mysql', 'a`b')).toBe('CREATE DATABASE IF NOT EXISTS `a``b` CHARACTER SET utf8mb4');
    expect(createDatabaseStatement('mysql', 'my db"1')).toBe('CREATE DATABASE IF NOT EXISTS `my db"1` CHARACTER SET utf8mb4');
  });

  it.each(['postgres', 'mysql'] as const)('%s: refuses an empty name and a name with a NUL character', (dialect) => {
    for (const name of ['', 'a\0b', undefined as unknown as string]) {
      expect(() => createDatabaseStatement(dialect, name)).toThrow(/names no database, or its name holds a NUL/);
    }
  });
});

for (const cell of [PG_CELL, MYSQL_CELL]) {
  const client = cell === PG_CELL ? 'pg' : 'mysql2';
  const q = cell === PG_CELL ? '"' : '`';
  const NAME = `os_created ${q}my db${q} é%41`;
  const quoted = q + NAME.split(q).join(q + q) + q;
  /** The live server's URL naming another database. */
  const urlOf = (database: string): string => {
    const url = new URL(cell.url!);
    url.pathname = `/${encodeURIComponent(database)}`;
    return url.toString();
  };
  const withDriver = async (connection: unknown, run: (driver: SqlDriver) => Promise<void>) => {
    const driver = new SqlDriver({ client, connection, pool: { min: 0, max: 1 } } as never);
    try {
      await run(driver);
    } finally {
      await driver.disconnect();
    }
  };

  declareDialectCell(cell, 'created database name', () => {
    describe(`the name of a database the driver creates (live ${cell.id})`, () => {
      let admin: Knex;
      beforeAll(async () => {
        admin = knexFactory({ client, connection: cell.url!, pool: { min: 0, max: 1 } });
        await admin.raw(`DROP DATABASE IF EXISTS ${quoted}`);
      });
      afterAll(async () => {
        await admin?.raw(`DROP DATABASE IF EXISTS ${quoted}`).catch(() => {});
        await admin?.destroy();
      });

      it('is the name the client itself connects to, in the URL form', () =>
        withDriver(urlOf(NAME), async (driver) => {
          await driver.connect();
          const [row] = rowsOf(await (driver as any).knex.raw(`select ${client === 'pg' ? 'current_database' : 'database'}() as name`));
          expect(row.name).toBe(NAME);
        }));

      it("CONTROL: a URL given beside other settings creates nothing and keeps the server's answer", () =>
        withDriver({ [client === 'pg' ? 'connectionString' : 'uri']: urlOf('os_created_never') }, async (driver) => {
          await expect(driver.connect()).rejects.toMatchObject({ code: client === 'pg' ? '3D000' : 'ER_BAD_DB_ERROR' });
        }));
    });
  });
}

/** Issue-prefixed, and outside the per-file schema: these are the databases the pins create and drop. */
const CREATED = 'os42112_created';
const EXISTING = 'os42112_existing';
const TABLE = 'os42112_text';

type Raw = { raw: (sql: string, bindings?: unknown[]) => Promise<unknown> };
const rowsOf = (res: any): any[] => (Array.isArray(res?.[0]) ? res[0] : (res?.rows ?? res ?? []));

/** Makes every connection of a pool answer as a latin1 server would, whatever the server's own default. */
const latin1Session = {
  afterCreate: (conn: { query: (sql: string, cb: (e?: unknown) => void) => void }, done: (e?: unknown, c?: unknown) => void) => {
    conn.query("SET SESSION character_set_server = 'latin1'", (e) => done(e, conn));
  },
};

const driverFor = (database: string): SqlDriver =>
  new SqlDriver({ client: 'mysql2', connection: mysqlUrlForSchema(MYSQL_CELL.url!, database), pool: { ...latin1Session } });

async function schemaCharset(knex: Raw, database: string): Promise<{ charset: string; collation: string } | undefined> {
  const row = rowsOf(await knex.raw(
    `SELECT DEFAULT_CHARACTER_SET_NAME AS s, DEFAULT_COLLATION_NAME AS k FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?`,
    [database],
  ))[0];
  return row ? { charset: String(row.s), collation: String(row.k) } : undefined;
}

declareDialectCell(MYSQL_CELL, 'created database character set (#42112)', () => {
  describe('[#42112] a database the driver creates on the MySQL family (live mysql)', () => {
    let admin: Knex;
    let created: SqlDriver | undefined;
    let existing: SqlDriver | undefined;
    let exact: string;
    let utf8mb4Default: string;

    beforeAll(async () => {
      admin = knexFactory({ client: 'mysql2', connection: mysqlUrlForSchema(MYSQL_CELL.url!, ''), pool: { min: 0, max: 1, ...latin1Session } });
      await admin.raw(`DROP DATABASE IF EXISTS \`${CREATED}\``);
      await admin.raw(`DROP DATABASE IF EXISTS \`${EXISTING}\``);
      const row = rowsOf(await admin.raw(
        `SELECT VERSION() AS sv, @@character_set_server AS cs,
           (SELECT COLLATION_NAME FROM information_schema.COLLATIONS WHERE CHARACTER_SET_NAME = 'utf8mb4' AND IS_DEFAULT = 'Yes') AS d`,
      ))[0];
      // CONTROL: the session answers latin1, so a statement without the clause would create a latin1 database here.
      expect(String(row.cs)).toBe('latin1');
      exact = /mariadb/i.test(String(row.sv)) ? MARIADB_EXACT_TEXT_COLLATION : MYSQL_EXACT_TEXT_COLLATION;
      utf8mb4Default = String(row.d);
    });

    afterAll(async () => {
      await created?.disconnect?.();
      await existing?.disconnect?.();
      await admin?.raw(`DROP DATABASE IF EXISTS \`${CREATED}\``).catch(() => {});
      await admin?.raw(`DROP DATABASE IF EXISTS \`${EXISTING}\``).catch(() => {});
      await admin?.destroy();
    });

    it("is created utf8mb4, with the server's own default collation for utf8mb4", async () => {
      expect(await schemaCharset(admin, CREATED)).toBeUndefined();
      created = driverFor(CREATED);
      await created.connect();
      expect(await schemaCharset(admin, CREATED)).toEqual({ charset: 'utf8mb4', collation: utf8mb4Default });
    });

    it('so a table the driver then creates there carries the exact text collation', async () => {
      await created!.initObjects([{ name: TABLE, fields: { name: { type: 'text', maxLength: 100 } } }]);
      const row = rowsOf(await admin.raw(
        'SELECT TABLE_COLLATION AS k FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?',
        [CREATED, TABLE],
      ))[0];
      expect(String(row?.k)).toBe(exact);
    });

    it('CONTROL: a database that already exists keeps its character set', async () => {
      await admin.raw(`CREATE DATABASE \`${EXISTING}\` CHARACTER SET latin1`);
      existing = driverFor(EXISTING);
      await existing.connect();
      // Asked directly too: the statement itself never alters an existing database.
      await (existing as unknown as { createDatabase(): Promise<void> }).createDatabase();
      expect((await schemaCharset(admin, EXISTING))?.charset).toBe('latin1');
    });
  });
});
