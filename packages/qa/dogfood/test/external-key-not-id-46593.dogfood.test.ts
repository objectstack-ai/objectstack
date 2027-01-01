// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46593] An external table whose key is not named `id` can be used as soon as
 * it is imported: its rows list with an `id`, and a record opens, is edited and
 * is created. Before, the import answered 201 with nothing to review, every row
 * listed `id: null`, a read of one answered 400, an edit 403 and a create 503.
 *
 * Driven through the HTTP doors, with no `rename`, over a key of each kind. A
 * table whose key cannot be mapped is named in the import's `review` instead.
 *
 * SQLite runs always. PostgreSQL and MySQL run where `OS_TEST_POSTGRES_URL` and
 * `OS_TEST_MYSQL_URL` name a server and are a named skip otherwise;
 * `OS_EXPECT_LIVE_DIALECT_MATRIX=1` turns that skip into a failure.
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

const DATASOURCE = 'erp_46593';
const UUID = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] as const;

interface Dialect {
  id: string;
  live?: { env: string; own: typeof ownPostgresDatabase };
  config(at: string): SqlDriverConfig;
  generated: string;
  /** Whether a plain `integer NOT NULL` key gets a value from the database: SQLite's is the rowid. */
  fillsNumber: boolean;
  uuid: string;
  uuidLiteral(value: string): string;
  quote(name: string): string;
}

const DIALECTS: readonly Dialect[] = [
  {
    id: 'sqlite', fillsNumber: true, generated: 'integer PRIMARY KEY AUTOINCREMENT', uuid: 'varchar(36) PRIMARY KEY',
    uuidLiteral: (v) => `'${v}'`, quote: (n) => `"${n}"`,
    config: (dir) => ({ client: 'better-sqlite3', connection: { filename: join(dir, 'remote.db') }, useNullAsDefault: true, schemaMode: 'external' }),
  },
  {
    id: 'postgres', live: { env: 'OS_TEST_POSTGRES_URL', own: ownPostgresDatabase }, fillsNumber: false, generated: 'serial PRIMARY KEY', uuid: 'uuid PRIMARY KEY',
    uuidLiteral: (v) => `'${v}'`, quote: (n) => `"${n}"`,
    config: (url) => ({ client: 'pg', connection: url, schemaMode: 'external' }),
  },
  {
    id: 'mysql', live: { env: 'OS_TEST_MYSQL_URL', own: ownMysqlDatabase }, fillsNumber: false, generated: 'integer AUTO_INCREMENT PRIMARY KEY', uuid: 'binary(16) PRIMARY KEY',
    uuidLiteral: (v) => `UNHEX('${v.replace(/-/g, '')}')`, quote: (n) => `\`${n}\``,
    config: (url) => ({ client: 'mysql2', connection: url, schemaMode: 'external' }),
  },
];

/** The driver under the datasource's own name, which is how the engine resolves a plugin-registered one. */
class RemoteDriver extends SqlDriver {
  override name = DATASOURCE;
}

for (const dialect of DIALECTS) {
  const { live } = dialect;
  if (live && !process.env[live.env]) {
    const declare = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1' ? it : it.skip;
    declare(`[#46593] ${dialect.id}: ${live.env} names no server, the cell did not run`, () => {
      expect.fail(`OS_EXPECT_LIVE_DIALECT_MATRIX=1 but ${live.env} is unset`);
    });
    continue;
  }

  /** Each table: its columns and key, the row it starts with, that row's key, and the key of a row to create. */
  const upper = dialect.quote('ORDER_NO');
  const TABLES = {
    k_text: { columns: 'order_no varchar(40) PRIMARY KEY, title varchar(40)', row: `'A-1', 'one'`, key: 'A-1', next: 'B-2' },
    k_number: { columns: 'order_no integer NOT NULL, title varchar(40), CONSTRAINT k_number_key PRIMARY KEY (order_no)', row: `7, 'one'`, key: 7, next: 8 },
    k_big: { columns: 'order_no bigint NOT NULL, title varchar(40), CONSTRAINT k_big_key PRIMARY KEY (order_no)', row: `7, 'one'`, key: 7, next: 8 },
    k_generated: { columns: `order_no ${dialect.generated}, title varchar(40)`, row: `7, 'one'`, key: 7, next: undefined },
    k_uuid: { columns: `order_no ${dialect.uuid}, title varchar(40)`, row: `${dialect.uuidLiteral(UUID[0])}, 'one'`, key: UUID[0], next: UUID[1] },
    k_upper: { columns: `${upper} varchar(40) PRIMARY KEY, title varchar(40)`, row: `'A-1', 'one'`, key: 'A-1', next: 'B-2' },
    k_beside_id: { columns: 'order_no varchar(40) PRIMARY KEY, id integer, title varchar(40)', row: `'A-1', 5, 'one'`, key: 'A-1', next: 'B-2' },
    k_two: { columns: 'order_no varchar(40), line integer, title varchar(40), PRIMARY KEY (order_no, line)', row: `'A-1', 1, 'one'`, key: 'A-1', next: 'B-2' },
    k_none: { columns: 'order_no varchar(40), title varchar(40)', row: `'A-1', 'one'`, key: 'A-1', next: 'B-2' },
    k_earlier: { columns: 'order_no varchar(40) PRIMARY KEY, title varchar(40)', row: `'A-1', 'one'`, key: 'A-1', next: 'B-2' },
  } as const;
  type Table = keyof typeof TABLES;

  describe(`[#46593] an imported table whose key is not named id: ${dialect.id}`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'fed-46593-'));
    let database: OwnDatabase | undefined;
    let remote: SqlDriver;
    let stack: VerifyStack;
    let token = '';

    const raw = (sql: string): Promise<any> => (remote as unknown as { knex: { raw(s: string): Promise<unknown> } }).knex.raw(sql);
    const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => {
      const res = await stack.apiAs(token, method, path, body);
      return { status: res.status, body: await res.json() };
    };
    const importTable = async (table: Table, opts: Record<string, unknown> = {}): Promise<any> => {
      const answer = await call('POST', `/datasources/${DATASOURCE}/external/tables/${table}/import`, { writable: true, ...opts });
      expect(answer.status, JSON.stringify(answer.body)).toBe(201);
      return answer.body.data.object;
    };
    /** The titles in the remote table, read past the platform. */
    const remoteTitles = async (table: Table): Promise<string[]> => {
      const answer = await raw(`SELECT title FROM ${table}`);
      const rows: Array<{ title: string }> = answer.rows ?? (Array.isArray(answer[0]) ? answer[0] : answer);
      return rows.map((r) => r.title).sort();
    };
    /** Lists, opens, edits and creates a record of `object`, over the rows of `table`. */
    const useIt = async (object: string, table: Table): Promise<void> => {
      const { key, next } = TABLES[table];
      const list = await call('GET', `/data/${object}`);
      expect(list.body.records, JSON.stringify(list.body)).toMatchObject([{ id: key, title: 'one' }]);
      const open = await call('GET', `/data/${object}/${key}`);
      expect([open.status, open.body.record?.title], JSON.stringify(open.body)).toEqual([200, 'one']);
      const edit = await call('PATCH', `/data/${object}/${key}`, { title: 'edited' });
      expect(edit.status, JSON.stringify(edit.body)).toBe(200);
      const made = await call('POST', `/data/${object}`, { ...(next === undefined ? {} : { id: next }), title: 'new' });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const again = await call('GET', `/data/${object}/${made.body.record.id}`);
      expect(again.body.record).toMatchObject({ title: 'new', ...(next === undefined ? {} : { id: next }) });
      expect(await remoteTitles(table)).toEqual(['edited', 'new']);
    };

    beforeAll(async () => {
      if (live) database = await live.own(process.env[live.env]!, import.meta.url);
      remote = new RemoteDriver(dialect.config(database?.url ?? dir));
      await remote.connect();
      for (const [table, { columns, row }] of Object.entries(TABLES)) {
        await raw(`CREATE TABLE ${table} (${columns})`);
        await raw(`INSERT INTO ${table} VALUES (${row})`);
      }
      const driverPlugin: Plugin = {
        name: 'com.dogfood.driver-erp-46593',
        version: '1.0.0',
        init: async (ctx: PluginContext) => { ctx.registerService(`driver.${DATASOURCE}`, remote); },
      };
      stack = await bootStack({
        manifest: { id: 'com.dogfood.fed46593', namespace: 'fed46593', name: 'Imported keys', version: '1.0.0', type: 'app' },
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
      rmSync(dir, { recursive: true, force: true });
    });

    it.each(['k_text', 'k_number', 'k_generated', 'k_uuid', 'k_upper'] as const)('%s: a record lists, opens, is edited and is created', async (table) => {
      const imported = await importTable(table);
      expect(Object.values(imported.definition.external.columnMap)).toEqual(['id']);
      expect(imported.definition.fields.id.label).toBe('Order No');
      expect(imported.review.map((r: { note: string }) => r.note)).toContainEqual(expect.stringMatching(/saved as 'id'/));
      await useIt(imported.name, table);
    });

    // [#47118] SQLite holds any text in a uuid column, so `abc` names no record there and is a 404.
    it.runIf(live)('k_uuid: an id that is no uuid is answered the same 400 by a read, an edit and a delete', async () => {
      const { name } = await importTable('k_uuid', { name: 'fed46593_custom_uuid' });
      const read = await call('GET', `/data/${name}/abc`);
      expect([read.status, read.body.code], JSON.stringify(read.body)).toEqual([400, 'INVALID_FILTER']);
      expect(await call('PATCH', `/data/${name}/abc`, { title: 'edited' })).toEqual(read);
      expect(await call('DELETE', `/data/${name}/abc`)).toEqual(read);
      const absent = '33333333-3333-4333-8333-333333333333';
      expect((await call('PATCH', `/data/${name}/${absent}`, { title: 'edited' })).status).toBe(404);
    });

    it('a table with another column `id`: nothing is guessed, and the `rename` the review names works', async () => {
      const guessed = await importTable('k_beside_id', { name: 'fed46593_custom_beside' });
      expect(guessed.definition.external.columnMap).toBeUndefined();
      expect(guessed.review).toMatchObject([{ column: 'order_no', note: expect.stringMatching(/rename: \{ "id": "<another name>", "order_no": "id" \}/) }]);
      const renamed = await importTable('k_beside_id', { rename: { id: 'line_id', order_no: 'id' } });
      expect(renamed.review).toEqual([]);
      await useIt(renamed.name, 'k_beside_id');
    });

    // SQLite has no uuid type of its own: this one is a text column named order_no.
    const OWED = { k_text: true, k_number: !dialect.fillsNumber, k_big: true, k_generated: false, k_uuid: dialect.id === 'sqlite', k_upper: true } as const;
    it.each(Object.entries(OWED) as Array<[keyof typeof OWED, boolean]>)('%s: a create owes its key: %s', async (table, owed) => {
      const { name, definition } = await importTable(table);
      expect(definition.fields.id.required).toBe(owed ? true : undefined);
      const before = await remoteTitles(table);
      const made = await call('POST', `/data/${name}`, { title: 'keyless' });
      const filed = await call('POST', `/data/${name}/import`, { format: 'json', rows: [{ title: 'filed keyless' }] });
      const tried = await call('POST', `/data/${name}/import`, { format: 'json', rows: [{ title: 'filed keyless' }], dryRun: true });
      if (!owed) {
        expect(made.status, JSON.stringify(made.body)).toBe(201);
        expect([filed.body.created, tried.body.errors], JSON.stringify(filed.body)).toEqual([1, 0]);
        return;
      }
      for (const id of [undefined, null, '']) {
        const refused = await call('POST', `/data/${name}`, { ...(id === undefined ? {} : { id }), title: 'keyless' });
        expect(refused.status, JSON.stringify(refused.body)).toBe(400);
        expect(refused.body).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'id', code: 'required', message: expect.stringContaining('Order No') }] });
      }
      for (const answer of [filed, tried]) {
        expect(answer.body, JSON.stringify(answer.body)).toMatchObject({ created: 0, errors: 1, results: [{ ok: false, code: 'required', field: 'id' }] });
      }
      expect(await remoteTitles(table)).toEqual(before);
    });

    it('a file import that brings the key stores it', async () => {
      const { name } = await importTable('k_text');
      const filed = await call('POST', `/data/${name}/import`, { format: 'csv', csv: 'id,title\nC-3,filed' });
      expect(filed.body, JSON.stringify(filed.body)).toMatchObject({ created: 1, errors: 0 });
      expect((await call('GET', `/data/${name}/C-3`)).body.record).toMatchObject({ id: 'C-3', title: 'filed' });
    });

    it('a key that is taken is refused by the field, where the database names the column', async () => {
      const { name } = await importTable('k_text');
      const refused = await call('POST', `/data/${name}`, { id: TABLES.k_text.key, title: 'taken' });
      expect([refused.status, refused.body.code], JSON.stringify(refused.body)).toEqual([409, 'UNIQUE_VIOLATION']);
      // MySQL names the index alone (`PRIMARY`), and an index is no field.
      expect(refused.body.field).toBe(dialect.id === 'mysql' ? undefined : 'id');
    });

    it.each([['k_two', /is 2 columns \('order_no', 'line'\)/], ['k_none', /has no primary key/]] as const)(
      '%s: the review names the table and the reason, and no write claims success', async (table, says) => {
        const imported = await importTable(table);
        expect(imported.definition.external.columnMap).toBeUndefined();
        expect(imported.review).toMatchObject([{ column: table, remoteType: 'table', note: expect.stringMatching(says) }]);
        const list = await call('GET', `/data/${imported.name}`);
        expect(list.body.records).toMatchObject([{ order_no: 'A-1', title: 'one' }]);
        for (const [method, path, body] of [
          ['GET', '/A-1', undefined], ['PATCH', '/A-1', { title: 'edited' }], ['POST', '', { order_no: 'B-2', title: 'new' }],
        ] as const) {
          const answer = await call(method, `/data/${imported.name}${path}`, body);
          expect(answer.status, `${method} ${JSON.stringify(answer.body)}`).toBeGreaterThanOrEqual(400);
        }
        expect(await remoteTitles(table)).toEqual(['one']);
      },
    );

    it('an object imported before the rule keeps its fields, and deleting it and importing again repairs it', async () => {
      const earlier = await importTable('k_earlier', { rename: { order_no: 'order_no' } });
      expect(Object.keys(earlier.definition.fields)).toEqual(['order_no', 'title']);
      const again = await importTable('k_earlier');
      expect(again.name).toBe(earlier.name);
      expect(Object.keys(again.definition.fields)).toEqual(['order_no', 'title']);
      expect(again.review).toMatchObject([{ column: 'order_no', note: expect.stringMatching(/earlier import saved it as 'order_no'/) }]);

      const stored = (await call('GET', `/meta/object/${earlier.name}`)).body;
      const packageId = stored.item?._packageId ?? stored.packageId;
      const gone = await call('DELETE', `/meta/object/${earlier.name}${packageId ? `?package=${packageId}` : ''}`);
      expect(gone.status, JSON.stringify(gone.body)).toBe(200);
      expect(await remoteTitles('k_earlier')).toEqual(['one']);
      await useIt((await importTable('k_earlier')).name, 'k_earlier');
    });
  });
}
