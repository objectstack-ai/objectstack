// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46606] A connect to a database that does not exist creates it only for a
 * `managed` datasource. An `external` or `validate-only` one is a guest on the
 * server: its connect fails with the server's own answer, and nothing is made.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import knexFactory from 'knex';
import type { Knex } from 'knex';
import { SqlDriver } from './index.js';
import { MYSQL_CELL, PG_CELL, declareDialectCell, mysqlUrlForSchema } from './live-dialect-matrix.testkit.js';

/** Outside the per-file schema: the database these cases must not find, or create and drop. */
const ABSENT = 'os46606_absent';

const SERVERS = [
  {
    cell: PG_CELL,
    client: 'pg',
    code: '3D000',
    answer: `database "${ABSENT}" does not exist`,
    adminUrl: (url: string) => url,
    list: 'SELECT datname AS name FROM pg_database WHERE datname = ?',
  },
  {
    cell: MYSQL_CELL,
    client: 'mysql2',
    code: 'ER_BAD_DB_ERROR',
    answer: `Unknown database '${ABSENT}'`,
    adminUrl: (url: string) => mysqlUrlForSchema(url, ''),
    list: 'SELECT SCHEMA_NAME AS name FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?',
  },
] as const;

for (const server of SERVERS) {
  declareDialectCell(server.cell, 'absent database and schemaMode (#46606)', (cell) => {
    describe(`[#46606] a connect to a database that is not there (live ${cell.id})`, () => {
      let admin: Knex;
      const drop = () => admin.raw(`DROP DATABASE IF EXISTS ${ABSENT}`);
      const exists = async () => {
        const res: any = await admin.raw(server.list, [ABSENT]);
        return (Array.isArray(res?.[0]) ? res[0] : res.rows).length === 1;
      };
      const urlForm = () => {
        const url = new URL(cell.url!);
        url.pathname = `/${ABSENT}`;
        return url.toString();
      };
      const fieldForm = () => {
        const url = new URL(cell.url!);
        return {
          host: url.hostname,
          port: Number(url.port),
          user: decodeURIComponent(url.username),
          password: decodeURIComponent(url.password),
          database: ABSENT,
        };
      };
      const connect = async (connection: unknown, schemaMode?: string) => {
        const driver = new SqlDriver({
          client: server.client, connection, pool: { min: 0, max: 1 }, ...(schemaMode ? { schemaMode } : {}),
        } as never);
        try {
          await driver.connect();
        } finally {
          await driver.disconnect();
        }
      };

      beforeAll(async () => {
        admin = knexFactory({ client: server.client, connection: server.adminUrl(cell.url!), pool: { min: 0, max: 1 } });
        await drop();
      });
      afterAll(async () => {
        await drop().catch(() => {});
        await admin.destroy();
      });

      for (const [form, connection] of [['URL', urlForm], ['fields', fieldForm]] as const) {
        for (const mode of ['external', 'validate-only']) {
          it(`${mode}, ${form}: fails with the server's answer and creates nothing`, async () => {
            const failure = await connect(connection(), mode).then(() => undefined, (e) => e);
            expect(failure).toMatchObject({ code: server.code });
            expect(failure.message).toContain(server.answer);
            expect(await exists()).toBe(false);
          });
        }

        it(`CONTROL: managed, ${form}: the database is created`, async () => {
          await connect(connection());
          expect(await exists()).toBe(true);
          await drop();
        });
      }
    });
  });
}
