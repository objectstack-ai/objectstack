// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47949] `os migrate value-shapes` and `files-to-references` over a datasource
 * made in Setup, which lives in a `sys_metadata` row alone. `os serve` connects it,
 * and keeps there the objects that name it and those of an app whose
 * `defaultDatasource` names it. So do these commands:
 *
 *  - it is up: its rows are examined, a bad value is found, and the run is
 *    recorded once nothing is left; a dry run changes nothing in it;
 *  - it is down, switched off or cannot be opened: named with the reason, and no
 *    verified run is recorded.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { LocalCryptoProvider } from '@objectstack/service-settings';
import { isExitSignal } from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateFilesToReferences from './files-to-references.js';
import MigrateValueShapes from './value-shapes.js';

// Paid at module load, not inside a clocked `it()` (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import '@objectstack/objectql';
import '@objectstack/platform-objects/plugin';
import '@objectstack/platform-objects/system';
import '@objectstack/spec/system';
import '@objectstack/service-datasource';
import '@objectstack/cloud-connection';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-storage';
import '@objectstack/spec/migrations';

const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CASE_TIMEOUT_MS = 180_000;
const DATA_KEY = 'ab'.repeat(32);
const ENV_KEYS = ['OS_ARTIFACT_PATH', 'OS_DATABASE_URL', 'DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME', 'NODE_ENV', 'OS_SECRET_KEY',
  'OS_DEV_CRYPTO_KEY', 'OS_CRYPTO_AUTOKEY', 'OS_AUTH_SECRET', 'AUTH_SECRET', 'BETTER_AUTH_SECRET', 'OS_ENVIRONMENT_ID'] as const;

const fields = {
  title: { name: 'title', label: 'Title', type: 'text' },
  spot: { name: 'spot', label: 'Spot', type: 'location' },
  scan: { name: 'scan', label: 'Scan', type: 'image' },
};
const app = (id: string, namespace: string, extra: object = {}) => ({ id, name: namespace, version: '1.0.0', type: 'app', namespace, ...extra });
const place = (name: string, extra: object = {}) => ({ name, label: 'Place', fields, ...extra });
const BAD = JSON.stringify({ latitude: 1, longitude: 2 });
const GOOD = JSON.stringify({ lat: 1, lng: 2 });

let dir: string;
let seeded: string;
let db: string;
let made: string;
let cases = 0;
const savedCwd = process.cwd();
const savedEnv: Record<string, string | undefined> = {};

async function sql(file: string, statement: string, bindings: unknown[] = []): Promise<any[]> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
  try {
    return await (driver as any).knex.raw(statement, bindings);
  } finally {
    await driver.disconnect();
  }
}
const flag = (id = 'adr-0104-value-shapes') => sql(db, `SELECT verified_at, blocking FROM sys_migration WHERE id = '${id}'`);
const verified = [{ verified_at: expect.any(String), blocking: 0 }];
const notVerified = [{ verified_at: null, blocking: 0 }];

/** One run in this process: the `--json` document, and the exit status. */
async function run(command: typeof MigrateValueShapes | typeof MigrateFilesToReferences, ...argv: string[]): Promise<{ payload: any; exitCode: number }> {
  const swallow = ((_chunk: unknown, ...rest: unknown[]) => {
    (rest.find((a) => typeof a === 'function') as (() => void) | undefined)?.();
    return true;
  }) as typeof process.stdout.write;
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(swallow);
  vi.spyOn(process.stderr, 'write').mockImplementation(swallow);
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  let exitCode = 0;
  try {
    try {
      await command.run([...argv, '--json', '--database-url', `file:${db}`], { root: CLI_ROOT });
    } catch (error) {
      if (!isExitSignal(error)) throw error;
      exitCode = (error as { oclif?: { exit?: number } }).oclif?.exit ?? 1;
    }
    return { payload: JSON.parse(stdout.mock.calls.map((c) => String(c[0])).join('').trim()), exitCode };
  } finally {
    vi.restoreAllMocks();
  }
}

const compile = (...manifests: object[]): void => writeFileSync(process.env.OS_ARTIFACT_PATH!, JSON.stringify({
  manifest: { id: 'com.example.sdbundle', name: 'sdbundle', version: '1.0.0', type: 'app' }, packages: manifests.map((manifest) => ({ manifest })),
}));
const store = (type: string, name: string, body: object, packageId: string | null = null) => sql(db,
  "INSERT INTO sys_metadata (id, name, type, state, metadata, package_id) VALUES (?, ?, ?, 'active', ?, ?)", [`${type}_${name}`, name, type, JSON.stringify(body), packageId]);
/** The datasource as Setup stores one. */
const makeInSetup = (extra: object = {}) => store('datasource', 'made_ds', {
  name: 'made_ds', label: 'Made', driver: 'sqlite', origin: 'runtime', schemaMode: 'managed', active: true, config: { filename: made }, ...extra,
});
const DOWN = { driver: 'postgres', config: { url: 'postgres://x@127.0.0.1:1/none' } };
/** What the server left in that database: a table with one row. */
async function fill(table: string, row: { spot?: string; scan?: string } = {}, file = made): Promise<void> {
  // The journal mode the driver sets on every file it serves, so that the file's bytes compare.
  await sql(file, 'PRAGMA journal_mode = WAL');
  await sql(file, `CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY, created_at TEXT, updated_at TEXT, organization_id TEXT, title TEXT, spot TEXT, scan TEXT)`);
  await sql(file, `INSERT INTO ${table} (id, organization_id, title, spot, scan) VALUES ('r1', 'org_sd', 'x', ?, ?)`, [row.spot ?? null, row.scan ?? null]);
}

/** The ways an object comes to live in a datasource made in Setup: its name, and what puts it on the deployment. */
const PLACED: ReadonlyArray<readonly [string, string, () => Promise<unknown>]> = [
  ['an object made in Studio that names it', 'sds_own', () => store('object', 'sds_own', place('sds_own', { datasource: 'made_ds' }))],
  ['the project, whose defaultDatasource alone names it', 'sdp_place', async () =>
    compile(app('com.example.sdh', 'sdh'), app('com.example.sdp', 'sdp', { defaultDatasource: 'made_ds', objects: [place('sdp_place')] }))],
  ['an installed app, whose defaultDatasource alone names it', 'sdi_place', async () => {
    const manifest = app('com.example.sdi', 'sdi', { defaultDatasource: 'made_ds', objects: [place('sdi_place')] });
    mkdirSync(join(process.env.OS_HOME!, 'installed-packages'), { recursive: true });
    writeFileSync(join(process.env.OS_HOME!, 'installed-packages', 'com.example.sdi.json'), JSON.stringify({
      packageId: manifest.id, versionId: '1.0.0', manifestId: manifest.id, version: '1.0.0', manifest,
      installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin', withSampleData: false,
    }));
  }],
  ['an app made in Studio, whose defaultDatasource alone names it', 'sdw_place', async () => {
    await sql(db, 'CREATE TABLE IF NOT EXISTS sys_packages (id TEXT, version TEXT, manifest TEXT, metadata TEXT, hash TEXT, created_at TEXT, updated_at TEXT)');
    await sql(db, "INSERT INTO sys_packages (id, version, manifest, metadata, hash, created_at, updated_at) VALUES ('com.example.sdw', '1.0.0', ?, '{}', '', '2026-01-01', '2026-01-01')",
      [JSON.stringify(app('com.example.sdw', 'sdw', { defaultDatasource: 'made_ds' }))]);
    await store('object', 'sdw_place', place('sdw_place'), 'com.example.sdw');
  }],
];
const [[, OWN, placeOwn]] = PLACED as [(typeof PLACED)[number]];

beforeAll(async () => {
  for (const key of ENV_KEYS) { savedEnv[key] = process.env[key]; delete process.env[key]; }
  dir = mkdtempSync(join(tmpdir(), 'os-setup-datasources-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  process.env.NODE_ENV = 'production';
  process.env.OS_AUTH_SECRET = 'setup-datasources-'.padEnd(40, 'x');
  process.env.OS_HOME = join(dir, 'home');
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
  compile(app('com.example.sdh', 'sdh'));
  seeded = join(dir, 'seeded.db');
  await (await bootSchemaStack({ jsonOutput: false, databaseUrl: `file:${seeded}`, projectRoot: dir, composeHostStack: true, hydrateMetadata: false })).shutdown();
  await sql(seeded, 'DELETE FROM sys_migration');
}, CASE_TIMEOUT_MS);

afterAll(() => {
  process.chdir(savedCwd);
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  process.chdir(dir);
  db = join(dir, `case-${cases += 1}.db`);
  made = join(dir, `made-${cases}.db`);
  copyFileSync(seeded, db);
  compile(app('com.example.sdh', 'sdh'));
});
afterEach(() => {
  process.chdir(savedCwd);
  delete process.env.OS_SECRET_KEY;
  rmSync(join(dir, 'home'), { recursive: true, force: true });
});

describe('value-shapes over a datasource made in Setup', () => {
  it.each(PLACED)('%s: a bad value there is found, a dry run changes nothing, and the repaired data is recorded', async (_case, object, put) => {
    await makeInSetup();
    await put();
    await fill(object, { spot: BAD });
    const before = readFileSync(made);

    const dry = await run(MigrateValueShapes);
    expect(dry.payload).toMatchObject({ gatePassed: false, incomplete: null, scan: { blocking: 1, findings: [expect.objectContaining({ object, field: 'spot' })] } });
    expect(dry.exitCode).toBe(1);
    expect(readFileSync(made).equals(before)).toBe(true);
    expect((await run(MigrateValueShapes, '--apply', '--yes')).exitCode).toBe(1);
    expect(await flag()).toEqual([{ verified_at: null, blocking: 1 }]);

    await sql(made, `UPDATE ${object} SET spot = ?`, [GOOD]);
    const applied = await run(MigrateValueShapes, '--apply', '--yes');
    expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null });
    expect(applied.payload.scan.scannedObjects).toContain(object);
    expect(applied.payload).not.toHaveProperty('objectsOutOfReach');
    expect(applied.exitCode).toBe(0);
    expect(await flag()).toEqual(verified);
  }, CASE_TIMEOUT_MS);

  it.each(PLACED)('%s, and it is down: the object is named, and nothing is recorded', async (_case, object, put) => {
    await makeInSetup(DOWN);
    await put();
    const applied = await run(MigrateValueShapes, '--apply', '--yes');
    expect(applied.payload).toMatchObject({ gatePassed: false, incomplete: 'installed_packages_not_read', objectsOutOfReach: [{ object, datasource: 'made_ds' }] });
    expect(JSON.stringify(applied.payload)).toMatch(/Made in Setup, and not connected here: 'made_ds' \(.*ECONNREFUSED/);
    expect(applied.exitCode).toBe(1);
    expect(await flag()).toEqual(notVerified);
  }, CASE_TIMEOUT_MS);

  it('a dry run does not create a database that is not there yet, and --apply creates its table there, as the server would', async () => {
    await makeInSetup();
    await placeOwn();
    const dry = await run(MigrateValueShapes);
    expect(dry.payload).toMatchObject({ gatePassed: true, incomplete: null });
    expect(dry.exitCode).toBe(0);
    expect(existsSync(made)).toBe(false);
    expect((await run(MigrateValueShapes, '--apply', '--yes')).exitCode).toBe(0);
    expect(await sql(made, `SELECT name FROM sqlite_master WHERE name = '${OWN}'`)).toHaveLength(1);
    expect(await sql(db, `SELECT name FROM sqlite_master WHERE name = '${OWN}'`)).toHaveLength(0);
  }, CASE_TIMEOUT_MS);

  it.each(PLACED.slice(0, 3))('%s, and it is switched off: named as such, and nothing is recorded', async (_case, object, put) => {
    await makeInSetup({ active: false });
    await put();
    await fill(object, { spot: BAD });
    const applied = await run(MigrateValueShapes, '--apply', '--yes');
    expect(applied.payload).toMatchObject({ gatePassed: false, objectsOutOfReach: [{ object, datasource: 'made_ds' }] });
    expect(JSON.stringify(applied.payload)).toContain("'made_ds' (it is switched off in Setup)");
    expect(await flag()).toEqual(notVerified);
  }, CASE_TIMEOUT_MS);

  it.each(PLACED)('%s, and another system owns it: named as external, and the run is recorded', async (_case, object, put) => {
    await makeInSetup({ schemaMode: 'external', external: {} });
    await put();
    await fill(object, { spot: BAD });
    const applied = await run(MigrateValueShapes, '--apply', '--yes');
    expect(applied.payload).toMatchObject({ gatePassed: true, externalObjects: [{ object, datasource: 'made_ds' }] });
    expect(await flag()).toEqual(verified);
  }, CASE_TIMEOUT_MS);

  // The server leaves those records where they are, and so the scan reads them there.
  it('an app made in Studio whose records are in the default database is examined there', async () => {
    const [, object, put] = PLACED[3]!;
    await makeInSetup();
    await put();
    await fill(object, { spot: BAD }, db);
    const dry = await run(MigrateValueShapes);
    expect(dry.payload).toMatchObject({ gatePassed: false, scan: { blocking: 1, findings: [expect.objectContaining({ object, field: 'spot' })] } });
  }, CASE_TIMEOUT_MS);

  describe('with a stored credential', () => {
    const sealed = async (): Promise<void> => {
      const provider = new LocalCryptoProvider({ mode: 'production', env: { OS_SECRET_KEY: DATA_KEY } });
      const { createDatasourceSecretBinder } = await import('@objectstack/service-datasource');
      let row: Record<string, unknown> = {};
      const binder = createDatasourceSecretBinder({ engine: { insert: async (_object: string, data: Record<string, unknown>) => { row = data; return data; } } as never, cryptoProvider: provider });
      const ref = await binder.bind({ value: 'pw' } as never, { name: 'made_ds', datasource: 'made_ds' } as never);
      const columns = new Set((await sql(db, 'PRAGMA table_info(sys_secret)')).map(({ name }) => name));
      const entries = Object.entries(row).filter(([key]) => columns.has(key));
      await sql(db, `INSERT INTO sys_secret (${entries.map(([key]) => key).join(', ')}) VALUES (${entries.map(() => '?').join(', ')})`, entries.map(([, value]) => value));
      await makeInSetup({ external: { credentialsRef: ref } });
      await placeOwn();
      await fill(OWN, { spot: BAD });
    };

    it('the key of the server opens it, and the data is examined', async () => {
      await sealed();
      process.env.OS_SECRET_KEY = DATA_KEY;
      expect((await run(MigrateValueShapes)).payload).toMatchObject({ incomplete: null, scan: { blocking: 1 } });
    }, CASE_TIMEOUT_MS);

    it('without the key it is named with what is missing, and no key is made', async () => {
      await sealed();
      process.env.NODE_ENV = 'development';
      try {
        const applied = await run(MigrateValueShapes, '--apply', '--yes');
        expect(applied.payload).toMatchObject({ gatePassed: false, objectsOutOfReach: [{ object: OWN }] });
        expect(JSON.stringify(applied.payload)).toContain('no data key is available to this run');
        expect(await flag()).toEqual(notVerified);
        const files = existsSync(process.env.OS_HOME!) ? readdirSync(process.env.OS_HOME!, { recursive: true }).map(String) : [];
        expect(files.filter((file) => /key/i.test(file))).toEqual([]);
      } finally {
        process.env.NODE_ENV = 'production';
      }
    }, CASE_TIMEOUT_MS);
  });
});

describe('files-to-references over a datasource made in Setup', () => {
  const FLAG = 'adr-0104-file-references';

  it('--apply converts a file value there', async () => {
    await makeInSetup();
    await placeOwn();
    await fill(OWN, { scan: '/api/v1/storage/files/file_sd_1' });
    await run(MigrateFilesToReferences);
    expect((await sql(made, `SELECT scan FROM ${OWN}`))[0].scan).toBe('/api/v1/storage/files/file_sd_1');
    await run(MigrateFilesToReferences, '--apply', '--yes');
    // A file column that was not moved yet holds JSON.
    expect((await sql(made, `SELECT scan FROM ${OWN}`))[0].scan).toBe('"file_sd_1"');
  }, CASE_TIMEOUT_MS);

  it.each(PLACED)('%s: its file values are examined, and the run is recorded', async (_case, object, put) => {
    await makeInSetup();
    await put();
    await fill(object, { scan: 'https://files.example.com/a.png' });
    const before = readFileSync(made);
    const dry = await run(MigrateFilesToReferences);
    expect(dry.payload).toMatchObject({ incomplete: null, backfill: { externalUrls: 1, actions: [expect.objectContaining({ object, kind: 'external_url_skipped' })] } });
    expect(readFileSync(made).equals(before)).toBe(true);

    await sql(made, `UPDATE ${object} SET scan = NULL`);
    const applied = await run(MigrateFilesToReferences, '--apply', '--yes');
    expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null });
    expect(applied.payload.backfill.scannedObjects).toContain(object);
    expect(applied.exitCode).toBe(0);
    expect(await flag(FLAG)).toEqual(verified);
  }, CASE_TIMEOUT_MS);

  it.each(PLACED)('%s, and it is down: the object is named, and nothing is recorded', async (_case, object, put) => {
    await makeInSetup(DOWN);
    await put();
    const applied = await run(MigrateFilesToReferences, '--apply', '--yes');
    expect(applied.payload).toMatchObject({ gatePassed: false, objectsOutOfReach: [{ object, datasource: 'made_ds' }] });
    expect(applied.exitCode).toBe(1);
    expect(await flag(FLAG)).toEqual(notVerified);
  }, CASE_TIMEOUT_MS);
});
