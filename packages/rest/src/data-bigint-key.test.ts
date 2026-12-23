// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An external table keyed by a `bigint` past 2^53, through the data routes: each
 * one reads, changes or removes the row it names and never the neighbour whose
 * key the same JavaScript number spells.
 *
 * Measured before the fix on SQLite, PostgreSQL 16 and MySQL 8.0, alike: by the
 * id 9007199254740993 a GET answered row 9007199254740992, a DELETE and the bulk
 * deletes removed it and the bulk writes changed it, each reporting success. The
 * list answered both rows under the one id.
 *
 * The SQLite cell always runs. No CI job sets `OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` for this package; the driver half of the same defect runs
 * live in CI in `driver-sql`'s `sql-driver-federated-bigint-key.test.ts`.
 */

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';

const T = 'rest_bigint_key';
const C = 'rest_bigint_key_child';
/** `T` again, and a table with an `integer` key, each with its `id` declared as text. */
const AS_TEXT = 'rest_bigint_key_as_text';
const SMALL = 'rest_integer_key_as_text';
const EVEN = '9007199254740992';
const ODD = '9007199254740993';
/** What a JSON body holding the bare digits of 9007199254740997 parses to. */
const INEXACT_ID = 9007199254740996;

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null },
];

const mockServer = () => {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
};

const external = (name: string, fields: Record<string, unknown>) => ({
  name, label: name, external: { remoteName: name, writable: true }, tenancy: { enabled: false },
  fields: { id: { name: 'id', type: 'number' }, title: { name: 'title', type: 'text' }, ...fields },
});

for (const { label, config } of CELLS) {
  describe.skipIf(!config)(`a bigint key past 2^53 at the data routes: ${label}`, () => {
    let driver: SqlDriver;
    let engine: ObjectQL;
    let rest: RestServer;

    beforeEach(async () => {
      if (!driver) {
        driver = new SqlDriver({ ...config, schemaMode: 'external' } as never);
        engine = new ObjectQL();
        engine.registerDriver(driver as never, true);
        await engine.init();
        engine.registry.registerObject(external(T, {}) as never);
        engine.registry.registerObject(external(C, { parent: { name: 'parent', type: 'lookup', reference: T } }) as never);
        for (const [name, remoteName] of [[AS_TEXT, T], [SMALL, SMALL]] as const) {
          const declared = external(name, { id: { name: 'id', type: 'text' } });
          engine.registry.registerObject({ ...declared, external: { remoteName, writable: true } } as never);
          await engine.syncObjectSchema(name);
        }
        await engine.syncObjectSchema(T);
        await engine.syncObjectSchema(C);
        const protocol = new ObjectStackProtocolImplementation(engine as never);
        rest = new RestServer(mockServer() as never, protocol as never, { api: { requireAuth: false } } as never);
        (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
        rest.registerRoutes();
      }
      await drop();
      await driver.execute(`create table ${T} (id bigint primary key, title varchar(50))`);
      await driver.execute(`create table ${C} (id bigint primary key, title varchar(50), parent bigint)`);
      await driver.execute(`create table ${SMALL} (id integer primary key, title varchar(50))`);
      await driver.execute(`insert into ${SMALL} (id, title) values (1, 'one')`);
      await driver.execute(`insert into ${T} (id, title) values (1, 'one'), (${EVEN}, 'even'), (${ODD}, 'odd')`);
      await driver.execute(`insert into ${C} (id, title, parent) values (1, 'of even', ${EVEN}), (2, 'of odd', ${ODD})`);
    });

    const drop = async () => { for (const t of [T, C, SMALL]) await driver.execute(`drop table if exists ${t}`); };

    afterAll(async () => {
      if (!driver) return;
      await drop();
      await engine.destroy();
    });

    const call = async (method: string, path: string, params: Record<string, string>, body?: unknown, query = {}) => {
      const route = rest.getRoutes().find((r) => r.method === method && r.path === `/api/v1/data/${path}`);
      expect(route, `${method} ${path}`).toBeDefined();
      const answer: { status: number; body: any } = { status: 200, body: undefined };
      const res: any = {
        write: () => true, end: () => {}, header: () => res,
        status: (code: number) => { answer.status = code; return res; },
        json: (json: unknown) => { answer.body = json; return res; },
      };
      const wire = body === undefined ? undefined : JSON.parse(JSON.stringify(body));
      await route!.handler({ params, body: wire, query, headers: {} } as never, res);
      return answer;
    };
    const titles = (answer: { body: any }) => answer.body.records.map((r: { title: string }) => r.title);
    /** The table as its own database spells it, no driver read in between. */
    const stored = async (table = T, column = 'title') => {
      const raw: any = await driver.execute(`select concat(id, '=', ${column}) as line from ${table} order by id`);
      const rows: Array<{ line: string }> = raw.rows ?? (Array.isArray(raw[0]) ? raw[0] : raw);
      return rows.map((r) => r.line);
    };

    it('the list answers each row its own id, and that id reads the row', async () => {
      const list = await call('GET', ':object', { object: T });
      expect(list.body.records.map((r: { id: unknown }) => r.id).sort()).toEqual([1, EVEN, ODD]);
      for (const { id, title } of list.body.records) {
        const got = await call('GET', ':object/:id', { object: T, id: String(id) });
        expect([got.status, got.body.record.title]).toEqual([200, title]);
      }
    });

    it('a filter on the id matches the named row', async () => {
      const query = async (where: unknown) => titles(await call('POST', ':object/query', { object: T }, { where }));
      expect(await query({ id: ODD })).toEqual(['odd']);
      expect((await query({ id: { $in: [1, ODD] } })).sort()).toEqual(['odd', 'one']);
      expect(titles(await call('GET', ':object', { object: T }, undefined, { id: ODD }))).toEqual(['odd']);
    });

    it('DELETE and the bulk deletes remove the named row only', async () => {
      const left = ['1=one', `${EVEN}=even`];
      expect((await call('DELETE', ':object/:id', { object: T, id: ODD })).status).toBe(200);
      expect(await stored()).toEqual(left);
      for (const [path, body] of [
        [':object/deleteMany', { ids: [ODD] }],
        [':object/batch', { operation: 'delete', records: [{ id: ODD }] }],
      ] as const) {
        await driver.execute(`insert into ${T} (id, title) values (${ODD}, 'odd')`);
        expect((await call('POST', path, { object: T }, body)).status, path).toBe(200);
        expect(await stored(), path).toEqual(left);
      }
    });

    it('[#42994] a create stores the digits it was sent, and refuses a JSON number', async () => {
      const made = await call('POST', ':object', { object: T }, { id: '9007199254740995', title: 'made' });
      expect([made.status, made.body.id]).toEqual([201, '9007199254740995']);
      const before = await stored();
      expect(before).toContain('9007199254740995=made');
      for (const [path, body] of [
        [':object', { id: INEXACT_ID, title: 'x' }],
        [':object/createMany', [{ id: INEXACT_ID, title: 'x' }]],
      ] as const) {
        const answer = await call('POST', path, { object: T }, body);
        expect([answer.status, answer.body.code], path).toEqual([400, 'VALIDATION_FAILED']);
      }
      expect(await stored()).toEqual(before);
    });

    it('[#42994] an import keeps the key its file states, on a create and on a match by id', async () => {
      const run = (csv: string, extra: object) => call('POST', ':object/import', { object: T }, { format: 'csv', csv: `id,title\n${csv}`, ...extra });
      const upsert = await run(`${ODD},renamed\n9007199254740995,made`, { writeMode: 'upsert', matchFields: ['id'] });
      expect(upsert.body).toMatchObject({ updated: 1, created: 1, errors: 0 });
      await run('9007199254740997,inserted', { writeMode: 'insert' });
      expect(await stored()).toEqual(['1=one', `${EVEN}=even`, `${ODD}=renamed`, '9007199254740995=made', '9007199254740997=inserted']);
    });

    it('PATCH and the bulk writes change the named row only', async () => {
      for (const [title, run] of [
        ['patched', (t: string) => call('PATCH', ':object/:id', { object: T, id: ODD }, { title: t })],
        ['many', (t: string) => call('POST', ':object/updateMany', { object: T }, { records: [{ id: ODD, data: { title: t } }] })],
        ['batched', (t: string) => call('POST', ':object/batch', { object: T }, { operation: 'update', records: [{ id: ODD, data: { title: t } }] })],
        ['upserted', (t: string) => call('POST', ':object/batch', { object: T }, { operation: 'upsert', records: [{ id: ODD, data: { title: t } }] })],
      ] as const) {
        const answer = await run(title);
        expect(answer.status, `${title}: ${JSON.stringify(answer.body)}`).toBe(200);
        expect(await stored(), title).toEqual(['1=one', `${EVEN}=even`, `${ODD}=${title}`]);
      }
    });

    it('a lookup value reads, expands, filters and is written as the parent it names', async () => {
      const expanded = await call('POST', ':object/query', { object: C }, { expand: { parent: { object: T } } });
      expect(expanded.body.records.map((r: any) => [r.title, r.parent.title]).sort()).toEqual([['of even', 'even'], ['of odd', 'odd']]);
      expect(titles(await call('POST', ':object/query', { object: C }, { where: { parent: ODD } }))).toEqual(['of odd']);
      const created = await call('POST', ':object', { object: C }, { id: '3', title: 'new', parent: ODD });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(await stored(C, 'parent')).toEqual([`1=${EVEN}`, `2=${ODD}`, `3=${ODD}`]);
    });

    // Before the refusal, `…993.0` reached row …992 on SQLite and `…992.5` a neighbour on SQLite and MySQL.
    it.each([`${ODD}.0`, `${ODD}.`, `${EVEN}.5`, '9.007199254740993e15', '1.00000000000000000001'])('an id spelled %s is refused on every route, and no row changes', async (id) => {
      const before = [await stored(), await stored(C, 'parent')];
      const calls: Array<[string, string, Record<string, string>, unknown?, object?]> = [
        ['GET', ':object/:id', { object: T, id }],
        ['PATCH', ':object/:id', { object: T, id }, { title: 'x' }],
        ['DELETE', ':object/:id', { object: T, id }],
        ['GET', ':object', { object: T }, undefined, { id }],
        ['POST', ':object/query', { object: T }, { where: { id } }],
        ['POST', ':object/query', { object: T }, { where: { id: { $in: ['1', id] } } }],
        ['POST', ':object/query', { object: C }, { where: { parent: id } }],
      ];
      for (const [method, path, params, body, query] of calls) {
        const answer = await call(method, path, params, body, query);
        expect([answer.status, answer.body.code], `${method} ${path} ${JSON.stringify(body)}`).toEqual([400, 'INVALID_FILTER']);
      }
      // These answer per row, or refuse the parent the new row names.
      await call('POST', ':object/deleteMany', { object: T }, { ids: [id] });
      await call('POST', ':object/updateMany', { object: T }, { records: [{ id, data: { title: 'x' } }] });
      for (const operation of ['update', 'delete']) {
        await call('POST', ':object/batch', { object: T }, { operation, records: [{ id, data: { title: 'x' } }] });
      }
      await call('POST', ':object', { object: C }, { id: '9', title: 'new', parent: id });
      expect([await stored(), await stored(C, 'parent')]).toEqual(before);
    });

    // Before `sql-driver-federated-key-text.ts`, `…993.0` and `1.0` reached a row on SQLite, `…992.5` and `1.0` on MySQL.
    it.each([[AS_TEXT, `${ODD}.0`], [AS_TEXT, `${EVEN}.5`], [AS_TEXT, '1.0'], [AS_TEXT, '1e0'], [SMALL, '1.0'], [SMALL, '1e0']])(
      '[#43013] an integer key declared as text: %s refuses %s on every route, and no row changes', async (object, id) => {
        const table = object === AS_TEXT ? T : object;
        const before = await stored(table);
        const calls: Array<[string, string, Record<string, string>, unknown?, object?]> = [
          ['GET', ':object/:id', { object, id }],
          ['PATCH', ':object/:id', { object, id }, { title: 'x' }],
          ['DELETE', ':object/:id', { object, id }],
          ['GET', ':object', { object }, undefined, { id }],
          ['POST', ':object/query', { object }, { where: { id } }],
          ['POST', ':object/query', { object }, { where: { id: { $in: ['1', id] } } }],
        ];
        for (const [method, path, params, body, query] of calls) {
          const answer = await call(method, path, params, body, query);
          expect([answer.status, answer.body.code], `${method} ${path} ${JSON.stringify(body)}`).toEqual([400, 'INVALID_FILTER']);
        }
        const created = await call('POST', ':object', { object }, { id, title: 'x' });
        expect([created.status, created.body.code, created.body.fields[0].field]).toEqual([400, 'VALIDATION_FAILED', 'id']);
        for (const [path, body] of [
          [':object/deleteMany', { ids: [id] }],
          [':object/updateMany', { records: [{ id, data: { title: 'x' } }] }],
          ...['update', 'upsert', 'delete'].map((operation) => [':object/batch', { operation, records: [{ id, data: { title: 'x' } }] }] as const),
        ] as const) {
          const answer = await call('POST', path, { object }, body);
          expect([answer.status, answer.body.results[0]], `${path} ${JSON.stringify(body)}`).toMatchObject([207, { success: false }]);
        }
        expect(await stored(table)).toEqual(before);
      });

    it('[#43013] an integer key declared as text: the digits read, change and delete their own row', async () => {
      for (const [object, table, id] of [[AS_TEXT, T, ODD], [SMALL, SMALL, '1']] as const) {
        const others = (await stored(table)).filter((line) => !line.startsWith(`${id}=`));
        expect((await call('GET', ':object/:id', { object, id })).status).toBe(200);
        expect((await call('PATCH', ':object/:id', { object, id }, { title: 'changed' })).status).toBe(200);
        expect(await stored(table)).toEqual([...others, `${id}=changed`]);
        expect((await call('DELETE', ':object/:id', { object, id })).status).toBe(200);
        expect(await stored(table)).toEqual(others);
      }
    });

    it('[#43013] an id past an `integer` key reaches no row', async () => {
      for (const id of ['3000000000', '-3000000000']) {
        for (const [method, body] of [['GET', undefined], ['PATCH', { title: 'x' }], ['DELETE', undefined]] as const) {
          const answer = await call(method, ':object/:id', { object: SMALL, id }, body);
          expect(answer.status, `${method} ${id}`).toBeLessThan(500);
        }
      }
      expect(await stored(SMALL)).toEqual(['1=one']);
    });

    it('an id sent as a JSON number past 2^53 is refused, and no row changes', async () => {
      const before = await stored();
      const filtered = await call('POST', ':object/query', { object: T }, { where: { id: Number(EVEN) } });
      expect([filtered.status, filtered.body.code]).toEqual([400, 'INVALID_FILTER']);
      expect(filtered.body.error).toContain('Send the key as a string of its digits');
      const deleted = await call('POST', ':object/deleteMany', { object: T }, { ids: [Number(EVEN)] });
      expect(deleted.status).toBe(400);
      expect(await stored()).toEqual(before);
    });
  });
}
