// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 90 — spawns the real producer once per single-cause fixture: four spawns of the source CLI over one fixture (os dev, os migrate plan, os migrate apply, os start), each a whole boot against a live PostgreSQL; 67.0 s, one local run on a shared container, x 1.25, no CI reading yet

/**
 * [#47139] A default datasource declared by `host`, `port`, `database` and
 * `username`, with no `url`: `os dev`, `os start`, `os migrate plan` and `os
 * migrate apply` name the PostgreSQL database the objects are in, and the local
 * SQLite file beside it for the one table it holds.
 *
 * Before, all four named the file, and `os migrate apply --allow-destructive`
 * dropped a column in PostgreSQL under that name.
 *
 * The production notice of `os start` is pinned in
 * `commands/start-deployment-durability.test.ts`: the source entry these spawns
 * run pins `NODE_ENV=development`, where it is not printed.
 *
 * It also pins WHERE `sys_packages` is in this setup: in the local file and not
 * in PostgreSQL, which holds every other table. The lines say it.
 *
 * Postgres only, and only when `OS_TEST_POSTGRES_URL` is set, in a database and
 * with a login of this file's own; the login's password is random, given in
 * `OS_DATASOURCE_HOME47139_PASSWORD`, and may be in no output. Without the URL
 * the cell is a NAMED skip, and a FAILURE under `OS_EXPECT_LIVE_DIALECT_MATRIX=1`.
 *
 * It is not about the migration lock. The file name starts with
 * `schema-migration-lock` because that is how ci.yml's "Run the CLI live cells"
 * step, which gives a test its server, selects the files beside this one.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { SqlDriver } from '@objectstack/driver-sql';

/** The source entry, as `schema-migration-lock.integration.test.ts` spawns it. */
const CLI = resolve(dirname(fileURLToPath(import.meta.url)), '../../bin/run-dev.js');
const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const EXPECT_LIVE_DIALECTS = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1';
/**
 * This file's live database, `os_lv_<slug>_<12 hex of sha256(path)>`: the
 * derivation of `packages/drivers/driver-sql/src/live-dialect-matrix.testkit.ts`,
 * a copy because that testkit is not on driver-sql's public surface.
 */
function liveDatabase(): string {
  const testPath = expect.getState().testPath;
  if (!testPath) throw new Error('live-dialect isolation: vitest reported no testPath, so this cell has no database of its own.');
  let root = dirname(testPath);
  while (!existsSync(join(root, 'pnpm-workspace.yaml')) && dirname(root) !== root) root = dirname(root);
  const key = testPath.slice(root.length + 1).replace(/\\/g, '/');
  const slug = basename(key).replace(/\.test\.tsx?$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 34);
  return `os_lv_${slug}_${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
}
const LIVE_DATABASE = liveDatabase();
/** The login is a server-wide name, so it is the file's own in the same way. */
const LOGIN = LIVE_DATABASE;
const PASSWORD = `pw${randomBytes(12).toString('hex')}`;
const SPAWN_TIMEOUT_MS = 240_000;
const CASE_TIMEOUT_MS = 600_000;

let dir: string;
let port: number;

async function execute(url: string, sql: string): Promise<any[]> {
  const driver = new SqlDriver({ client: 'pg', connection: url });
  try {
    return ((await driver.getKnex().raw(sql)) as { rows: any[] }).rows;
  } finally {
    await driver.disconnect();
  }
}
function liveUrl(): string {
  const url = new URL(PG_URL!);
  url.pathname = `/${LIVE_DATABASE}`;
  return url.toString();
}

/** `host:port/database`, as every line prints it. */
const address = (): string => {
  const url = new URL(PG_URL!);
  return `${url.hostname}:${url.port || 5432}/${LIVE_DATABASE}`;
};
const localFile = (): string => join(dir, '.objectstack', 'data', 'objectstack.db');

function writeConfig(): void {
  const url = new URL(PG_URL!);
  const stack = {
    manifest: { id: 'com.example.fx47139', name: 'fx47139', version: '0.0.0', type: 'app', engines: { protocol: '^19' } },
    datasources: [{
      name: 'home47139',
      driver: 'postgres',
      config: { host: url.hostname, port: Number(url.port || 5432), database: LIVE_DATABASE, username: LOGIN },
    }],
    datasourceMapping: [{ default: true, datasource: 'home47139' }],
    objects: [{ name: 'fx47139_thing', sharingModel: 'private', fields: { title: { type: 'text' } } }],
  };
  writeFileSync(
    join(dir, 'objectstack.config.ts'),
    `import { defineStack } from '@objectstack/spec';\n\nexport default defineStack(${JSON.stringify(stack, null, 2)});\n`,
  );
}

function env(extra: Record<string, string> = {}): Record<string, string | undefined> {
  const inherited: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key === 'TEST' || key === 'VITEST' || key.startsWith('VITEST_') || key === 'NODE_PATH' || key === 'NODE_ENV') continue;
    inherited[key] = value;
  }
  return {
    ...inherited,
    OS_DATABASE_URL: undefined,
    DATABASE_URL: undefined,
    TURSO_DATABASE_URL: undefined,
    OS_DATABASE_DRIVER: undefined,
    OS_HOME: undefined,
    OS_ARTIFACT_PATH: undefined,
    OS_CLOUD_URL: 'off',
    OS_TELEMETRY_DISABLED: '1',
    OS_AUTH_SECRET: 'os47139-declared-default-secret-at-least-32-characters',
    OS_SECRET_KEY: '0e2e'.repeat(16),
    OS_DATASOURCE_ENV_CREDENTIALS: 'on',
    OS_DATASOURCE_HOME47139_PASSWORD: PASSWORD,
    NO_COLOR: '1',
    ...extra,
  };
}

/** One command, run to its end: its two streams, with the password asserted absent from both. */
function os(args: string[], extra: Record<string, string> = {}): { stdout: string; output: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env: env(extra), encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS });
  const output = `${r.stdout}\n${r.stderr}`;
  expect(r.status, `os ${args.join(' ')}:\n${output.slice(-1500)}`).toBe(0);
  expect(output).not.toContain(PASSWORD);
  return { stdout: r.stdout, output };
}

/** A live `os start`, stopped once its ready banner has named the driver: what it printed. */
async function startUntilReady(): Promise<string> {
  const child = spawn(process.execPath, [CLI, 'start', '--port', String(port)], { cwd: dir, env: env() });
  let output = '';
  const closed = new Promise<void>((done) => { child.once('close', () => done()); });
  const ready = new Promise<void>((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`os start printed no Driver line:\n${output.slice(-1500)}`)), SPAWN_TIMEOUT_MS);
    const read = (chunk: Buffer): void => {
      output += String(chunk);
      if (/Driver:.*\n/.test(output)) { clearTimeout(timer); done(); }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('close', () => { clearTimeout(timer); done(); });
  });
  try {
    await ready;
  } finally {
    child.kill('SIGTERM');
    await closed;
  }
  return output;
}

async function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port: free } = server.address() as AddressInfo;
      server.close(() => done(free));
    });
  });
}

function localTables(): string[] {
  const db = new Database(localFile(), { readonly: true });
  try {
    return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[])
      .map((t) => t.name);
  } finally {
    db.close();
  }
}

if (!PG_URL) {
  describe('the declared default datasource, by host and port (live postgres)', () => {
    it.skipIf(!EXPECT_LIVE_DIALECTS)('is provisioned — set OS_TEST_POSTGRES_URL to run this cell', () => {
      expect.fail('OS_TEST_POSTGRES_URL is unset while OS_EXPECT_LIVE_DIALECT_MATRIX=1: this cell must not be skipped.');
    });
  });
} else {
  describe('the declared default datasource, by host and port (live postgres)', () => {
    const dropAll = async (): Promise<void> => {
      await execute(PG_URL!, `DROP DATABASE IF EXISTS "${LIVE_DATABASE}" WITH (FORCE)`);
      await execute(PG_URL!, `DROP ROLE IF EXISTS "${LOGIN}"`);
    };

    beforeAll(async () => {
      await dropAll();
      await execute(PG_URL!, `CREATE ROLE "${LOGIN}" LOGIN PASSWORD '${PASSWORD}'`);
      await execute(PG_URL!, `CREATE DATABASE "${LIVE_DATABASE}" OWNER "${LOGIN}"`);
      dir = mkdtempSync(join(tmpdir(), 'os-47139-declared-default-'));
      const specRoot = dirname(createRequire(import.meta.url).resolve('@objectstack/spec/package.json'));
      mkdirSync(join(dir, 'node_modules', '@objectstack'), { recursive: true });
      symlinkSync(specRoot, join(dir, 'node_modules', '@objectstack', 'spec'), 'dir');
      port = await freePort();
    }, SPAWN_TIMEOUT_MS);

    afterAll(async () => {
      if (dir) rmSync(dir, { recursive: true, force: true });
      await dropAll();
    });

    it('os dev, os migrate plan / apply and os start name the server they read and change', async () => {
      writeConfig();
      const dev = os(['dev', '--port', String(port), '--compile', '--no-watch', '--no-restart', '--no-seed-admin'], { OS_MIGRATE_AND_EXIT: '1' });
      expect(dev.output).toContain(`Database: ${address()} (the project config's default datasource "home47139")`);
      expect(dev.output).toContain(`Local file: file:${localFile()} (the package registry, sys_packages)`);

      // Where the tables are: the registry alone in the local file, the rest in the server.
      const inServer = (await execute(liveUrl(), "select table_name from information_schema.tables where table_schema = 'public'"))
        .map((r) => r.table_name as string);
      expect(localTables()).toEqual(['sys_packages']);
      expect(inServer).toEqual(expect.arrayContaining(['fx47139_thing', 'sys_user', 'sys_metadata']));
      expect(inServer).not.toContain('sys_packages');

      const thingColumns = async (): Promise<string[]> => (await execute(
        liveUrl(), "select column_name from information_schema.columns where table_name = 'fx47139_thing'",
      )).map((r) => r.column_name as string);
      await execute(liveUrl(), 'ALTER TABLE fx47139_thing ADD COLUMN note TEXT');

      const plan = JSON.parse(os(['migrate', 'plan', '--json']).stdout);
      expect(plan.database).toBe(address());
      expect(plan.databaseSource).toEqual({ kind: 'config-datasource', datasource: 'home47139' });
      expect(plan.changes.map((c: { table: string; column: string }) => `${c.table}.${c.column}`)).toEqual(['fx47139_thing.note']);
      const local = `Local database file: ${localFile()}, for sys_packages (the package registry), not kept in ${address()}.`;
      expect(plan.composition.notes).toContain(local);

      const apply = os(['migrate', 'apply', '--allow-destructive', '--yes']).output;
      expect(apply).toContain(`Database: ${address()} (the project config's default datasource "home47139")`);
      expect(apply.split(local)).toHaveLength(2);
      expect(await thingColumns()).not.toContain('note');

      const start = await startUntilReady();
      expect(start).not.toContain(PASSWORD);
      expect(start).toContain(`Database: ${address()} (the project config's default datasource "home47139")`);
      expect(start).toContain(`Local file: file:${localFile()} (the package registry, sys_packages)`);
      expect(start).toMatch(new RegExp(`Driver: +SqlDriver\\(pg\\).*${address().replace(/[.]/g, '\\.')} \\(the package registry, sys_packages: `));
    }, CASE_TIMEOUT_MS);
  });
}
