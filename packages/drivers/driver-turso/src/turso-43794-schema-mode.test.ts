// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43794] A Turso datasource keeps the `schemaMode` it is given, in every
 * transport mode.
 *
 * The driver dropped it. Past 2^53 a list over an external local file answered
 * a row with its neighbour's id, and a delete by that id removed the neighbour.
 * The schema doors also ran on a database declared external.
 */

import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqlDriver } from '@objectstack/driver-sql';
import { TursoDriver, type TursoDriverConfig } from './turso-driver.js';

const EVEN = '9007199254740992';
const ODD = '9007199254740993';
const BYPASS = { bypassTenantAudit: true } as never;
const refused = { code: 'EXTERNAL_SCHEMA_MODE_VIOLATION', status: 403 };
const text = { type: 'text' };
const EXTERNAL = { name: 'ext_keys', external: { remoteName: 'keys' }, fields: { id: text, title: text } };

const scratch = mkdtempSync(join(tmpdir(), 'turso-43794-'));
let files = 0;
const open: Array<() => unknown> = [];
afterEach(async () => {
  for (const close of open.splice(0).reverse()) await close();
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const MODES = ['local', 'replica', 'remote'] as const;
type Mode = (typeof MODES)[number];

/** A file with two neighbouring keys, a driver over it, and a client that reads it beside the driver. */
async function setup(mode: Mode, schemaMode?: TursoDriverConfig['schemaMode']) {
  const url = `file:${join(scratch, `${files++}.db`)}`;
  const bench = createClient({ url, intMode: 'string' });
  open.push(() => bench.close());
  await bench.batch([
    'create table keys (id bigint primary key, title text)',
    `insert into keys values (${EVEN}, 'even'), (${ODD}, 'odd')`,
  ], 'write');
  const config: Record<Mode, () => TursoDriverConfig> = {
    local: () => ({ url }),
    // Nothing is synced: the replica's own file is what its reads and writes run on.
    replica: () => ({
      url, syncUrl: 'libsql://bench.turso.io', sync: { onConnect: false, intervalSeconds: 0 },
      client: { sync: async () => undefined, close() {} } as unknown as Client,
    }),
    remote: () => ({ url: 'libsql://bench.turso.io', client: createClient({ url, intMode: 'bigint' }) }),
  };
  const driver = new TursoDriver({ ...config[mode](), ...(schemaMode ? { schemaMode } : {}) });
  (driver as unknown as { logger: unknown }).logger = { warn() {}, error() {}, info() {}, debug() {} };
  expect(driver.transportMode).toBe(mode);
  await driver.connect();
  open.push(() => driver.disconnect());
  const tables = async () =>
    (await bench.execute(`select name from sqlite_master where type = 'table' and name not like 'sqlite_%'`))
      .rows.map((row) => String(row.name)).sort();
  const titles = async () => (await bench.execute('select title from keys order by id')).rows.map((row) => row.title);
  return { driver, url, bench, tables, titles };
}

for (const mode of MODES) {
  describe(`[#43794] schemaMode in ${mode} mode`, () => {
    it('a listed key past 2^53 is its own, and reaches its own row', async () => {
      const { driver, url, titles } = await setup(mode, 'external');
      driver.registerExternalObject(EXTERNAL as never);
      const listed = await driver.find('ext_keys', { orderBy: [{ field: 'id', order: 'asc' }] });
      expect(listed).toEqual([{ id: EVEN, title: 'even' }, { id: ODD, title: 'odd' }]);

      const reference = new SqlDriver({
        client: 'better-sqlite3', connection: { filename: url.slice('file:'.length) }, useNullAsDefault: true, schemaMode: 'external',
      });
      open.push(() => reference.disconnect());
      reference.registerExternalObject(EXTERNAL as never);
      expect(listed).toEqual(await reference.find('ext_keys', { orderBy: [{ field: 'id', order: 'asc' }] }));

      const id = listed[1]!.id as string;
      expect(await driver.update('ext_keys', id, { title: 'new' }, BYPASS)).toEqual({ id: ODD, title: 'new' });
      expect(await titles()).toEqual(['even', 'new']);
      expect(await driver.delete('ext_keys', id, BYPASS)).toBe(true);
      expect(await titles()).toEqual(['even']);
    });

    for (const schemaMode of ['external', 'validate-only'] as const) {
      it(`refuses every schema door on '${schemaMode}', and runs nothing`, async () => {
        const { driver, tables, titles } = await setup(mode, schemaMode);
        const own = { name: 'own', fields: { active: { type: 'boolean' } } };
        for (const [door, call] of [
          ['initObjects', () => driver.initObjects([own])],
          ['syncSchema', () => driver.syncSchema('own', own)],
          ['syncSchemasBatch', () => driver.syncSchemasBatch([{ object: 'own', schema: own }])],
          ['dropTable', () => driver.dropTable('keys')],
        ] as const) {
          await expect(call(), door).rejects.toMatchObject(refused);
        }
        expect(await tables()).toEqual(['keys']);
        expect(await titles()).toEqual(['even', 'odd']);
      });
    }

    it('a refused object is still read by its declared types', async () => {
      const { driver, bench } = await setup(mode, 'external');
      await bench.execute('create table own (id text primary key, active integer)');
      await bench.execute(`insert into own values ('a', 1)`);
      const own = { name: 'own', fields: { active: { type: 'boolean' } } };
      await expect(driver.syncSchemasBatch([{ object: 'own', schema: own }])).rejects.toMatchObject(refused);
      expect(await driver.find('own', {})).toEqual([{ id: 'a', active: true }]);
    });

    for (const schemaMode of [undefined, 'managed'] as const) {
      it(`creates and drops a table on ${schemaMode ?? 'an undeclared schemaMode'}, as before`, async () => {
        const { driver, tables } = await setup(mode, schemaMode);
        await driver.initObjects([{ name: 'own', fields: { title: text } }]);
        expect(await tables()).toContain('own');
        await driver.dropTable('own');
        expect(await tables()).not.toContain('own');
      });
    }
  });
}
