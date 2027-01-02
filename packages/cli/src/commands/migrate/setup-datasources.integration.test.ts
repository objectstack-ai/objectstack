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
import { readStoredDatasources } from '../../utils/setup-datasources.js';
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
    const mainBefore = readFileSync(db);

    const dry = await run(MigrateValueShapes);
    expect(dry.payload).toMatchObject({ gatePassed: false, incomplete: null, scan: { blocking: 1, findings: [expect.objectContaining({ object, field: 'spot' })] } });
    expect(dry.exitCode).toBe(1);
    expect(readFileSync(made).equals(before)).toBe(true);
    expect(readFileSync(db).equals(mainBefore)).toBe(true);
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

  it.each(PLACED)('%s, and its file is not there: named with the file, nothing is recorded and no file is made', async (_case, object, put) => {
    await makeInSetup();
    await put();
    for (const args of [[], ['--apply', '--yes']]) {
      const ran = await run(MigrateValueShapes, ...args);
      expect(ran.payload).toMatchObject({ gatePassed: false, objectsOutOfReach: [{ object, datasource: 'made_ds' }] });
      if (args.length > 0) expect(JSON.stringify(ran.payload)).toContain(`its database file ${made} is not there`);
      expect(ran.exitCode).toBe(1);
      expect(existsSync(made)).toBe(false);
    }
    expect(await flag()).toEqual(notVerified);
  }, CASE_TIMEOUT_MS);

  it('a table the datasource lacks: a dry run leaves it out, and --apply creates it there, as the server would', async () => {
    await makeInSetup();
    await placeOwn();
    await fill('other_rows');
    const tables = (file: string) => sql(file, `SELECT name FROM sqlite_master WHERE name = '${OWN}'`);
    expect((await run(MigrateValueShapes)).exitCode).toBe(0);
    expect(await tables(made)).toHaveLength(0);
    expect((await run(MigrateValueShapes, '--apply', '--yes')).exitCode).toBe(0);
    expect(await tables(made)).toHaveLength(1);
    expect(await tables(db)).toHaveLength(0);
  }, CASE_TIMEOUT_MS);

  it('a definition the server cannot connect either is named, and closes a flag that was verified', async () => {
    await makeInSetup({ pool: { max: 5 } });
    await placeOwn();
    await fill(OWN);
    await sql(db, "INSERT INTO sys_migration (id, verified_at, blocking) VALUES ('adr-0104-value-shapes', '2026-01-01T00:00:00.000Z', 0)");
    const applied = await run(MigrateValueShapes, '--apply', '--yes');
    expect(applied.payload).toMatchObject({ gatePassed: false, objectsOutOfReach: [{ object: OWN }] });
    expect(await flag()).toEqual(notVerified);
  }, CASE_TIMEOUT_MS);

  // The server reads the remote table the object names, in a datasource this platform manages too.
  it('an object with an external block in a managed datasource is read from its remote table', async () => {
    await makeInSetup();
    await store('object', OWN, place(OWN, { datasource: 'made_ds', external: { remoteName: 'far_rows' } }));
    await fill('far_rows', { spot: BAD });
    await fill(OWN, { spot: GOOD });
    expect((await run(MigrateValueShapes)).payload).toMatchObject({ incomplete: null, scan: { blocking: 1, findings: [expect.objectContaining({ object: OWN, field: 'spot' })] } });
  }, CASE_TIMEOUT_MS);

  it('a stored row under a name the project defines in code counts for nothing: the code is connected', async () => {
    const inCode = join(dir, `code-${cases}.db`);
    compile(app('com.example.sdh', 'sdh'), app('com.example.sdp', 'sdp', { objects: [place('sdp_place', { datasource: 'made_ds' })],
      datasources: [{ name: 'made_ds', driver: 'sqlite', autoConnect: true, config: { filename: inCode } }] }));
    await makeInSetup();
    await fill('sdp_place', { spot: GOOD });
    await fill('sdp_place', { spot: BAD }, inCode);
    expect((await run(MigrateValueShapes)).payload).toMatchObject({ incomplete: null, scan: { blocking: 1, findings: [expect.objectContaining({ object: 'sdp_place' })] } });
  }, CASE_TIMEOUT_MS);

  it.each(PLACED)('%s, and it is switched off: named as such, and nothing is recorded', async (_case, object, put) => {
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
    await fill('other_rows');
    await fill(object, { spot: BAD }, db);
    const dry = await run(MigrateValueShapes);
    expect(dry.payload).toMatchObject({ gatePassed: false, scan: { blocking: 1, findings: [expect.objectContaining({ object, field: 'spot' })] } });
    expect(dry.payload).not.toHaveProperty('objectsOutOfReach');
  }, CASE_TIMEOUT_MS);

  // Each way a stored datasource is not open here, over an app made in Studio with a bad value in the default
  // database, which the server serves there. `named`: the datasource may have newer records, so nothing is vouched for.
  it.each([
    ['down', DOWN, true],
    ['switched off', { active: false }, true],
    ['without its file', {}, true],
    ['on sqlite-wasm without its file', { driver: 'sqlite-wasm' }, true],
    ['external', { schemaMode: 'external', external: {} }, false],
    ['external and down', { ...DOWN, schemaMode: 'external', external: {} }, false],
    ['validate-only', { schemaMode: 'validate-only', external: {} }, false],
  ] as Array<[string, object, boolean]>)('an app made in Studio with a bad value in the default database, and the datasource is %s', async (_case, extra, isNamed) => {
    const [, object, put] = PLACED[3]!;
    await makeInSetup(extra);
    await put();
    await fill(object, { spot: BAD }, db);
    for (const args of [[], ['--apply', '--yes']]) {
      const ran = await run(MigrateValueShapes, ...args);
      expect(ran.exitCode).toBe(1);
      expect(ran.payload.gatePassed).toBe(false);
      expect(ran.payload).not.toHaveProperty('externalObjects');
      if (isNamed) expect(ran.payload).toMatchObject({ objectsOutOfReach: [{ object, datasource: 'made_ds' }] });
      else {
        expect(ran.payload).not.toHaveProperty('objectsOutOfReach');
        expect(ran.payload).toMatchObject({ scan: { blocking: 1, findings: [expect.objectContaining({ object, field: 'spot' })] } });
      }
      expect(existsSync(made)).toBe(false);
    }
  }, CASE_TIMEOUT_MS);

  it.each(PLACED)('%s, on sqlite-wasm, and its file is not there: named with the file, and no file is made', async (_case, object, put) => {
    await makeInSetup({ driver: 'sqlite-wasm' });
    await put();
    for (const args of [[], ['--apply', '--yes']]) {
      const ran = await run(MigrateValueShapes, ...args);
      expect(ran.payload).toMatchObject({ gatePassed: false, objectsOutOfReach: [{ object, datasource: 'made_ds' }] });
      expect(ran.exitCode).toBe(1);
      expect(existsSync(made)).toBe(false);
    }
    expect(await flag()).toEqual(notVerified);
  }, CASE_TIMEOUT_MS);

  it.each(PLACED)('%s, and it is stored as validate-only: named as external, and the run is recorded', async (_case, object, put) => {
    await makeInSetup({ schemaMode: 'validate-only', external: {} });
    await put();
    await fill(object, { spot: BAD });
    const applied = await run(MigrateValueShapes, '--apply', '--yes');
    expect(applied.payload).toMatchObject({ gatePassed: true, externalObjects: [{ object, datasource: 'made_ds' }] });
    expect(await flag()).toEqual(verified);
  }, CASE_TIMEOUT_MS);

  // Every platform package names `cloud`, and the server keeps them in the default database while it is not up.
  it.each([
    ['switched off', { active: false }],
    ['down', DOWN],
    ['external', { schemaMode: 'external', external: {} }],
  ] as Array<[string, object]>)('a datasource named cloud that is %s: the platform\'s own objects are examined in the default database', async (_case, extra) => {
    compile(app('com.example.sdh', 'sdh'), app('com.example.sdp', 'sdp', { objects: [place('sdp_place')] }));
    await store('datasource', 'cloud', { name: 'cloud', label: 'Cloud', driver: 'sqlite', origin: 'runtime', schemaMode: 'managed', active: true, config: { filename: made }, ...extra });
    for (const command of [MigrateValueShapes, MigrateFilesToReferences]) {
      const applied = await run(command, '--apply', '--yes');
      expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null });
      expect(applied.payload).not.toHaveProperty('objectsOutOfReach');
      expect(applied.payload).not.toHaveProperty('externalObjects');
      expect(applied.exitCode).toBe(0);
    }
    expect(await flag()).toEqual(verified);
  }, CASE_TIMEOUT_MS);

  // So an absent file says that the server never connected it from here.
  it('connecting a sqlite-wasm datasource writes its file, before anything is stored in it', async () => {
    const { createDefaultDatasourceDriverFactory } = await import('@objectstack/service-datasource');
    const handle = await createDefaultDatasourceDriverFactory().create({ name: 'made_ds', driver: 'sqlite-wasm', config: { filename: made }, schemaMode: 'managed' } as never) as any;
    await handle.connect();
    await vi.waitFor(() => expect(existsSync(made)).toBe(true), 10_000);
    await handle.disconnect?.();
  }, CASE_TIMEOUT_MS);

  it('the file of a turso url with a query is found', async () => {
    await makeInSetup({ driver: 'turso', config: { url: `file:${join(dir, 'not%20there.db')}?cache=private` } });
    await placeOwn();
    const named = await run(MigrateValueShapes, '--apply', '--yes');
    expect(JSON.stringify(named.payload)).toContain('not%20there.db?cache=private is not there');
    writeFileSync(join(dir, 'not there.db'), '');
    expect(JSON.stringify((await run(MigrateValueShapes, '--apply', '--yes')).payload)).not.toContain('is not there');
  }, CASE_TIMEOUT_MS);

  // They may be copies left behind: the datasource has the newer ones then, and it cannot be asked.
  it('an app made in Studio with records in the default database, and the datasource is down: named, and nothing is recorded', async () => {
    const [, object, put] = PLACED[3]!;
    await makeInSetup(DOWN);
    await put();
    await fill(object, { spot: GOOD }, db);
    const applied = await run(MigrateValueShapes, '--apply', '--yes');
    expect(applied.payload).toMatchObject({ gatePassed: false, objectsOutOfReach: [{ object, package: 'com.example.sdw', datasource: 'made_ds' }] });
    expect(await flag()).toEqual(notVerified);
  }, CASE_TIMEOUT_MS);

  // The server restores these rows in its own routine (`DatasourceAdminServicePlugin.start()`).
  it('the same stored rows are connected by the server and by this boot', async () => {
    const other = (name: string): string => join(dir, `${name}-${cases}.db`);
    const row = (name: string, extra: object = {}) => ({ name, label: name, driver: 'sqlite', origin: 'runtime', schemaMode: 'managed', config: { filename: other(name) }, ...extra });
    const rows: Array<[string, object]> = [['ds_plain', row('ds_plain')], ['ds_off', row('ds_off', { active: false })], ['ds_legacy', row('ds_legacy')], ['ds_old', row('ds_old', { driver: 'mongo' })]];
    await sql(db, 'ALTER TABLE sys_metadata ADD COLUMN organization_id TEXT').catch(() => undefined);
    for (const [name, body] of rows) {
      await store('datasource', name, body);
      await store('object', `on_${name}`, place(`on_${name}`, { datasource: name }));
      await fill(`on_${name}`, {}, other(name));
    }
    await store('datasource', 'ds_broken', {});
    await sql(db, "UPDATE sys_metadata SET metadata = '{' WHERE name = 'ds_broken'");
    await sql(db, "UPDATE sys_metadata SET organization_id = 'org_old' WHERE name = 'ds_legacy'");
    const names = [...rows.map(([name]) => name), 'ds_broken'];
    const connected = (kernel: { getService(name: string): any }): string[] =>
      names.filter((name) => kernel.getService('datasource-connection').getConnectionState(name)?.availability === 'available');

    const { Runtime, DriverPlugin } = await import('@objectstack/runtime');
    const { ObjectQLPlugin } = await import('@objectstack/objectql');
    const { DatasourceAdminServicePlugin, createDefaultDatasourceDriverFactory } = await import('@objectstack/service-datasource');
    const copy = join(dir, `server-${cases}.db`);
    copyFileSync(db, copy);
    const kernel = new Runtime({ cluster: false }).getKernel();
    await kernel.use(new DriverPlugin(new SqlDriver({ client: 'better-sqlite3', connection: { filename: copy }, useNullAsDefault: true })) as never);
    await kernel.use(new ObjectQLPlugin() as never);
    await kernel.use(new DatasourceAdminServicePlugin({ driverFactory: createDefaultDatasourceDriverFactory() }) as never);
    await kernel.bootstrap();
    await vi.waitFor(() => expect(connected(kernel as never)).toContain('ds_plain'), 10_000);
    const byServer = connected(kernel as never);
    await (kernel as unknown as { shutdown(): Promise<void> }).shutdown();

    const stack = await bootSchemaStack({ jsonOutput: true, databaseUrl: `file:${db}`, projectRoot: dir, composeHostStack: true, composeInstalledPackages: true,
      composeDeclaredDatasources: true, connectSetupDatasources: true, deferSchemaDdl: true, readOnlyProbe: true });
    try {
      expect(connected(stack.kernel as never)).toEqual(byServer);
      const engine = stack.kernel.getService('objectql') as Parameters<typeof readStoredDatasources>[0];
      const read = await readStoredDatasources(engine);
      expect([...read.keys()].sort()).toEqual(['ds_off', 'ds_old', 'ds_plain']);
      expect(read.get('ds_old')).toMatchObject({ driver: 'mongodb' });
    } finally {
      await stack.shutdown();
    }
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
