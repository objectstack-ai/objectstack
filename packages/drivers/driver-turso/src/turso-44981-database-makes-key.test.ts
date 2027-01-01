// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44981] `databaseMakesKey` on both faces of the driver. The remote face reads
 * the remote catalog, and an import that asks it sends each row of a table that
 * numbers its rows once, also when the answer is lost on the way.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { runImport, type ImportProtocolLike } from '@objectstack/core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TursoDriver } from './turso-driver.js';

const BYPASS = { bypassTenantAudit: true } as never;
const QUIET = { warn() {}, error() {}, info() {}, debug() {} };
const text = { type: 'text' };
const TABLES = [
  'create table numbers (id integer primary key, title text)',
  'create table texts (id text primary key, title text)',
  'create table uuids (id uuid primary key, title text)',
];

const scratch = mkdtempSync(join(tmpdir(), 'turso-44981-'));
let files = 0;
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe.each(['local', 'remote'])('[#44981] who makes the key, on the %s face', (face) => {
  let client: Client;
  let driver: TursoDriver;

  beforeEach(async () => {
    const url = `file:${join(scratch, `${files++}.db`)}`;
    client = createClient({ url });
    await client.batch(TABLES, 'write');
    driver = new TursoDriver(face === 'remote' ? { url: 'libsql://bench.turso.io', client } : { url });
    (driver as unknown as { logger: unknown }).logger = QUIET;
    await driver.connect();
    for (const table of ['numbers', 'texts', 'uuids']) {
      driver.registerExternalObject({ name: `ext_${table}`, external: { remoteName: table }, fields: { id: text, title: text } } as never);
    }
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await driver.disconnect();
    client.close();
  });

  it('only the table that numbers its rows makes the key', async () => {
    expect(await driver.databaseMakesKey('ext_numbers')).toBe(true);
    expect(await driver.databaseMakesKey('ext_texts')).toBe(false);
    expect(await driver.databaseMakesKey('ext_uuids')).toBe(false);
    await driver.syncSchema('own', { name: 'own', fields: { title: text } } as never);
    expect(await driver.databaseMakesKey('own')).toBe(false);
  });

  it('[#47314] the driver gives the keys of the others, in the form a create gives', async () => {
    expect(await driver.makeKeys('ext_numbers', 2)).toBeUndefined();
    expect(await driver.makeKeys('ext_texts', 2)).toEqual([expect.stringMatching(/^[\w-]{16}$/), expect.stringMatching(/^[\w-]{16}$/)]);
    expect(await driver.makeKeys('ext_uuids', 1)).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/)]);
    await driver.syncSchema('own', { name: 'own', fields: { title: text } } as never);
    expect(await driver.makeKeys('own', 1)).toBeUndefined();
  });

  it('an import stores each row once, also one whose answer was lost', async () => {
    const p: ImportProtocolLike = {
      findData: async () => [],
      updateData: async () => ({}),
      createData: async ({ object, data }) => {
        const record = await driver.create(object, data, BYPASS);
        if (data.title === 'b') throw new TypeError('fetch failed');
        return { record };
      },
      createManyData: async ({ object, records }) => ({ records: await driver.bulkCreate(object, records, BYPASS) }),
      databaseMakesKey: ({ object }) => driver.databaseMakesKey(object),
    };
    const summary = await runImport({
      p, objectName: 'ext_numbers', metaMap: new Map([['title', { name: 'title', type: 'text' }]]),
      rows: [{ title: 'a' }, { title: 'b' }, { title: 'c' }], writeMode: 'insert', matchFields: [], dryRun: false,
      runAutomations: false, trimWhitespace: true, createMissingOptions: false, skipBlankMatchKey: false,
    });
    expect(summary.results).toMatchObject([
      { ok: true, id: '1' }, { ok: false, code: 'IMPORT_ROW_OUTCOME_UNKNOWN' }, { ok: true, id: '3' },
    ]);
    const { rows } = await client.execute('select id, title from numbers order by id');
    expect(rows.map((row) => ({ ...row }))).toEqual([{ id: 1, title: 'a' }, { id: 2, title: 'b' }, { id: 3, title: 'c' }]);
  });
});

describe('[#44981] a remote catalog that cannot be read', () => {
  it('ends the question with the fault, not with an answer', async () => {
    const client = createClient({ url: `file:${join(scratch, `${files++}.db`)}` });
    const driver = new TursoDriver({ url: 'libsql://bench.turso.io', client });
    (driver as unknown as { logger: unknown }).logger = QUIET;
    await driver.connect();
    driver.registerExternalObject({ name: 'ext', external: { remoteName: 'numbers' }, fields: { id: text } } as never);
    vi.spyOn(client, 'execute').mockRejectedValue(new Error('unreachable'));
    await expect(driver.databaseMakesKey('ext')).rejects.toMatchObject({ status: 500 });
    await expect(driver.makeKeys('ext', 1)).rejects.toMatchObject({ status: 500 });
    vi.restoreAllMocks();
    await driver.disconnect();
    client.close();
  });
});
