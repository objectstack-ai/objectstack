// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47352] A package made in Studio is known on a remote libSQL database too.
 *
 * The Turso REMOTE face has `getKnex` and refuses it, and answers raw SQL
 * through `execute()` alone. CI has no such server, so the remote double here is
 * the local driver with that face's own refusal put on `getKnex`; the answers
 * of `execute()` come from a real SQLite file.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Loaded here, not inside a case: the source under test imports them when it runs.
import '@objectstack/cloud-connection';
import '@objectstack/metadata-protocol';
import '@objectstack/runtime';
import '@objectstack/service-datasource';
import '@objectstack/spec/system';
import { SqlDriver } from '@objectstack/driver-sql';
import { TursoDriver } from '@objectstack/driver-turso';
import { packagesNotKnownHere } from './installed-packages-reading.js';

const STUDIO = 'com.example.studio';
const DELIVERED = 'com.example.delivered';
const OTHER = 'com.example.other';
/** Bound into the read, and asserted ABSENT from what the run prints (#21418). */
const SENTINEL = 'SENTINEL-21418-BOUND-VALUE';
const ASKED = [STUDIO, `${STUDIO}.custom`, DELIVERED, OTHER];

let driver: SqlDriver;
let said: ReturnType<typeof vi.spyOn>;
/** Where the driver logs a raw statement the database refused. */
let logged: ReturnType<typeof vi.spyOn>;

const raw = (statement: string) => driver.getKnex().raw(statement);
const ask = (on: unknown) => packagesNotKnownHere({ kernel: { getService: () => undefined }, driver: on }, ASKED);
/** What the run printed on stderr, colours cut. */
const stderr = (): string[] => said.mock.calls.map((call: unknown[]) => String(call[0]).replace(/\u001b\[[0-9;]*m/g, ''));

/** The driver as the remote face answers: `getKnex` refuses, the catalog read and `execute` answer. */
const remote = (execute: unknown = driver.execute.bind(driver)) => ({
  getKnex: () => TursoDriver.prototype.getKnex.call({ isRemote: true } as unknown as TursoDriver),
  listPhysicalColumns: (table: string) => driver.listPhysicalColumns(table),
  execute,
});

beforeEach(() => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  said = vi.spyOn(console, 'error').mockImplementation(() => {});
  logged = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  said.mockRestore();
  logged.mockRestore();
  await driver.disconnect();
});

async function storePackages(): Promise<void> {
  await raw('CREATE TABLE sys_packages (id TEXT, version TEXT, manifest TEXT, PRIMARY KEY (id, version))');
  await raw(`INSERT INTO sys_packages VALUES ('${STUDIO}', '1.0.0', '{"scope":"environment"}'), ('${DELIVERED}', '1.0.0', '{"scope":"system"}')`);
}

describe('the packages sys_packages holds (#47352)', () => {
  it('knows a package made in Studio on a remote database, as on a local file', async () => {
    await storePackages();
    expect(() => remote().getKnex()).toThrow(expect.objectContaining({ code: 'NOT_IMPLEMENTED', status: 501 }));
    for (const on of [driver, remote()]) expect(await ask(on)).toEqual(new Set([DELIVERED, OTHER]));
    expect(stderr()).toEqual([]);
  });

  it('knows none, and says nothing, where the table is absent', async () => {
    for (const on of [driver, remote()]) expect(await ask(on)).toEqual(new Set(ASKED));
    expect(logged).not.toHaveBeenCalled();
    // A driver with no catalog read: the database's own "no such table" is the same answer.
    expect(await ask({ execute: driver.execute.bind(driver) })).toEqual(new Set(ASKED));
    expect(stderr()).toEqual([]);
  });

  it('knows none, and says why, where the read is refused for another reason', async () => {
    await storePackages();
    const refused = remote(() => Promise.reject(new Error('SERVER_ERROR: Server returned HTTP status 401')));
    expect(await ask(refused)).toEqual(new Set(ASKED));
    expect(stderr()).toEqual([expect.stringMatching(/sys_packages could not be read.*HTTP status 401/)]);
  });

  it('says it of a local file as well', async () => {
    await raw('CREATE TABLE sys_packages (id TEXT, version TEXT)');
    expect(await ask(driver)).toEqual(new Set(ASKED));
    expect(stderr()).toEqual([expect.stringMatching(/sys_packages could not be read.*no such column: manifest/)]);
  });

  it('prints the reason without a value bound into the statement', async () => {
    await raw('CREATE TABLE sys_packages (id TEXT, version TEXT)');
    const refusal = vi.fn<(error: unknown) => void>();
    const execute = (sql: string, ids?: unknown[]) => driver.execute(sql, ids).catch((error: unknown) => { refusal(error); throw error; });
    await packagesNotKnownHere({ kernel: { getService: () => undefined }, driver: remote(execute) }, [SENTINEL]);
    // The refusal itself carries the value, so the line below is what the cut left.
    expect(String((refusal.mock.calls[0][0] as Error).cause)).toContain(SENTINEL);
    expect(stderr()).toEqual([expect.stringMatching(/sys_packages could not be read.*no such column: manifest/)]);
    expect(stderr().join()).not.toContain(SENTINEL);
  });

  it('knows none where the driver runs no SQL', async () => {
    for (const on of [undefined, {}, { execute: async () => null }]) expect(await ask(on)).toEqual(new Set(ASKED));
    expect(stderr()).toEqual([]);
  });
});
