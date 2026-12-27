// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45055] An import stores the digits its columns declare, so a write into a
 * writable imported table that the source would round is refused.
 *
 * Driven through the HTTP doors on a real remote table: import, write, import
 * again. Before, `19.995` written to a `numeric(12,2)` column answered 201 and
 * PostgreSQL and MySQL stored 20.00.
 *
 * SQLite runs always. PostgreSQL and MySQL run where `OS_TEST_POSTGRES_URL` and
 * `OS_TEST_MYSQL_URL` name a server and are a named skip otherwise;
 * `OS_EXPECT_LIVE_DIALECT_MATRIX=1` turns that skip into a failure. Each live
 * cell has a database of its own: an import reads every table of the database, so
 * in a shared one it is refused when another test file drops a table (#46118).
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Plugin, PluginContext } from '@objectstack/core';
import { SqlDriver, type SqlDriverConfig } from '@objectstack/driver-sql';
import { ExternalDatasourceServicePlugin } from '@objectstack/service-datasource';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ownMysqlDatabase, ownPostgresDatabase, type OwnDatabase } from './live-database.testkit.js';

const DATASOURCE = 'erp_45055';
const TABLE = 'fed45055_invoices';

/** The digits of the bare `free numeric` column: MySQL gives it its own default, `decimal(10,0)`. */
const DIALECTS: ReadonlyArray<{ id: string; live?: { env: string; own: typeof ownPostgresDatabase }; free: object; config(at: string): SqlDriverConfig }> = [
  { id: 'sqlite', free: {}, config: (dir) => ({ client: 'better-sqlite3', connection: { filename: join(dir, 'remote.db') }, useNullAsDefault: true, schemaMode: 'external' }) },
  { id: 'postgres', live: { env: 'OS_TEST_POSTGRES_URL', own: ownPostgresDatabase }, free: {}, config: (url) => ({ client: 'pg', connection: url, schemaMode: 'external' }) },
  { id: 'mysql', live: { env: 'OS_TEST_MYSQL_URL', own: ownMysqlDatabase }, free: { precision: 10, scale: 0 }, config: (url) => ({ client: 'mysql2', connection: url, schemaMode: 'external' }) },
];

/** The driver under the datasource's own name, which is how the engine resolves a plugin-registered one. */
class RemoteDriver extends SqlDriver {
  override name = DATASOURCE;
}

for (const dialect of DIALECTS) {
  const { live } = dialect;
  if (live && !process.env[live.env]) {
    const declare = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1' ? it : it.skip;
    declare(`[#45055] ${dialect.id}: ${live.env} names no server, the cell did not run`, () => {
      expect.fail(`OS_EXPECT_LIVE_DIALECT_MATRIX=1 but ${live.env} is unset`);
    });
    continue;
  }

  describe(`[#45055] a writable imported table keeps to the digits of its columns: ${dialect.id}`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'fed-45055-'));
    let database: OwnDatabase | undefined;
    let remote: SqlDriver;
    let stack: VerifyStack;
    let token = '';
    let object = '';

    const raw = (sql: string): Promise<any> => (remote as unknown as { knex: { raw(s: string): Promise<unknown> } }).knex.raw(sql);
    const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => {
      const res = await stack.apiAs(token, method, path, body);
      return { status: res.status, body: await res.json() };
    };
    const importTable = async (): Promise<any> => {
      const answer = await call('POST', `/datasources/${DATASOURCE}/external/tables/${TABLE}/import`, { writable: true });
      expect(answer.status, JSON.stringify(answer.body)).toBe(201);
      return answer.body.data.object;
    };
    const storedFields = async (): Promise<Record<string, Record<string, unknown>>> =>
      (await call('GET', `/meta/object/${object}`)).body.item.fields;
    /** The rows of the remote table, read past the platform. */
    const remoteRows = async (): Promise<any[]> => {
      const answer = await raw(`SELECT id, title, amount FROM ${TABLE} ORDER BY id`);
      return answer.rows ?? (Array.isArray(answer[0]) ? answer[0] : answer);
    };

    beforeAll(async () => {
      if (live) database = await live.own(process.env[live.env]!, import.meta.url);
      remote = new RemoteDriver(dialect.config(database?.url ?? dir));
      await remote.connect();
      await raw(`CREATE TABLE ${TABLE} (id varchar(40) NOT NULL PRIMARY KEY, title varchar(40), amount numeric(12,2), whole numeric(10,0), free numeric, qty integer)`);
      const driverPlugin: Plugin = {
        name: 'com.dogfood.driver-erp-45055',
        version: '1.0.0',
        init: async (ctx: PluginContext) => { ctx.registerService(`driver.${DATASOURCE}`, remote); },
      };
      stack = await bootStack({
        manifest: { id: 'com.dogfood.fed45055', namespace: 'fed45055', name: 'Imported digits', version: '1.0.0', type: 'app' },
        datasources: [{
          name: DATASOURCE, label: 'ERP', driver: DATASOURCE, schemaMode: 'external', config: {},
          external: { allowWrites: true, validation: { onMismatch: 'warn', checkOnBoot: false } },
        }],
        plugins: [driverPlugin],
      } as never, { extraPlugins: [new ExternalDatasourceServicePlugin()] } as never);
      token = await stack.signIn();
      const imported = await importTable();
      object = imported.name;
      expect(imported.review).toEqual([]);
    }, 180_000);

    afterAll(async () => {
      await stack?.stop?.();
      await remote?.disconnect().catch(() => undefined);
      await database?.drop();
      rmSync(dir, { recursive: true, force: true });
    });

    it('the stored object carries them', async () => {
      const fields = await storedFields();
      const digits = (name: string) => Object.fromEntries(Object.entries(fields[name]!).filter(([key]) => key === 'precision' || key === 'scale'));
      expect(digits('amount')).toEqual({ precision: 12, scale: 2 });
      expect(digits('whole')).toEqual({ precision: 10, scale: 0 });
      expect(digits('qty')).toEqual({ scale: 0 });
      expect(digits('free')).toEqual(dialect.free);
    });

    it('a value that fits is written', async () => {
      const created = await call('POST', `/data/${object}`, { title: 'fits', amount: 19.99, whole: 7, qty: 3 });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect((await remoteRows()).filter((r) => r.title === 'fits').map((r) => Number(r.amount))).toEqual([19.99]);
    });

    it.each([
      ['amount', 19.995, 'max_scale', { scale: 2 }],
      ['amount', 0.1 * 3, 'max_scale', { scale: 2 }],
      ['amount', 12345678901.5, 'max_precision', { precision: 12 }],
      ['whole', 4.5, 'max_scale', { scale: 0 }],
      ['qty', 1.5, 'max_scale', { scale: 0 }],
    ])('%s = %d is refused with %s, and nothing reaches the source', async (field, value, code, constraint) => {
      const before = await remoteRows();
      const refused = await call('POST', `/data/${object}`, { title: 'refused', [field]: value });
      expect(refused.status, JSON.stringify(refused.body)).toBe(400);
      expect(refused.body).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field, code, constraint }] });
      expect(await remoteRows()).toEqual(before);

      const { id } = before.find((r) => r.title === 'fits');
      expect((await call('PATCH', `/data/${object}/${id}`, { [field]: value })).status).toBe(400);
      expect(await remoteRows()).toEqual(before);
    });

    it('an object imported before the digits were stored takes any value until it is imported again, which names them', async () => {
      const { item } = (await call('GET', `/meta/object/${object}`)).body;
      const fields = Object.fromEntries(
        Object.entries(item.fields as Record<string, Record<string, unknown>>).map(([name, { precision: _p, scale: _s, ...rest }]) => [name, rest]),
      );
      const put = await call('PUT', `/meta/object/${object}`, { name: object, label: item.label, datasource: item.datasource, external: item.external, sharingModel: item.sharingModel, fields });
      expect(put.status, JSON.stringify(put.body)).toBe(200);
      const long = await call('POST', `/data/${object}`, { title: 'long', amount: 19.995 });
      expect(long.status, JSON.stringify(long.body)).toBe(201);
      const { id, amount } = (await remoteRows()).find((r) => r.title === 'long');
      expect(Number(amount)).toBe(dialect.id === 'sqlite' ? 19.995 : 20);

      const limited = ['amount', 'whole', ...(Object.keys(dialect.free).length > 0 ? ['free'] : []), 'qty'];
      expect((await importTable()).review.map((r: { column: string }) => r.column)).toEqual(limited);
      expect((await importTable()).review).toEqual([]);

      // The value stored before stays, and does not stop a save of another field.
      const edited = await call('PATCH', `/data/${object}/${id}`, { title: 'long, renamed' });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect((await remoteRows()).find((r) => r.id === id)).toMatchObject({ title: 'long, renamed', amount });
      expect((await call('PATCH', `/data/${object}/${id}`, { amount: 19.995 })).status).toBe(400);
    });
  });
}
