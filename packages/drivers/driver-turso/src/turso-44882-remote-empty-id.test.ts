// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44882] A new row of an external table on a remote Turso database that sends
 * its `id` as `null`, as an empty text or not at all gets the key the local face
 * gives it, and the answer carries it.
 *
 * Before this, `null` and `''` were stored as sent, so no id reached the row
 * again, and a row without an `id` was refused with a datatype mismatch on an
 * `INTEGER PRIMARY KEY`, whose number the database makes.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TursoDriver } from './turso-driver.js';

const BYPASS = { bypassTenantAudit: true } as never;
const QUIET = { warn() {}, error() {}, info() {}, debug() {} };
const text = { type: 'text' };
const NANOID = /^[\w-]{16}$/;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

const scratch = mkdtempSync(join(tmpdir(), 'turso-44882-'));
let files = 0;
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let client: Client;
let driver: TursoDriver;

beforeEach(async () => {
  client = createClient({ url: `file:${join(scratch, `${files++}.db`)}` });
  await client.batch([
    'create table texts (id text primary key, title text, code text unique)',
    'create table numbers (id integer primary key, title text, code text unique)',
    'create table uuids (id uuid primary key, title text, code text unique)',
    'create table log (id integer primary key, line text)',
    // Its insert is not the row the caller sent, and its rowid is another one.
    `create trigger noted after insert on numbers begin insert into log (id, line) values (new.id + 100, 'x'); end`,
  ], 'write');
  driver = new TursoDriver({ url: 'libsql://bench.turso.io', client });
  (driver as unknown as { logger: unknown }).logger = QUIET;
  await driver.connect();
  for (const table of ['texts', 'numbers', 'uuids']) {
    driver.registerExternalObject({ name: `ext_${table}`, external: { remoteName: table }, fields: { id: text, title: text, code: text } } as never);
  }
});
afterEach(async () => {
  vi.restoreAllMocks();
  await driver.disconnect();
  client.close();
});

type Row = Record<string, unknown>;
const DOORS: Record<string, (object: string, row: Row) => Promise<Row>> = {
  create: (object, row) => driver.create(object, row, BYPASS),
  bulkCreate: async (object, row) => (await driver.bulkCreate(object, [row], BYPASS))[0]!,
  upsert: (object, row) => driver.upsert(object, row, undefined, BYPASS),
  'upsert on another key': (object, row) => driver.upsert(object, row, ['code'], BYPASS),
};
const EMPTY: Record<string, Row> = {
  'id null': { id: null }, "id ''": { id: '' }, 'no id': {}, '_id null': { _id: null }, "_id ''": { _id: '' },
};
const stored = async (table: string) => (await client.execute(`select id, title from ${table} order by id`)).rows.map((row) => ({ ...row }));

describe('[#44882] a new row without a key, on the remote face', () => {
  describe.each(Object.keys(DOORS))('%s', (door) => {
    it.each(Object.keys(EMPTY))('%s: the row gets the key its column holds', async (empty) => {
      for (const [table, form] of [['texts', NANOID], ['uuids', UUID]] as const) {
        const answer = await DOORS[door]!(`ext_${table}`, { ...EMPTY[empty], title: 'new' });
        expect(answer.id, table).toMatch(form);
        expect(answer).not.toHaveProperty('_id');
        expect(await stored(table)).toEqual([{ id: answer.id, title: 'new' }]);
      }
      const numbered = await DOORS[door]!('ext_numbers', { ...EMPTY[empty], title: 'new' });
      expect(numbered).toMatchObject({ id: 1, title: 'new' });
      expect(await stored('numbers')).toEqual([{ id: 1, title: 'new' }]);
    });

    it('a key that was sent is kept', async () => {
      expect(await DOORS[door]!('ext_texts', { id: 'k-1', title: 'new' })).toMatchObject({ id: 'k-1' });
      expect(await DOORS[door]!('ext_texts', { _id: ' ', title: 'new' })).toMatchObject({ id: ' ' });
      expect(await DOORS[door]!('ext_numbers', { id: '7', title: 'new' })).toMatchObject({ id: 7 });
    });
  });

  it('a batch keys each row on its own, and the answers stay in order', async () => {
    const rows = await driver.bulkCreate('ext_numbers', [{ id: '', title: 'a' }, { id: 40, title: 'b' }, { title: 'c' }], BYPASS);
    expect(rows.map(({ id, title }) => [id, title])).toEqual([[1, 'a'], [40, 'b'], [41, 'c']]);
  });

  it('a row with nothing but an empty id is stored under its key', async () => {
    expect(await driver.create('ext_numbers', { id: null }, BYPASS)).toMatchObject({ id: 1, title: null });
    expect(await driver.upsert('ext_numbers', { id: null }, undefined, BYPASS)).toMatchObject({ id: 2, title: null });
  });

  it('an upsert that merges on another key keeps the stored key', async () => {
    for (const object of ['ext_texts', 'ext_numbers']) {
      const first = await driver.create(object, { title: 'old', code: 'c' }, BYPASS);
      expect(await driver.upsert(object, { id: '', title: 'new', code: 'c' }, ['code'], BYPASS)).toEqual({ ...first, title: 'new' });
    }
  });

  it('an upsert whose key the database makes never overwrites a stored row', async () => {
    await client.batch([
      `create table defaulted (id integer primary key, title text, code text unique default 'x')`,
      `insert into defaulted (title) values ('old')`,
    ], 'write');
    driver.registerExternalObject({ name: 'ext_defaulted', external: { remoteName: 'defaulted' }, fields: { id: text, title: text, code: text } } as never);
    await expect(driver.upsert('ext_defaulted', { title: 'new' }, ['code'], BYPASS)).rejects.toThrow();
    expect(await stored('defaulted')).toEqual([{ id: 1, title: 'old' }]);
  });

  it('a conflict key that no index backs is refused, also for a row that leaves it empty', async () => {
    for (const row of [{ id: null }, { code: 'C1' }, { title: 'new', code: 'C1' }]) {
      await expect(driver.upsert('ext_numbers', row, ['title'], BYPASS)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    }
    expect(await stored('numbers')).toEqual([]);
  });

  it('a text key gets one in a composite key and in a table without a rowid', async () => {
    await client.batch([
      'create table pairs (id text, part text, title text, primary key (id, part))',
      'create table plain (id text primary key, title text) without rowid',
    ], 'write');
    for (const table of ['pairs', 'plain']) {
      driver.registerExternalObject({ name: `ext_${table}`, external: { remoteName: table }, fields: { id: text, title: text } } as never);
      const answer = await driver.create(`ext_${table}`, { id: '', title: 'new' }, BYPASS);
      expect(answer.id, table).toMatch(NANOID);
      expect(await stored(table)).toEqual([{ id: answer.id, title: 'new' }]);
    }
  });

  it('in a short transaction each answer carries the key of its own row', async () => {
    const unit = await driver.beginShortTransaction();
    const inside = { ...(BYPASS as object), transaction: unit } as never;
    expect(await driver.create('ext_numbers', { id: '', title: 'a' }, inside)).toMatchObject({ id: 1, title: 'a' });
    expect(await driver.create('ext_texts', { id: '', title: 't' }, inside)).toMatchObject({ title: 't' });
    expect(await driver.upsert('ext_numbers', { title: 'b' }, ['code'], inside)).toMatchObject({ id: 2, title: 'b' });
    expect((await driver.bulkCreate('ext_numbers', [{ title: 'c' }, { title: 'd' }], inside)).map(({ id }) => id)).toEqual([3, 4]);
    await driver.commit(unit as never);
    expect((await stored('numbers')).map(({ title }) => title)).toEqual(['a', 'b', 'c', 'd']);
  });

  it("the caller's row is not changed", async () => {
    const row = { id: null, title: 'new' };
    await driver.create('ext_texts', row, BYPASS);
    await driver.bulkCreate('ext_texts', [row], BYPASS);
    expect(row).toEqual({ id: null, title: 'new' });
  });

  it('the catalog is read once per table, and only for a row without a key', async () => {
    const execute = vi.spyOn(client, 'execute');
    const catalogReads = () => execute.mock.calls.filter(([statement]) => JSON.stringify(statement).includes('pragma_table_info')).length;
    await driver.create('ext_numbers', { id: 5, title: 'new' }, BYPASS);
    expect(catalogReads()).toBe(0);
    await driver.create('ext_numbers', { title: 'new' }, BYPASS);
    await driver.create('ext_numbers', { id: '', title: 'new' }, BYPASS);
    expect(catalogReads()).toBe(1);
  });

  it('a catalog that cannot be read ends the call, and nothing is written', async () => {
    vi.spyOn(client, 'execute').mockRejectedValue(new Error('unreachable'));
    await expect(driver.create('ext_texts', { id: '', title: 'new' }, BYPASS)).rejects.toMatchObject({ status: 500 });
    vi.restoreAllMocks();
    expect(await stored('texts')).toEqual([]);
  });

  it("a table this driver created is left as it is", async () => {
    await driver.syncSchema('own', { name: 'own', fields: { title: text } } as never);
    expect((await driver.create('own', { title: 'new' }, BYPASS)).id).toMatch(NANOID);
    await driver.create('own', { id: '', title: 'empty' }, BYPASS);
    expect((await stored('own')).map(({ id }) => id)).toContain('');
  });
});
