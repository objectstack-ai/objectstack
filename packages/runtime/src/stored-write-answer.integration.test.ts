// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a person who saves, deletes or imports is answered when an `after*` hook
 * of the app leaves an answer the write cannot give.
 *
 * Through the real `/data` routes over a real `ObjectQL` on SQLite: once on the
 * table the driver makes, and once on one without a primary key, which takes a
 * second record under one id, as the in-memory driver does. A write that is
 * stored says so in `userMessage`, and an import counts its row as stored.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from '@objectstack/rest';
import { hookBodyRunnerFactory } from './sandbox/body-runner.js';
import { QuickJSScriptRunner } from './sandbox/quickjs-runner.js';

type Row = Record<string, any>;
const THING = { name: 'swa_thing', label: 'Thing', fields: { name: { type: 'text', name: 'name' } } };
const SYS = { context: { isSystem: true } } as const;
const TABLES = ['a table with a key', 'a table that takes one id twice'] as const;
const SAVED = /^The Thing was saved, .*Do not save it again/;

let engine: ObjectQL | undefined;
afterEach(async () => {
  await engine?.destroy();
  engine = undefined;
});

/** One record `r1`, one hook, and the routes. `without` names the members taken off the protocol the routes are given. */
async function boot(table: (typeof TABLES)[number], hook: Row, without: string[] = []) {
  const ql = (engine = new ObjectQL());
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  ql.registerDriver(driver as any, true);
  await ql.init();
  ql.registry.registerObject(THING as any);
  await driver.initObjects([THING]);
  if (table === TABLES[1]) {
    // `CREATE TABLE AS` copies the columns and not the key.
    for (const sql of [`CREATE TABLE copy AS SELECT * FROM ${THING.name}`, `DROP TABLE ${THING.name}`, `ALTER TABLE copy RENAME TO ${THING.name}`]) await driver.execute(sql);
  }
  await ql.insert(THING.name, { id: 'r1', name: 'before' }, SYS);
  const bodyRunner = hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql, appId: 'swa' } as any);
  const { source, ...rest } = hook;
  const hooks = [{ name: 'shape', object: THING.name, onError: 'log', body: { language: 'js', source }, ...rest }];
  expect(bindHooksToEngine(ql, hooks as any, { packageId: 'swa', bodyRunner } as any).errors).toEqual([]);

  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const protocol: any = new ObjectStackProtocolImplementation(ql as any);
  for (const member of without) protocol[member] = undefined;
  const api = new RestServer(server as any, protocol, { api: { requireAuth: false } } as any);
  (api as any).resolveExecCtx = async () => ({ userId: 'u1' });
  api.registerRoutes();

  const send = async (method: string, path: string, body: Row = {}): Promise<{ status: number; body: Row }> => {
    const route = api.getRoutes().find((r) => r.method === method && r.path === `/api/v1/data/:object${path}`)!;
    const answer = { status: 200, body: {} as Row };
    const res: any = {
      write: () => true, end: noop, header: () => res,
      status: (code: number) => { answer.status = code; return res; },
      json: (json: Row) => { answer.body = json; return res; },
    };
    await route.handler({ params: { object: THING.name, id: 'r1' }, body, query: {}, headers: {} } as any, res);
    return answer;
  };
  /** Every stored record as `id: name`, one entry for each time it is stored. */
  const stored = async (): Promise<Array<{ id: string; name: string }>> =>
    ((await ql.find(THING.name, SYS)) as Row[]).map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  return { ql, send, stored };
}

describe.each(TABLES)('a stored write says that it is stored: %s', (table) => {
  if (table === TABLES[1]) {
    it('the table does take one id twice', async () => {
      const { ql, stored } = await boot(table, { events: ['afterDelete'], source: 'return;' });
      await ql.insert(THING.name, { id: 'r1', name: 'again' }, SYS);
      expect((await stored()).map(({ id }) => id)).toEqual(['r1', 'r1']);
    });
  }

  it('an update whose hook leaves a text', async () => {
    const { send, stored } = await boot(table, { events: ['afterUpdate'], source: `ctx.result = 'done';` });
    expect(await send('PATCH', '/:id', { name: 'after' })).toMatchObject({ status: 500, body: { code: 'UPDATE_HOOK_RESULT_NOT_WRITE_SHAPE', userMessage: expect.stringMatching(SAVED) } });
    expect(await stored()).toEqual([{ id: 'r1', name: 'after' }]);
  });

  it('a delete whose hook leaves a record', async () => {
    const { send, stored } = await boot(table, { events: ['afterDelete'], source: `ctx.result = { gone: 'yes' };` });
    expect(await send('DELETE', '/:id')).toMatchObject({ status: 500, body: { code: 'DELETE_HOOK_RESULT_NOT_WRITE_SHAPE', userMessage: expect.stringMatching(/^The Thing was deleted, .*no need to delete it again/) } });
    expect(await stored()).toEqual([]);
  });

  /** The bulk doors the runner may be handed: outcomes by row, a whole batch or nothing, and one record at a time. */
  it.each([
    ['a partial batch', []],
    ['a whole batch', ['insertManyData']],
    ['one record at a time', ['insertManyData', 'createManyData']],
  ])('an import counts each stored row as stored, once: %s', async (_door, without) => {
    const { send, stored } = await boot(table, { events: ['afterInsert'], source: `ctx.result = () => 1;` }, without);
    const { status, body } = await send('POST', '/import', { format: 'json', writeMode: 'insert', rows: [{ name: 'a' }, { name: 'b' }] });
    expect({ status, body }).toMatchObject({ status: 200, body: { ok: 2, created: 2, errors: 0 } });
    const rows = await stored();
    expect(rows.map((r) => r.name)).toEqual(['a', 'b', 'before']);
    body.results.forEach((result: Row, i: number) => {
      expect(result).toMatchObject({ row: i + 1, ok: true, action: 'created', code: 'INTERNAL_ERROR', error: expect.stringMatching(SAVED) });
      // With no batch the runner makes no id, and the refused answer did not name one.
      if (without.length < 2) expect(result.id).toBe(rows[i].id);
    });
  });

  it('an import counts a row it updated as updated', async () => {
    const { send, stored } = await boot(table, { events: ['afterUpdate'], source: `ctx.result = 'done';` });
    const { body } = await send('POST', '/import', { format: 'json', writeMode: 'upsert', matchFields: ['id'], rows: [{ id: 'r1', name: 'after' }] });
    expect(body).toMatchObject({ ok: 1, updated: 1, errors: 0, results: [{ ok: true, action: 'updated', id: 'r1', code: 'UPDATE_HOOK_RESULT_NOT_WRITE_SHAPE', error: expect.stringMatching(SAVED) }] });
    expect(await stored()).toEqual([{ id: 'r1', name: 'after' }]);
  });
});

describe('a write that is rolled back says nothing of the kind', () => {
  const REQUESTS: Array<[string, Row, (s: Awaited<ReturnType<typeof boot>>['send']) => Promise<{ status: number; body: Row }>]> = [
    ['update', { events: ['afterUpdate'], source: `ctx.result = 'done';` }, (send) => send('PATCH', '/:id', { name: 'after' })],
    ['delete', { events: ['afterDelete'], source: `ctx.result = { gone: 'yes' };` }, (send) => send('DELETE', '/:id')],
    ['import', { events: ['afterInsert'], source: `ctx.result = () => 1;` }, (send) => send('POST', '/import', { format: 'json', writeMode: 'insert', rows: [{ name: 'a' }, { name: 'b' }] })],
  ];

  it.each(REQUESTS)('%s, under a hook that can abort it', async (what, hook, request) => {
    const { send, stored } = await boot(TABLES[0], { ...hook, onError: 'abort' });
    const { status, body } = await request(send);
    if (what === 'import') expect(body).toMatchObject({ created: 0, errors: 2, results: [{ ok: false, action: 'failed' }, { ok: false, action: 'failed' }] });
    else expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toMatch(/was (saved|deleted)|userMessage|stored/);
    expect(await stored()).toEqual([{ id: 'r1', name: 'before' }]);
  });

  it('in a transaction the caller opened and rolls back', async () => {
    const { ql, stored } = await boot(TABLES[0], { events: ['afterUpdate', 'afterDelete'], source: `ctx.result = ctx.event === 'afterDelete' ? {} : 'done';` });
    for (const run of [
      (context: Row): Promise<unknown> => ql.update(THING.name, { id: 'r1', name: 'after' }, { context }),
      (context: Row): Promise<unknown> => ql.delete(THING.name, { where: { id: 'r1' }, context }),
    ]) {
      const err = (await ql.transaction((trx: any) => run(trx), SYS.context).then(() => undefined, (e: unknown) => e)) as Row;
      expect(err.code).toMatch(/_HOOK_RESULT_NOT_WRITE_SHAPE$/);
      expect(err.message).not.toContain('do not send it again');
      expect(err).not.toHaveProperty('userMessage');
      expect(await stored()).toEqual([{ id: 'r1', name: 'before' }]);
    }
  });
});
