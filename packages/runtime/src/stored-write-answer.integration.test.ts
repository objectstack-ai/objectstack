// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a person who saves, deletes or imports is answered when an `after*` hook
 * of the app leaves an answer the write cannot give.
 *
 * Through the real `/data` routes over a real `ObjectQL` on SQLite: once on the
 * table the driver makes, and once on one without a primary key, which takes a
 * second record under one id, as the in-memory driver does. A write that is
 * stored says so in `userMessage`, and an import counts its row as stored. An
 * insert that a hook leaves without a record answers the record it stored, and
 * shows a caller no field that the insert would not show without the hook.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from '@objectstack/rest';
import { installDefaultOrganization } from './default-organization.testkit.js';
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

/** Bind `hooks` to THING, each logging its errors unless it says otherwise. */
function bind(ql: ObjectQL, hooks: Row[]): void {
  const bodyRunner = hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql, appId: 'swa' } as any);
  const bound = hooks.map(({ source, ...rest }, i) => ({ name: `shape${i}`, object: THING.name, onError: 'log', body: { language: 'js', source }, ...rest }));
  expect(bindHooksToEngine(ql, bound as any, { packageId: 'swa', bodyRunner } as any).errors).toEqual([]);
}

/** The routes over `ql`, each request made by `caller`. */
function openRoutes(ql: ObjectQL, caller: Row, without: string[] = []) {
  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const protocol: any = new ObjectStackProtocolImplementation(ql as any);
  for (const member of without) protocol[member] = undefined;
  const api = new RestServer(server as any, protocol, { api: { requireAuth: false } } as any);
  (api as any).resolveExecCtx = async () => caller;
  api.registerRoutes();
  return async (method: string, path: string, body: unknown = {}): Promise<{ status: number; body: Row }> => {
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
}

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
  bind(ql, [hook]);
  const send = openRoutes(ql, { userId: 'u1' }, without);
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
      expect(result.id).toBe(rows[i].id);
    });
  });

  it('an import counts a row it updated as updated', async () => {
    const { send, stored } = await boot(table, { events: ['afterUpdate'], source: `ctx.result = 'done';` });
    const { body } = await send('POST', '/import', { format: 'json', writeMode: 'upsert', matchFields: ['id'], rows: [{ id: 'r1', name: 'after' }] });
    expect(body).toMatchObject({ ok: 1, updated: 1, errors: 0, results: [{ ok: true, action: 'updated', id: 'r1', code: 'UPDATE_HOOK_RESULT_NOT_WRITE_SHAPE', error: expect.stringMatching(SAVED) }] });
    expect(await stored()).toEqual([{ id: 'r1', name: 'after' }]);
  });
});

it('an import names a stored row by the id the database made', async () => {
  const ql = (engine = new ObjectQL());
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, schemaMode: 'external' } as any);
  ql.registerDriver(driver as any, true);
  await ql.init();
  await driver.execute('CREATE TABLE numbered (id INTEGER PRIMARY KEY, name TEXT)');
  await driver.execute(`INSERT INTO numbered (id, name) VALUES (40, 'before')`);
  ql.registry.registerObject({ ...THING, external: { remoteName: 'numbered', writable: true }, tenancy: { enabled: false }, fields: { id: { type: 'text', name: 'id' }, ...THING.fields } } as any);
  await ql.syncObjectSchema(THING.name);
  // The first hook leaves another record in place of the stored one; the second leaves what cannot be carried back.
  bind(ql, [`ctx.result = { id: 'x', name: 'x' };`, `ctx.result = () => 1;`].map((source) => ({ events: ['afterInsert'], source })));
  const { body } = await openRoutes(ql, { userId: 'u1' })('POST', '/import', { format: 'json', writeMode: 'insert', rows: [{ name: 'a' }, { name: 'b' }] });
  const note = { ok: true, action: 'created', code: 'INTERNAL_ERROR', error: expect.stringMatching(SAVED) };
  expect(body).toMatchObject({ created: 2, errors: 0, results: [{ ...note, id: '41' }, { ...note, id: '42' }] });
  expect(((await ql.find(THING.name, SYS)) as Row[]).map(({ id, name }) => `${id}: ${name}`).sort()).toEqual(['40: before', '41: a', '42: b']);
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

describe('an insert that a hook leaves without a record answers the record it stored', () => {
  const NOTHING: Array<[string, string]> = ['null', 'undefined', `'done'`, '7', 'false', '[]', '[ctx.result]', 'new Date(0)'].map((value) => [value, `ctx.result = ${value};`]);
  const POLICY = [['log', { onError: 'log' }], ['the default', { onError: undefined }]] as const;
  const TWO = [{ name: 'a' }, { name: 'b' }];
  const record = (name: string) => expect.objectContaining({ id: expect.any(String), name });
  const DOORS: Array<[string, string, unknown, Row, string[]]> = [
    ['create one', '', { name: 'a' }, { status: 201, body: { id: expect.any(String), record: record('a') } }, ['a']],
    ['create many', '/createMany', TWO, { status: 201, body: { count: 2, records: [record('a'), record('b')] } }, ['a', 'b']],
    ['batch create', '/batch', { operation: 'create', records: TWO.map((data) => ({ data })) }, { status: 200, body: { succeeded: 2, failed: 0 } }, ['a', 'b']],
    ['import', '/import', { format: 'json', writeMode: 'insert', rows: TWO }, { status: 200, body: { ok: 2, created: 2, errors: 0 } }, ['a', 'b']],
  ];
  const cases = DOORS.flatMap((d) => NOTHING.flatMap(([left, source]) => POLICY.map(([policy, onError]) => ({ door: d[0], path: d[1], sent: d[2], expected: d[3], names: d[4], left, source, policy, onError }))));

  it.each(cases)('$door, $left, onError $policy', async ({ path, sent, expected, names, source, onError }) => {
    const { send, stored } = await boot(TABLES[0], { events: ['afterInsert'], source, ...onError });
    const answer = await send('POST', path, sent);
    expect(answer).toMatchObject(expected);
    const rows = (await stored()).filter((r) => r.id !== 'r1');
    expect(rows.map((r) => r.name)).toEqual(names);
    // Each row names the record that is stored, so an undo or a link finds it.
    const { body } = answer;
    const ids = body.records ? body.records.map((r: Row) => r.id) : body.results ? body.results.map((r: Row) => r.id) : [body.id];
    expect(ids).toEqual(rows.map((r) => r.id));
    for (const row of body.results ?? []) expect(row).not.toHaveProperty('error');
  });

  it.each([[`{ name: 'x' }`, { name: 'x' }], [`{ id: 'x' }`, { id: 'x' }], ['{}', {}]])('a record of another shape is answered as it is: %s', async (value, left) => {
    const { send, stored } = await boot(TABLES[0], { events: ['afterInsert'], source: `ctx.result = ${value};` });
    const { status, body } = await send('POST', '', { name: 'a' });
    expect({ status, record: body.record }).toEqual({ status: 201, record: left });
    expect((await stored()).map((r) => r.name)).toEqual(['a', 'before']);
  });

  it('shows a caller no field that the insert would not show without the hook', async () => {
    const MEMBER = PermissionSetSchema.parse({
      name: 'member_default', label: 'Member',
      objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
      fields: { [`${THING.name}.salary`]: { readable: false, editable: false } },
    });
    const field = (name: string, extra: Row = {}) => ({ type: 'text', name, ...extra });
    const answers: Row[] = [];
    // The first hook takes a field out of the record it is given: that field stays out.
    for (const sources of [['delete ctx.result.scratch;'], ['delete ctx.result.scratch;', 'ctx.result = null;']]) {
      const ql = (engine = new ObjectQL());
      ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
      await ql.init();
      ql.setCryptoProvider({
        encrypt: async (plain: string) => ({ id: 'sealed', kmsKeyId: 'local', alg: 'test-b64', version: 1, ciphertext: Buffer.from(plain).toString('base64') }),
        decrypt: async (handle: Row) => Buffer.from(handle.ciphertext, 'base64').toString('utf8'),
      } as any);
      ql.registerApp({
        id: 'com.objectstack.qa.swa', name: 'swa', version: '1.0.0', type: 'plugin', scope: 'system',
        objects: [
          { ...THING, sharingModel: 'public_read_write', fields: { name: field('name'), scratch: field('scratch'), salary: field('salary'), token: field('token', { internal: true }), pin: { type: 'secret', name: 'pin' } } },
          { name: 'sys_secret', label: 'Secret', fields: Object.fromEntries(['namespace', 'key', 'kms_key_id', 'alg', 'ciphertext'].map((n) => [n, field(n)]).concat([['version', { type: 'number', name: 'version' }]])) },
        ],
      } as any);
      await ql.syncSchemas();
      await installDefaultOrganization(ql);
      const services: Row = {
        manifest: { register: vi.fn() }, objectql: ql,
        metadata: { get: async (type: string, name: string) => (type === 'permission' ? (name === MEMBER.name ? MEMBER : null) : ql.getSchema(name) ?? null), list: async () => [MEMBER] },
      };
      const ctx = { logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }, registerService: vi.fn(), getService: (name: string) => { if (!(name in services)) throw new Error(`service not registered: ${name}`); return services[name]; } };
      const security = new SecurityPlugin({ fallbackPermissionSet: MEMBER.name });
      await security.init(ctx as any);
      await security.start(ctx as any);
      // Values the caller did not send, as an app's own hook or default sets them.
      ql.registerHook('beforeInsert', async (c: any) => { Object.assign(c.input.data, { scratch: 's', salary: 'hidden salary', token: 'hidden token' }); }, { object: THING.name });
      bind(ql, sources.map((source, i) => ({ events: ['afterInsert'], source, priority: 100 + i })));
      const send = openRoutes(ql, { userId: 'usr_member', positions: [], permissions: [MEMBER.name], posture: 'MEMBER' });
      const one = await send('POST', '', { name: 'a', pin: 'hidden pin' });
      const many = await send('POST', '/createMany', [{ name: 'b' }]);
      expect([one.status, many.status]).toEqual([201, 201]);
      expect(JSON.stringify([one, many])).not.toContain('hidden');
      const shown = (record: Row) => ({ ...record, id: typeof record.id, created_at: 0, updated_at: 0 });
      answers.push({ one: shown(one.body.record), many: shown(many.body.records[0]) });
      // CONTROL: the values are stored, and the system reads them.
      expect(await ql.findOne(THING.name, { where: { name: 'a' }, ...SYS })).toMatchObject({ scratch: 's', salary: 'hidden salary' });
      await ql.destroy();
      engine = undefined;
    }
    expect(answers[1]).toEqual(answers[0]);
    for (const key of ['scratch', 'salary', 'token']) expect(answers[1].one).not.toHaveProperty(key);
    expect(answers[1]).toMatchObject({ one: { id: 'string', name: 'a' }, many: { id: 'string', name: 'b' } });
  });
});
