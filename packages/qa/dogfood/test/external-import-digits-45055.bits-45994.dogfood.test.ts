// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45994] An external table with a `bit(8)` column, used through the HTTP doors
 * as it is imported: the column is a text field whose value is its bits, and a
 * record is found by them, searched, edited and created. Before, the import made
 * it a yes/no, whose filter was refused (PostgreSQL) or missed records (MySQL).
 *
 * An object imported before keeps its yes/no when its table is imported again,
 * and reads the bits once its field is saved as text, which the review asks for.
 *
 * PostgreSQL and MySQL run where `OS_TEST_POSTGRES_URL` and `OS_TEST_MYSQL_URL`
 * name a server and are a named skip otherwise; `OS_EXPECT_LIVE_DIALECT_MATRIX=1`
 * turns that skip into a failure. SQLite has no such column.
 *
 * The name begins like `external-import-digits-45055`, what else an import takes from a
 * column's declared type, so the live step of CI that selects that file runs this one too.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Plugin, PluginContext } from '@objectstack/core';
import { SqlDriver, type SqlDriverConfig } from '@objectstack/driver-sql';
import { ExternalDatasourceServicePlugin } from '@objectstack/service-datasource';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ownMysqlDatabase, ownPostgresDatabase, type OwnDatabase } from './live-database.testkit.js';

const DATASOURCE = 'erp_45994';
const DIALECTS = [
  { id: 'postgres', env: 'OS_TEST_POSTGRES_URL', own: ownPostgresDatabase, client: 'pg' },
  { id: 'mysql', env: 'OS_TEST_MYSQL_URL', own: ownMysqlDatabase, client: 'mysql2' },
] as const;

/** The driver under the datasource's own name, which is how the engine resolves a plugin-registered one. */
class RemoteDriver extends SqlDriver {
  override name = DATASOURCE;
}

for (const dialect of DIALECTS) {
  if (!process.env[dialect.env]) {
    const declare = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1' ? it : it.skip;
    declare(`[#45994] ${dialect.id}: ${dialect.env} names no server, the cell did not run`, () => {
      expect.fail(`OS_EXPECT_LIVE_DIALECT_MATRIX=1 but ${dialect.env} is unset`);
    });
    continue;
  }

  describe(`[#45994] an imported table with a wide bit column: ${dialect.id}`, () => {
    let database: OwnDatabase;
    let remote: SqlDriver;
    let stack: VerifyStack;
    let token = '';

    const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => {
      const res = await stack.apiAs(token, method, path, body);
      return { status: res.status, body: await res.json() };
    };
    const importParts = async (opts: Record<string, unknown> = {}): Promise<any> => {
      const answer = await call('POST', `/datasources/${DATASOURCE}/external/tables/parts/import`, { writable: true, ...opts });
      expect(answer.status, JSON.stringify(answer.body)).toBe(201);
      return answer.body.data.object;
    };
    const query = async (object: string, body: Record<string, unknown>): Promise<any[]> => {
      const answer = await call('POST', `/data/${object}/query`, { orderBy: [{ field: 'id', order: 'asc' }], ...body });
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      return answer.body.records;
    };
    const ids = async (object: string, body: Record<string, unknown>) => (await query(object, body)).map((row) => row.id);

    beforeAll(async () => {
      database = await dialect.own(process.env[dialect.env]!, import.meta.url);
      remote = new RemoteDriver({ client: dialect.client, connection: database.url, schemaMode: 'external' } as SqlDriverConfig);
      await remote.connect();
      const { knex } = remote as unknown as { knex: { raw(sql: string): Promise<unknown> } };
      await knex.raw('CREATE TABLE parts (id varchar(20) PRIMARY KEY, active bit(1), flags bit(8))');
      await knex.raw(`INSERT INTO parts VALUES ('a', b'1', b'00000101'), ('b', b'0', b'00000001'), ('c', null, null)`);
      const driverPlugin: Plugin = {
        name: 'com.dogfood.driver-erp-45994',
        version: '1.0.0',
        init: async (ctx: PluginContext) => { ctx.registerService(`driver.${DATASOURCE}`, remote); },
      };
      stack = await bootStack({
        manifest: { id: 'com.dogfood.fed45994', namespace: 'fed45994', name: 'Imported bits', version: '1.0.0', type: 'app' },
        datasources: [{
          name: DATASOURCE, label: 'ERP', driver: DATASOURCE, schemaMode: 'external', config: {},
          external: { allowWrites: true, validation: { onMismatch: 'warn', checkOnBoot: false } },
        }],
        plugins: [driverPlugin],
      } as never, { extraPlugins: [new ExternalDatasourceServicePlugin()] } as never);
      token = await stack.signIn();
    }, 180_000);

    afterAll(async () => {
      await stack?.stop?.();
      await remote?.disconnect().catch(() => undefined);
      await database?.drop();
    });

    it('the bits are text: read, filtered, searched, edited and created', async () => {
      const { name, definition } = await importParts();
      expect([definition.fields.active.type, definition.fields.flags.type]).toEqual(['boolean', 'text']);
      expect(await query(name, {})).toMatchObject([
        { id: 'a', active: true, flags: '00000101' }, { id: 'b', active: false, flags: '00000001' }, { id: 'c', active: null, flags: null },
      ]);
      expect(await ids(name, { where: { active: true } })).toEqual(['a']);
      expect(await ids(name, { where: { flags: '00000101' } })).toEqual(['a']);
      expect(await ids(name, { where: { flags: { $contains: '01' } } })).toEqual(['a', 'b']);
      expect(await ids(name, { where: { flags: { $ne: '00000101' } } })).toEqual(['b', 'c']);
      expect(await ids(name, { search: '0101' })).toEqual(['a']);

      const edit = await call('PATCH', `/data/${name}/b`, { flags: '00000011' });
      expect([edit.status, edit.body.record?.flags], JSON.stringify(edit.body)).toEqual([200, '00000011']);
      const made = await call('POST', `/data/${name}`, { id: 'd', active: false, flags: '10000000' });
      expect([made.status, made.body.record?.flags], JSON.stringify(made.body)).toEqual([201, '10000000']);
      expect((await call('GET', `/data/${name}/d`)).body.record).toMatchObject({ active: false, flags: '10000000' });
      const refused = await call('PATCH', `/data/${name}/b`, { flags: '5' });
      expect([refused.status, refused.body.code], JSON.stringify(refused.body)).toEqual([422, 'EXTERNAL_WRITE_REFUSED']);
    });

    it('a text that is not the digits of the column is refused by every door, and nothing of it is stored', async () => {
      const { name } = await importParts({ name: 'fed45994_custom_doors' });
      const before = await query(name, {});
      const named = (answer: { body: any }) => expect(JSON.stringify(answer.body)).toContain('flags');
      for (const wrong of ['', 'B1', 'x05', '000000101']) {
        for (const answer of [
          await call('POST', `/data/${name}`, { id: 'z', flags: wrong }),
          await call('PATCH', `/data/${name}/a`, { flags: wrong }),
        ]) {
          expect([answer.status, answer.body.code], `${wrong}: ${JSON.stringify(answer.body)}`).toEqual([422, 'EXTERNAL_WRITE_REFUSED']);
          named(answer);
        }
      }
      for (const writeMode of ['insert', 'upsert']) {
        const loaded = await call('POST', `/data/${name}/import`, {
          format: 'json', writeMode, ...(writeMode === 'upsert' ? { matchFields: ['id'] } : {}), rows: [{ id: writeMode === 'upsert' ? 'a' : 'z', flags: 'x05' }],
        });
        expect(loaded.status, JSON.stringify(loaded.body)).toBe(200);
        expect(loaded.body.results.map((row: any) => row.ok), JSON.stringify(loaded.body)).toEqual([false]);
        named(loaded);
      }

      // What a hook makes of the value is judged as well: the driver sees what would be stored.
      const ql: any = await stack.kernel.getServiceAsync('objectql');
      const packageId = 'bits-45994-hook';
      ql.registerHook('beforeUpdate', async (ctx: any) => { ctx.input.data.flags = 'x05'; }, { object: name, packageId });
      try {
        const hooked = await call('PATCH', `/data/${name}/a`, { flags: '00000111' });
        expect([hooked.status, hooked.body.code], JSON.stringify(hooked.body)).toEqual([422, 'EXTERNAL_WRITE_REFUSED']);
        named(hooked);
      } finally {
        ql.unregisterHooksByPackage(packageId);
      }
      expect(await query(name, {})).toEqual(before);
    });

    it('an object that has the column as a yes/no keeps it on a new import, and reads the bits once it is saved as text', async () => {
      const name = 'fed45994_custom_earlier';
      const { definition } = await importParts({ name });
      const save = (type: string) => call('PUT', `/meta/object/${name}?force=true`, {
        ...definition, name, fields: { ...definition.fields, flags: { ...definition.fields.flags, type } },
      });
      const earlier = await save('boolean');
      expect(earlier.status, JSON.stringify(earlier.body)).toBe(200);
      expect(await query(name, { where: { id: 'a' } })).toMatchObject([{ flags: true }]);

      const again = await importParts({ name });
      expect(again.definition.fields.flags.type).toBe('boolean');
      expect(again.review).toContainEqual(expect.objectContaining({ column: 'flags', note: expect.stringContaining("'text'") }));

      const retyped = await save('text');
      expect(retyped.status, JSON.stringify(retyped.body)).toBe(200);
      expect(await query(name, { where: { flags: { $startsWith: '000001' } } })).toMatchObject([{ id: 'a', flags: '00000101' }]);
    });
  });
}
