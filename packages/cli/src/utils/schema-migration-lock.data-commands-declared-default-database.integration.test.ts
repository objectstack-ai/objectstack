// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 80 — spawns the real producer once per single-cause fixture: seven spawns of the source CLI over one fixture (os migrate apply, then three data commands as text and as --json), each a whole boot against a live PostgreSQL; 63.0 s, one local run on a shared container, x 1.25, no CI reading yet

/**
 * [#47190] A default datasource declared by `host`, `port`, `database` and
 * `username`, with no `url`: the data commands name the PostgreSQL database
 * they read and change, in the text line and in `database` under `--json`.
 *
 * Before, `os migrate blank-single-values --apply` rewrote rows in PostgreSQL
 * under the name of the local SQLite file the boot falls back to. Three
 * commands stand for the family: that one, which rewrites records, `os migrate
 * value-shapes` and `os audit verify`, which reaches the server through a boot
 * of its own. That every command of the family asks the same reading is held by
 * `data-command-database.contract.test.ts`.
 *
 * Postgres only, and only when `OS_TEST_POSTGRES_URL` is set, in a database and
 * with a login of this file's own; the login's password is random, given in
 * `OS_DATASOURCE_HOME47190_PASSWORD`, and may be in no output. Without the URL
 * the cell is a NAMED skip, and a FAILURE under `OS_EXPECT_LIVE_DIALECT_MATRIX=1`.
 *
 * It is not about the migration lock. The file name starts with
 * `schema-migration-lock` because that is how ci.yml's "Run the CLI live cells"
 * step, which gives a test its server, selects the files beside this one.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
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
    manifest: { id: 'com.example.fx47190', name: 'fx47190', version: '0.0.0', type: 'app', engines: { protocol: '^19' } },
    datasources: [{
      name: 'home47190',
      driver: 'postgres',
      config: { host: url.hostname, port: Number(url.port || 5432), database: LIVE_DATABASE, username: LOGIN },
    }],
    datasourceMapping: [{ default: true, datasource: 'home47190' }],
    objects: [{ name: 'fx47190_thing', sharingModel: 'private', fields: { title: { type: 'text' }, stage: { type: 'select', options: [{ label: 'New', value: 'new' }] } } }],
  };
  writeFileSync(
    join(dir, 'objectstack.config.ts'),
    `import { defineStack } from '@objectstack/spec';\n\nexport default defineStack(${JSON.stringify(stack, null, 2)});\n`,
  );
}

function env(): Record<string, string | undefined> {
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
    OS_AUTH_SECRET: 'os47190-declared-default-secret-at-least-32-characters',
    OS_SECRET_KEY: '0e2e'.repeat(16),
    OS_DATASOURCE_ENV_CREDENTIALS: 'on',
    OS_DATASOURCE_HOME47190_PASSWORD: PASSWORD,
    NO_COLOR: '1',
  };
}

/** One command, run to its end: its two streams, with the password asserted absent from both. */
function os(args: string[]): string {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, env: env(), encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS });
  const output = `${r.stdout}\n${r.stderr}`;
  expect(r.status, `os ${args.join(' ')}:\n${output.slice(-1500)}`).toBe(0);
  expect(output).not.toContain(PASSWORD);
  return r.stdout;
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
  describe('the data commands on a default datasource declared by host and port (live postgres)', () => {
    it.skipIf(!EXPECT_LIVE_DIALECTS)('is provisioned — set OS_TEST_POSTGRES_URL to run this cell', () => {
      expect.fail('OS_TEST_POSTGRES_URL is unset while OS_EXPECT_LIVE_DIALECT_MATRIX=1: this cell must not be skipped.');
    });
  });
} else {
  describe('the data commands on a default datasource declared by host and port (live postgres)', () => {
    const dropAll = async (): Promise<void> => {
      await execute(PG_URL!, `DROP DATABASE IF EXISTS "${LIVE_DATABASE}" WITH (FORCE)`);
      await execute(PG_URL!, `DROP ROLE IF EXISTS "${LOGIN}"`);
    };

    beforeAll(async () => {
      await dropAll();
      await execute(PG_URL!, `CREATE ROLE "${LOGIN}" LOGIN PASSWORD '${PASSWORD}'`);
      await execute(PG_URL!, `CREATE DATABASE "${LIVE_DATABASE}" OWNER "${LOGIN}"`);
      dir = mkdtempSync(join(tmpdir(), 'os-47190-declared-default-'));
      const specRoot = dirname(createRequire(import.meta.url).resolve('@objectstack/spec/package.json'));
      mkdirSync(join(dir, 'node_modules', '@objectstack'), { recursive: true });
      symlinkSync(specRoot, join(dir, 'node_modules', '@objectstack', 'spec'), 'dir');
    }, SPAWN_TIMEOUT_MS);

    afterAll(async () => {
      if (dir) rmSync(dir, { recursive: true, force: true });
      await dropAll();
    });

    it('blank-single-values, value-shapes and os audit verify name the server they read and change', async () => {
      writeConfig();
      os(['migrate', 'apply', '--yes']);
      expect(localTables()).toEqual(['sys_packages']);
      const line = `Database: ${address()}\n`;
      const stage = async (): Promise<unknown> => (await execute(liveUrl(), "select stage from fx47190_thing where id = 't1'"))[0].stage;
      await execute(liveUrl(), "insert into fx47190_thing (organization_id, id, title, stage) values ('org1', 't1', 'a', '')");

      const fix = ['migrate', 'blank-single-values', '--object', 'fx47190_thing', '--apply', '--yes'];
      const document = JSON.parse(os([...fix, '--json']));
      expect(document.report.cleared).toBe(1);
      expect(await stage()).toBeNull();
      expect(document.database).toBe(address());

      await execute(liveUrl(), "update fx47190_thing set stage = '' where id = 't1'");
      const text = os(fix);
      expect(await stage()).toBeNull();
      expect(text).toContain(line);
      expect(text).not.toContain(localFile());

      for (const command of [['migrate', 'value-shapes'], ['audit', 'verify']]) {
        expect(JSON.parse(os([...command, '--json'])).database, command.join(' ')).toBe(address());
        const printed = os(command);
        expect(printed, command.join(' ')).toContain(line);
        expect(printed, command.join(' ')).not.toContain(localFile());
      }
      // The rows were changed in the server alone: the local file still holds the registry's one table.
      expect(localTables()).toEqual(['sys_packages']);
    }, CASE_TIMEOUT_MS);
  });
}
