// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44981] An import into an external table whose key the database makes stores
 * its rows without an id and names the ids the database gave. Every row failed
 * before: the import gave each one a UUID that an integer key cannot hold.
 *
 * Without an id of ours nothing tells a stored row from another one, so a row
 * whose answer was lost is not sent again, and its result says that it may be
 * stored. Through the real routes over a real `SqlDriver`, on SQLite and on the
 * live servers CI provides.
 *
 * [#47314] A key column the driver fills gets the id a create would get there:
 * 16 characters in a text column, a UUID in a uuid one. The import used to send
 * a UUID to both, and a text column of 16 to 35 characters cannot hold one.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';

const T = 'rest_database_made_key';
const PG = process.env.OS_TEST_POSTGRES_URL;
const MYSQL = process.env.OS_TEST_MYSQL_URL;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const PLATFORM_ID = /^[\w-]{16}$/;

const CELLS = [
  {
    label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true },
    made: { 'integer primary key': 'integer primary key' }, given: { text: 'text primary key', uuid: 'uuid primary key' },
  },
  {
    label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null,
    made: { serial: 'serial primary key', identity: 'bigint generated always as identity primary key' }, given: { text: 'text primary key', 'char(20)': 'char(20) primary key', 'varchar(16)': 'varchar(16) primary key', uuid: 'uuid primary key' },
  },
  {
    label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null,
    made: { 'auto_increment': 'int auto_increment primary key' }, given: { text: 'varchar(64) primary key', 'char(20)': 'char(20) primary key', 'varchar(16)': 'varchar(16) primary key' },
  },
];

const mockServer = () => {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
};

for (const { label, config, made, given } of CELLS) {
  describe.skipIf(!config)(`[#44981] import into a table that makes its own keys: ${label}`, () => {
    let driver: SqlDriver;
    let engine: ObjectQL;
    let rest: RestServer;

    const setUp = async (key: string) => {
      driver = new SqlDriver({ ...config, schemaMode: 'external' } as never);
      await driver.connect();
      await driver.execute(`drop table if exists ${T}`);
      await driver.execute(`create table ${T} (id ${key}, title varchar(200) not null)`);
      engine = new ObjectQL();
      engine.registerDriver(driver as never, true);
      await engine.init();
      engine.registry.registerObject({
        name: 'ext', label: 'Ext', external: { remoteName: T, writable: true }, tenancy: { enabled: false },
        fields: { id: { name: 'id', type: 'text' }, title: { name: 'title', type: 'text' } },
      } as never);
      await engine.syncObjectSchema('ext');
      rest = new RestServer(mockServer() as never, new ObjectStackProtocolImplementation(engine as never) as never, { api: { requireAuth: false } } as never);
      (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
      rest.registerRoutes();
    };
    afterEach(async () => {
      vi.restoreAllMocks();
      await driver.execute(`drop table if exists ${T}`);
      await engine.destroy();
    });

    const call = async (route: { handler: any }, body: unknown) => {
      const answer: { status: number; body: any } = { status: 200, body: undefined };
      const res: any = {
        write: () => true, end: () => {}, header: () => res,
        status: (code: number) => { answer.status = code; return res; },
        json: (json: unknown) => { answer.body = json; return res; },
      };
      await route.handler({ params: { object: 'ext' }, body, query: {}, headers: {} } as never, res);
      return answer;
    };
    const importRows = async (rows: unknown[]) => {
      const route = rest.getRoutes().find((r) => r.method === 'POST' && r.path === '/api/v1/data/:object/import')!;
      const answer = await call(route, { format: 'json', writeMode: 'insert', rows });
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      return answer.body;
    };
    const stored = async (): Promise<Array<{ id: string; title: string }>> =>
      (await engine.find('ext', { context: { isSystem: true } } as never))
        .map(({ id, title }: any) => ({ id: String(id), title })).sort((a: any, b: any) => a.title.localeCompare(b.title));

    it.each(Object.entries(made))('%s: the rows are stored, and the results name their ids', async (_shape, key) => {
      await setUp(key);
      const body = await importRows([{ title: 'a' }, { id: '', title: 'b' }, { title: 'c' }]);
      expect(body).toMatchObject({ ok: 3, created: 3, errors: 0 });
      expect(await stored()).toEqual(body.results.map(({ id }: { id: string }, i: number) => ({ id, title: 'abc'[i] })));
    });

    it.each(['b, not a unique one', 'b duplicate entry', "b unknown column 'x'"])('a lost answer stores no row twice, and the row says that it may be stored (%s)', async (title) => {
      await setUp(Object.values(made)[0]!);
      const create = driver.create.bind(driver);
      vi.spyOn(driver, 'create').mockImplementation(async (object, data, options) => {
        const row = await create(object, data, options);
        // knex's own shape: the statement with its values, then the diagnostic.
        if (data.title === title) throw new Error(`insert into "${T}" ("title") values ('${data.title}') - Connection terminated unexpectedly`);
        return row;
      });
      const body = await importRows([{ title: 'a' }, { title }, { title: 'c' }]);
      expect(body).toMatchObject({ created: 2, errors: 1 });
      expect(body.results[1]).toMatchObject({ row: 2, ok: false, action: 'failed', code: 'IMPORT_ROW_OUTCOME_UNKNOWN' });
      expect(body.results[1].error).toContain('it may be stored or not');
      expect((await stored()).map(({ title }) => title)).toEqual(['a', title, 'c']);
    });

    it('a row the database refuses fails with its reason, and the others are stored', async () => {
      await setUp(Object.values(made)[0]!);
      const body = await importRows([{ title: 'a' }, { title: null }, { title: 'c' }]);
      expect(body).toMatchObject({ created: 2, errors: 1 });
      expect(body.results[1].code).not.toBe('IMPORT_ROW_OUTCOME_UNKNOWN');
      expect((await stored()).map(({ title }) => title)).toEqual(['a', 'c']);
    });

    it.each(Object.entries(given))('%s: the rows get the ids a create would give them, made before the write', async (shape, key) => {
      await setUp(key);
      const sent = vi.spyOn(driver, 'bulkCreate');
      const body = await importRows([{ title: 'a' }, { id: '', title: 'b' }]);
      expect(body).toMatchObject({ created: 2, errors: 0 });
      const rows = await stored();
      expect(rows).toEqual(body.results.map(({ id }: { id: string }, i: number) => ({ id, title: 'ab'[i] })));
      // PostgreSQL reads a `char(n)` filled up with blanks.
      const ids = rows.map(({ id }) => id.trimEnd());
      expect(sent.mock.calls.flatMap(([, batch]) => batch.map(({ id }) => id))).toEqual(ids);
      for (const id of ids) expect(id).toMatch(shape === 'uuid' ? UUID : PLATFORM_ID);
    });

    it.skipIf(label === 'sqlite')('a key column too short for that id fails its rows with the answer a create gets', async () => {
      await setUp('varchar(10) primary key');
      const create = rest.getRoutes().find((r) => r.method === 'POST' && r.path === '/api/v1/data/:object')!;
      const refused = await call(create, { title: 'a' });
      expect(refused).toMatchObject({ status: 400, body: { code: 'VALIDATION_FAILED', fields: [{ field: 'id', code: label === 'live mysql' ? 'required' : 'max_length' }] } });
      const { field, code, message } = refused.body.fields[0];
      const body = await importRows([{ title: 'a' }, { title: 'b' }]);
      expect(body).toMatchObject({ created: 0, errors: 2 });
      for (const result of body.results) expect(result).toMatchObject({ field, code, error: message });
      expect(await stored()).toEqual([]);
    });

    it.each(Object.entries(given))('%s: a batch whose answer was lost is found by those ids, and stored once', async (_shape, key) => {
      await setUp(key);
      const send = driver.bulkCreate.bind(driver);
      const sent = vi.spyOn(driver, 'bulkCreate').mockImplementationOnce(async (...args) => {
        await send(...args);
        throw new Error('Connection terminated unexpectedly');
      });
      const body = await importRows([{ title: 'a' }, { title: 'b' }]);
      expect(sent).toHaveBeenCalledTimes(1);
      expect(body).toMatchObject({ created: 2, errors: 0 });
      expect(await stored()).toEqual(body.results.map(({ id }: { id: string }, i: number) => ({ id, title: 'ab'[i] })));
    });
  });
}
