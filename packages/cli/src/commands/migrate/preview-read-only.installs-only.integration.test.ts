// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46124] A deployment that consists of INSTALLED apps alone, on the live
 * servers: how the boot finds the tables that nothing declares is a statement of
 * each dialect (`measureInstalledAppsAlone`), and a statement that fails reads as
 * "could not be asked", which refuses a full `--apply` for good.
 *
 * `value-shapes` stands for the commands that boot this way. Its preview reads
 * the installed app, is complete while every table that holds rows is declared,
 * names the one that is not, and leaves the database as it was; the `--apply`
 * refused over that table writes nothing either, and without it is recorded.
 *
 * [#48201] The last case runs on a disk that holds no install record, as a
 * migration job in a container of its own does: the app is then read from
 * `sys_package_record`, the record the servers of this database share.
 *
 * Each cell runs when its URL is set, in a database of its own named from this
 * file's path. Without the URL it is a NAMED skip, and a FAILURE under
 * `OS_EXPECT_LIVE_DIALECT_MATRIX=1`. CI sets both. The same cases on SQLite are
 * in `value-shapes.installed-apps.integration.test.ts` and
 * `installs-only.integration.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { isExitSignal } from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateValueShapes from './value-shapes.js';

// Pay the first transform of these dist-resolved workspace deps at MODULE LOAD:
// the command reaches them through dynamic `import()`s inside `run()`, which
// vitest clocks (`scripts/check-test-source-alias.mjs`).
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
import '@objectstack/service-settings';
import '@objectstack/service-storage';
import '@objectstack/spec/migrations';

const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const LIVE_CELL_TIMEOUT_MS = 180_000;
const EXPECT_LIVE_DIALECTS = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1';
const APP = 'com.example.prio';
const FLAG = 'adr-0104-value-shapes';

const manifest = {
  id: APP, name: 'prio', version: '2.1.0', type: 'app', namespace: 'prio',
  objects: [{ name: 'prio_place', label: 'Place', fields: { title: { name: 'title', label: 'Title', type: 'text' }, spot: { name: 'spot', label: 'Spot', type: 'location' } } }],
};

/**
 * This file's live database: `os_lv_<slug>_<12 hex of sha256(path)>`, from its
 * own workspace-relative path. The derivation of
 * `packages/drivers/driver-sql/src/live-dialect-matrix.testkit.ts`; a copy,
 * because that testkit is not on driver-sql's public surface.
 */
function liveDatabase(): string {
  const testPath = expect.getState().testPath;
  if (!testPath) throw new Error('live-dialect isolation: vitest reported no testPath, so this cell has no database of its own.');
  let repo = dirname(testPath);
  while (!existsSync(join(repo, 'pnpm-workspace.yaml')) && dirname(repo) !== repo) repo = dirname(repo);
  const key = testPath.slice(repo.length + 1).replace(/\\/g, '/');
  const slug = basename(key).replace(/\.test\.tsx?$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 34);
  return `os_lv_${slug}_${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
}
const LIVE_DATABASE = liveDatabase();

const CELLS = [
  {
    label: 'live MySQL', env: 'OS_TEST_MYSQL_URL', serverUrl: process.env.OS_TEST_MYSQL_URL, client: 'mysql2',
    drop: `DROP DATABASE IF EXISTS \`${LIVE_DATABASE}\``, create: `CREATE DATABASE \`${LIVE_DATABASE}\` CHARACTER SET utf8mb4`,
    schema: 'DATABASE()',
  },
  {
    label: 'live PostgreSQL', env: 'OS_TEST_POSTGRES_URL', serverUrl: process.env.OS_TEST_POSTGRES_URL, client: 'pg',
    drop: `DROP DATABASE IF EXISTS "${LIVE_DATABASE}" WITH (FORCE)`, create: `CREATE DATABASE "${LIVE_DATABASE}"`,
    schema: 'current_schema()',
  },
] as const;

describe.each(CELLS)('os migrate on a deployment of installed apps alone ($label)', (cell) => {
  if (!cell.serverUrl) {
    if (EXPECT_LIVE_DIALECTS) it(`needs ${cell.env}`, () => { throw new Error(`${cell.env} is not set, and OS_EXPECT_LIVE_DIALECT_MATRIX=1 says it is.`); });
    else it.skip(`${cell.env} is not set`, () => {});
    return;
  }

  let dir: string;
  let url: string;
  const savedCwd = process.cwd();
  const savedEnv: Record<string, string | undefined> = {};
  const ENV_KEYS = ['OS_ARTIFACT_PATH', 'OS_DATABASE_URL', 'DATABASE_URL', 'TURSO_DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME', 'NODE_ENV',
    'OS_AUTH_SECRET', 'AUTH_SECRET', 'BETTER_AUTH_SECRET', 'OS_ENVIRONMENT_ID'] as const;

  const withKnex = async <T>(connection: string, fn: (knex: any) => Promise<T>): Promise<T> => {
    const driver = new SqlDriver({ client: cell.client, connection } as ConstructorParameters<typeof SqlDriver>[0]);
    try { return await fn(driver.getKnex()); } finally { await driver.disconnect(); }
  };

  /** Every column and every row of every table, as text: what a run that writes nothing may not change. */
  const readState = (): Promise<Record<string, string[]>> => withKnex(url, async (knex) => {
    const columns: Array<{ t: string; c: string; k: string }> = await knex('information_schema.columns')
      .select({ t: 'table_name', c: 'column_name', k: 'data_type' }).whereRaw(`table_schema = ${cell.schema}`);
    const state: Record<string, string[]> = { '(columns)': columns.map(({ t, c, k }) => `${t}.${c} ${k}`).sort() };
    for (const table of new Set(columns.map(({ t }) => t))) {
      state[table] = (await knex(table).select('*')).map((row: unknown) => JSON.stringify(row)).sort();
    }
    return state;
  });
  const flagRows = (): Promise<unknown[]> => withKnex(url, (knex) => knex('sys_migration').where({ id: FLAG }).select('verified_at'));

  /** One run in this process: the `--json` document and the exit status. */
  async function run(...argv: string[]): Promise<{ payload: any; exitCode: number }> {
    const swallow = ((_chunk: unknown, ...rest: unknown[]) => {
      const cb = rest.find((a) => typeof a === 'function') as (() => void) | undefined;
      if (cb) cb();
      return true;
    }) as typeof process.stdout.write;
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(swallow);
    vi.spyOn(process.stderr, 'write').mockImplementation(swallow);
    for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
    let exitCode = 0;
    try {
      try {
        await MigrateValueShapes.run([...argv, '--json', '--database-url', url], { root: CLI_ROOT });
      } catch (error) {
        if (!isExitSignal(error)) throw error;
        exitCode = (error as { oclif?: { exit?: number } }).oclif?.exit ?? 1;
      }
      const out = stdout.mock.calls.map((c) => String(c[0])).join('').trim();
      let payload: any;
      try { payload = JSON.parse(out); } catch { payload = { unparsed: out.slice(-400) }; }
      return { payload, exitCode };
    } finally {
      vi.restoreAllMocks();
    }
  }

  beforeAll(async () => {
    for (const key of ENV_KEYS) { savedEnv[key] = process.env[key]; delete process.env[key]; }
    await withKnex(cell.serverUrl!, async (knex) => { await knex.raw(cell.drop); await knex.raw(cell.create); });
    const live = new URL(cell.serverUrl!);
    live.pathname = `/${LIVE_DATABASE}`;
    url = live.toString();

    dir = mkdtempSync(join(tmpdir(), 'os-installs-only-live-'));
    for (const sub of ['dist', 'empty', 'home/installed-packages']) mkdirSync(join(dir, sub), { recursive: true });
    process.env.NODE_ENV = 'production';
    process.env.OS_AUTH_SECRET = 'installs-only-live-'.padEnd(40, 'x');
    process.env.OS_HOME = join(dir, 'home');

    // What the served deployment left: the platform's tables and the app's.
    process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
    writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify({
      manifest: { id: 'com.example.priobundle', name: 'priobundle', version: '1.0.0', type: 'app' }, packages: [{ manifest }],
    }));
    const seed = await bootSchemaStack({ jsonOutput: false, databaseUrl: url, projectRoot: dir, composeHostStack: true, hydrateMetadata: false });
    await seed.shutdown();
    await withKnex(url, async (knex) => {
      await knex('prio_place').insert({ id: 'p1', title: 'Dock', spot: JSON.stringify({ lat: 1, lng: 2 }), organization_id: 'org_prio' });
      await knex('sys_migration').where({ id: FLAG }).delete();
    });

    // No project from here on: the app is in the install ledger alone.
    delete process.env.OS_ARTIFACT_PATH;
    writeFileSync(join(dir, 'home', 'installed-packages', `${APP}.json`), JSON.stringify({
      packageId: APP, versionId: '2.1.0', manifestId: APP, version: '2.1.0', manifest,
      installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin', withSampleData: false,
    }));
    process.chdir(join(dir, 'empty'));
  }, LIVE_CELL_TIMEOUT_MS);

  afterAll(async () => {
    process.chdir(savedCwd);
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await withKnex(cell.serverUrl!, (knex) => knex.raw(cell.drop));
    if (dir) rmSync(dir, { recursive: true, force: true });
  }, LIVE_CELL_TIMEOUT_MS);

  it('names a table that nothing declares once it holds a row, and writes nothing while it does', async () => {
    // A table the driver would have made, of an app since uninstalled: empty, it is no one's data.
    await withKnex(url, (knex) => knex.raw('CREATE TABLE prio_gone (id VARCHAR(64), created_at TIMESTAMP NULL, updated_at TIMESTAMP NULL)'));
    const clean = await run();
    expect(clean.payload).toMatchObject({ gatePassed: true, incomplete: null, installedPackages: { read: [{ id: APP, version: '2.1.0' }], notRead: [] } });
    expect(clean.payload.scan.scannedObjects).toContain('prio_place');

    await withKnex(url, (knex) => knex('prio_gone').insert({ id: 'g1' }));
    const before = await readState();
    expect(before.prio_place).toHaveLength(1);
    const preview = await run();
    expect(preview.payload).toMatchObject({ gatePassed: true, incomplete: 'tables_not_declared', undeclaredTables: ['prio_gone'] });
    expect(preview.exitCode).toBe(0);
    const refused = await run('--apply', '--yes');
    expect(refused.payload).toMatchObject({ error: 'tables_not_declared', message: expect.stringContaining('(prio_gone)') });
    expect(refused.exitCode).toBe(1);
    expect(await readState()).toEqual(before);
  }, LIVE_CELL_TIMEOUT_MS);

  it('records the verified run once every table that holds rows is declared', async () => {
    await withKnex(url, (knex) => knex('prio_gone').delete());
    const applied = await run('--apply', '--yes');
    expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null });
    expect(applied.exitCode).toBe(0);
    expect(await flagRows()).toEqual([{ verified_at: expect.anything() }]);
  }, LIVE_CELL_TIMEOUT_MS);

  it('finds the app on a disk that holds no install record, and writes neither', async () => {
    const record = readFileSync(join(dir, 'home', 'installed-packages', `${APP}.json`), 'utf8');
    // The seed above is not a served start, which creates this table.
    await withKnex(url, (knex) => knex.raw('CREATE TABLE sys_package_record (id VARCHAR(64) PRIMARY KEY, package_id VARCHAR(255), '
      + 'install_state VARCHAR(16), install_record TEXT, install_digest VARCHAR(64), switched VARCHAR(8))'));
    await withKnex(url, (knex) => knex('sys_package_record').insert({
      id: `pkr_${createHash('sha256').update(APP).digest('hex').slice(0, 32)}`, package_id: APP, install_state: 'installed',
      install_record: record, install_digest: createHash('sha256').update(record).digest('hex'),
    }));
    const before = await readState();
    const home = process.env.OS_HOME;
    process.env.OS_HOME = join(dir, 'home-of-a-job');
    try {
      const preview = await run();
      expect(preview.payload).toMatchObject({
        gatePassed: true, incomplete: null,
        installedPackages: { read: [{ id: APP, version: '2.1.0' }], notRead: [], readFrom: `the database and ${join(dir, 'home-of-a-job', 'installed-packages')}` },
      });
      expect(preview.payload.scan.scannedObjects).toContain('prio_place');
      expect(existsSync(join(dir, 'home-of-a-job', 'installed-packages'))).toBe(false);
    } finally {
      process.env.OS_HOME = home;
    }
    expect(await readState()).toEqual(before);
  }, LIVE_CELL_TIMEOUT_MS);
});
