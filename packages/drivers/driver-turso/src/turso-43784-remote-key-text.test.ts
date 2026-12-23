// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43784] A remote Turso datasource, on an external table keyed by a 64-bit
 * integer: a key text SQLite would round is refused at every door and reaches
 * no other row, and an integer past 2^53 is read as its own digits.
 *
 * Before this, a delete by `'9007199254740993.0'` removed row 9007199254740992,
 * and one key past 2^53 failed the whole list.
 *
 * `SqlDriver` on `schemaMode: 'external'` over the same file is the reference:
 * both faces answer by one rule. A table keyed by text, declared alike, runs
 * beside it, because the same texts are whole keys there.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqlDriver } from '@objectstack/driver-sql';
import { markFilterSubtreeProvenance, type FilterCondition } from '@objectstack/spec/data';
import { withExactIntegers } from './remote-exact-integers.js';
import type { RemoteTransport } from './remote-transport.js';
import { TursoDriver } from './turso-driver.js';

const EVEN = '9007199254740992';
const ODD = '9007199254740993';
const SMALLEST = '-9223372036854775808';
const LARGEST = '9223372036854775807';
const KEYS = [SMALLEST, '1', EVEN, ODD, LARGEST];
/** Each names no row of `numbers`, or names it in a spelling SQLite rounds. */
const ROUNDED = [`${ODD}.0`, `${EVEN}.5`, '-9223372036854775809', '1.0', '1e0', '18446744073709551616'];
const BYPASS = { bypassTenantAudit: true } as never;
const QUIET = { warn() {}, error() {}, info() {}, debug() {} };
const refusedWrite = { code: 'VALIDATION_FAILED', status: 400, fields: [expect.objectContaining({ field: 'id' })] };
const refusedFilter = { code: 'INVALID_FILTER', status: 400 };

const text = { type: 'text' };
const OBJECTS = [
  { name: 'ext_numbers', external: { remoteName: 'numbers' }, fields: { id: text, title: text, amount: { type: 'number' } } },
  { name: 'ext_texts', external: { remoteName: 'texts' }, fields: { id: text, title: text } },
  {
    name: 'ext_children', external: { remoteName: 'children' },
    fields: { id: text, parent: { type: 'lookup', reference: 'ext_numbers' }, quantity: text },
  },
];

const scratch = mkdtempSync(join(tmpdir(), 'turso-43784-'));
let files = 0;
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let url: string;
/** Reads and seeds the file beside the drivers. */
let bench: Client;
const open: Array<{ disconnect(): Promise<void> }> = [];

beforeEach(async () => {
  url = `file:${join(scratch, `${files++}.db`)}`;
  bench = createClient({ url, intMode: 'string' });
  await bench.batch([
    'create table numbers (id bigint primary key, title text, amount bigint)',
    'create table texts (id text primary key, title text)',
    'create table children (id bigint primary key, parent bigint, quantity bigint)',
    ...KEYS.flatMap((key) => [
      `insert into numbers values (${key}, 'old', ${key})`,
      `insert into children values (${key}, ${key}, 1)`,
    ]),
    ...ROUNDED.map((key) => `insert into texts values ('${key}', 'old')`),
  ], 'write');
});
afterEach(async () => {
  for (const driver of open.splice(0)) await driver.disconnect();
  bench.close();
});

/** The remote face over the file, on a supplied client. */
async function remote(intMode: 'number' | 'bigint' = 'bigint') {
  const client = createClient({ url, intMode });
  const driver = new TursoDriver({ url: 'libsql://bench.turso.io', client });
  const logger = { ...QUIET, warn: vi.fn() };
  (driver as unknown as { logger: unknown }).logger = logger;
  await driver.connect();
  open.push(driver);
  for (const object of OBJECTS) driver.registerExternalObject(object as never);
  return { driver, client, logger };
}

async function reference(): Promise<SqlDriver> {
  const driver = new SqlDriver({
    client: 'better-sqlite3', connection: { filename: url.slice('file:'.length) }, useNullAsDefault: true, schemaMode: 'external',
  });
  (driver as unknown as { logger: unknown }).logger = QUIET;
  await driver.connect();
  open.push(driver);
  for (const object of OBJECTS) driver.registerExternalObject(object as never);
  return driver;
}

const rowsOf = async (table: string) =>
  (await bench.execute(`select * from ${table} order by id`)).rows.map((row) => ({ ...row }));

type Door = (driver: SqlDriver, object: string, id: string) => Promise<unknown>;

const FILTERS: Record<string, (id: string) => FilterCondition> = {
  'a bare id': (id) => ({ id }),
  $eq: (id) => ({ id: { $eq: id } }),
  $ne: (id) => ({ id: { $ne: id } }),
  $in: (id) => ({ id: { $in: ['1', id] } }),
  $nin: (id) => ({ id: { $nin: [id] } }),
  $gte: (id) => ({ id: { $gte: id } }),
  $lt: (id) => ({ id: { $lt: id } }),
  $between: (id) => ({ id: { $between: [id, id] } }),
  'a nested group': (id) => ({ $or: [{ title: 'none' }, { $not: { id } }] }),
};
const FILTER_DOORS: Record<string, Door> = {
  find: (d, o, id) => d.find(o, { where: { id } }),
  findOne: (d, o, id) => d.findOne(o, { where: { id } }),
  count: (d, o, id) => d.count(o, { where: { id } }),
  distinct: (d, o, id) => d.distinct(o, 'id', { id }),
  aggregate: (d, o, id) => d.aggregate(o, { where: { id }, groupBy: ['id'], aggregations: [{ function: 'count', alias: 'n' }] } as never),
  updateMany: (d, o, id) => d.updateMany(o, { where: { id } }, { title: 'new' }, BYPASS),
  deleteMany: (d, o, id) => d.deleteMany(o, { where: { id } }, BYPASS),
};
const ID_DOORS: Record<string, Door> = {
  update: (d, o, id) => d.update(o, id, { title: 'new' }, BYPASS),
  delete: (d, o, id) => d.delete(o, id, BYPASS),
  upsert: (d, o, id) => d.upsert(o, { id, title: 'new' }, undefined, BYPASS),
  create: (d, o, id) => d.create(o, { id, title: 'new' }, BYPASS),
  'create by _id': (d, o, id) => d.create(o, { _id: id, title: 'new' }, BYPASS),
  // The good key comes first: nothing may be written before the bad one is seen.
  bulkCreate: (d, o, id) => d.bulkCreate(o, [{ id: '7', title: 'new' }, { id, title: 'new' }], BYPASS),
  bulkUpdate: (d, o, id) => d.bulkUpdate(o, [{ id: '1', data: { title: 'new' } }, { id, data: { title: 'new' } }], BYPASS),
  bulkDelete: (d, o, id) => d.bulkDelete(o, ['1', id], BYPASS),
};

describe('[#43784] a key text SQLite would round, on the remote face', () => {
  it.each(Object.keys(FILTER_DOORS))('%s refuses it as a filter and changes nothing', async (door) => {
    const { driver } = await remote();
    const before = await rowsOf('numbers');
    for (const id of ROUNDED) await expect(FILTER_DOORS[door]!(driver, 'ext_numbers', id), id).rejects.toMatchObject(refusedFilter);
    expect(await rowsOf('numbers')).toEqual(before);
  });

  it.each(Object.keys(ID_DOORS))('%s refuses it as an id and writes nothing', async (door) => {
    const { driver } = await remote();
    const before = await rowsOf('numbers');
    for (const id of ROUNDED) await expect(ID_DOORS[door]!(driver, 'ext_numbers', id), id).rejects.toMatchObject(refusedWrite);
    expect(await rowsOf('numbers')).toEqual(before);
  });

  it.each(Object.keys(FILTERS))('%s is judged', async (name) => {
    const { driver } = await remote();
    for (const id of ROUNDED) await expect(driver.count('ext_numbers', { where: FILTERS[name]!(id) }), id).rejects.toMatchObject(refusedFilter);
  });

  it('is refused on a supplied client left on the default intMode', async () => {
    const { driver } = await remote('number');
    await expect(driver.delete('ext_numbers', `${ODD}.0`, BYPASS)).rejects.toMatchObject(refusedWrite);
    await expect(driver.deleteMany('ext_numbers', { where: { id: `${ODD}.0` } }, BYPASS)).rejects.toMatchObject(refusedFilter);
    expect(await rowsOf('numbers')).toHaveLength(KEYS.length);
  });

  it('ends the call when the column types cannot be read, and is judged again on the next one', async () => {
    const { driver, client } = await remote();
    const run = client.execute.bind(client);
    const execute = vi.spyOn(client, 'execute').mockImplementation(((statement: never) =>
      JSON.stringify(statement).includes('pragma_table_info') ? Promise.reject(new Error('stream closed')) : run(statement)) as never);
    const id = `${ODD}.0`;
    for (const call of [
      () => driver.delete('ext_numbers', id, BYPASS),
      () => driver.update('ext_numbers', id, { title: 'new' }, BYPASS),
      () => driver.deleteMany('ext_numbers', { where: { id } }, BYPASS),
      () => driver.find('ext_numbers', { where: { id } }),
    ]) {
      const refusal = await call().then(() => undefined, (err: Error) => err);
      expect(refusal).toMatchObject({ code: 'DATABASE_ERROR', status: 500 });
      expect(refusal!.message).not.toContain('stream closed');
    }
    // The catalog alone was asked. A key in plain digits needs no reading.
    expect(execute.mock.calls.filter((call) => !JSON.stringify(call).includes('pragma_table_info'))).toEqual([]);
    expect(await driver.findOne('ext_numbers', { where: { id: ODD } })).toMatchObject({ id: ODD });
    execute.mockRestore();
    await expect(driver.delete('ext_numbers', id, BYPASS)).rejects.toMatchObject(refusedWrite);
    expect((await rowsOf('numbers')).filter((row) => row.title === 'old')).toHaveLength(KEYS.length);
  });

  it('is refused on a lookup over an integer column, and compared on a field that holds no key', async () => {
    const { driver } = await remote();
    await expect(driver.find('ext_children', { where: { parent: '1.0' } })).rejects.toMatchObject(refusedFilter);
    expect(await driver.count('ext_children', { where: { quantity: '1.0' } })).toBe(KEYS.length);
  });

  it('names the field to an author, and to the server log alone otherwise', async () => {
    const { driver, logger } = await remote();
    const unmarked = await driver.count('ext_numbers', { where: { id: '1.0' } }).catch((e: Error) => e) as Error;
    expect(unmarked.message).not.toContain('"id"');
    expect(logger.warn.mock.calls.flat().join('\n')).toContain('"id"');
    const where = markFilterSubtreeProvenance({ id: '1.0' }, 'author');
    // Asked of the transport: the driver's own filter rewrite hands it an unmarked copy.
    const transport = (driver as unknown as { remoteTransport: RemoteTransport }).remoteTransport;
    const marked = await transport.count('ext_numbers', { where: where as FilterCondition }, 'numbers').catch((e: Error) => e) as Error;
    expect(marked.message).toContain('"id"');
  });

  it('is a whole key in a table keyed by text', async () => {
    const { driver } = await remote();
    for (const id of ROUNDED) {
      expect(await driver.find('ext_texts', { where: { id } })).toEqual([{ id, title: 'old' }]);
      expect(await driver.update('ext_texts', id, { title: 'new' }, BYPASS)).toEqual({ id, title: 'new' });
      expect(await driver.delete('ext_texts', id, BYPASS)).toBe(true);
    }
    expect(await rowsOf('texts')).toEqual([]);
  });

  it('is an ordinary value on a table this driver created, and costs it no catalog read', async () => {
    const { driver, client } = await remote();
    await driver.syncSchema('own', { name: 'own', fields: { title: text } });
    // Watched before the first write: a reading is kept once it is made.
    const execute = vi.spyOn(client, 'execute');
    await driver.create('own', { id: '1.0', title: '2.0' }, BYPASS);
    expect(await driver.find('own', { where: { title: '2.0' } })).toMatchObject([{ id: '1.0' }]);
    expect(await driver.delete('own', '1.0', BYPASS)).toBe(true);
    expect(execute.mock.calls.map((call) => JSON.stringify(call))).not.toContainEqual(expect.stringContaining('pragma_table_info'));
  });

  it('reads the catalog once per table, and only for such a text', async () => {
    const { driver, client } = await remote();
    const execute = vi.spyOn(client, 'execute');
    const catalogReads = () => execute.mock.calls.filter((call) => JSON.stringify(call).includes('pragma_table_info')).length;
    await driver.find('ext_numbers', { where: { id: ODD } });
    expect(catalogReads()).toBe(0);
    for (const id of ROUNDED) await driver.find('ext_numbers', { where: { id } }).catch(() => undefined);
    await driver.delete('ext_numbers', '1.0', BYPASS).catch(() => undefined);
    expect(catalogReads()).toBe(1);
  });
});

describe('[#43784] an integer past 2^53, on the remote face', () => {
  it('is read, changed and removed by its own digits, and no neighbour is', async () => {
    const { driver } = await remote();
    for (const id of [EVEN, ODD, SMALLEST, LARGEST]) {
      expect(await driver.findOne('ext_numbers', { where: { id } })).toMatchObject({ id, title: 'old' });
      expect(await driver.update('ext_numbers', id, { title: id }, BYPASS)).toMatchObject({ id, title: id });
      expect((await rowsOf('numbers')).filter((row) => row.title === id)).toMatchObject([{ id }]);
      expect(await driver.upsert('ext_numbers', { id, title: 'again' }, undefined, BYPASS)).toMatchObject({ id, title: 'again' });
      expect(await driver.delete('ext_numbers', id, BYPASS)).toBe(true);
      expect((await rowsOf('numbers')).map((row) => row.id)).not.toContain(id);
    }
    expect(await rowsOf('numbers')).toMatchObject([{ id: '1', title: 'old' }]);
  });

  it('is answered as SqlDriver answers it', async () => {
    const { driver } = await remote();
    const local = await reference();
    const reads: Record<string, (d: SqlDriver) => Promise<unknown>> = {
      list: (d) => d.find('ext_numbers', { orderBy: [{ field: 'id', order: 'asc' }] }),
      'one column': (d) => d.find('ext_numbers', { fields: ['amount'], orderBy: [{ field: 'id', order: 'asc' }] }),
      related: (d) => d.find('ext_children', { orderBy: [{ field: 'id', order: 'asc' }] }),
      groups: async (d) => (await d.aggregate('ext_numbers', { groupBy: ['id'], aggregations: [{ function: 'count', alias: 'n' }] } as never))
        .sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1)),
      largest: (d) => d.aggregate('ext_numbers', { aggregations: [{ function: 'max', field: 'amount', alias: 'm' }] } as never),
      total: (d) => d.aggregate('ext_numbers', {
        where: { id: ODD }, aggregations: [{ function: 'sum', field: 'amount', alias: 's' }],
      } as never),
      distinct: async (d) => (await d.distinct('ext_numbers', 'id')).map(String).sort(),
    };
    for (const [name, read] of Object.entries(reads)) expect(await read(driver), name).toEqual(await read(local));
    expect(((await reads.list!(driver)) as Array<{ id: unknown }>).map((row) => row.id)).toEqual([SMALLEST, 1, EVEN, ODD, LARGEST]);
  });

  it('is read by the client the driver creates', async () => {
    // The least of a libSQL server: one row of one 64-bit integer, whatever is asked.
    const cell = { type: 'integer', value: ODD };
    const result = { cols: [{ name: 'id' }], rows: [[cell]], affected_row_count: 0, last_insert_rowid: null };
    const server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk) => { body += chunk; });
      request.on('end', () => {
        if (request.method === 'GET') {
          response.writeHead(request.url === '/v3' ? 200 : 404).end();
          return;
        }
        const { requests } = JSON.parse(body) as { requests: Array<{ type: string }> };
        const results = requests.map(({ type }) =>
          ({ type: 'ok', response: type === 'execute' ? { type, result } : { type } }));
        response.setHeader('content-type', 'application/json').end(JSON.stringify({ baton: null, base_url: null, results }));
      });
    });
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    try {
      const driver = new TursoDriver({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
      await driver.connect();
      open.push(driver);
      driver.registerExternalObject(OBJECTS[0] as never);
      expect(await driver.find('ext_numbers', {})).toEqual([{ id: ODD }]);
      expect((await driver.getLibsqlClient()!.execute('select id')).rows[0]!.id).toBe(ODD);
    } finally {
      await new Promise((closed) => { server.close(closed); server.closeAllConnections(); });
    }
  });
});

describe('[#43784] withExactIntegers', () => {
  it('answers no bigint from execute, batch or a transaction, by name or by position', async () => {
    const client = withExactIntegers(createClient({ url, intMode: 'bigint' }));
    const sql = `select 1 as small, ${ODD} as large, 1.5 as real, null as none, 2 as small`;
    const tx = await client.transaction('read');
    const results = [await client.execute(sql), ...(await client.batch([sql], 'read')), await tx.execute(sql)];
    tx.close();
    for (const { rows } of results) {
      expect({ ...rows[0] }).toEqual({ small: 1, large: ODD, real: 1.5, none: null });
      expect(Array.from(rows[0]!)).toEqual([1, ODD, 1.5, null, 2]);
    }
    client.close();
    expect(client.closed).toBe(true);
  });
});
