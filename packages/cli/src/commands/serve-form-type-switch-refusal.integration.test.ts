// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync, type ChildProcessByStdio } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { FORM_TYPE_SWITCH_MIGRATION_ID } from '@objectstack/spec/system';

/**
 * [ADR-0159 D7] A real `os serve` boot serves a database only once the
 * protocol-19 switch is recorded on it.
 *
 * The guard's own decisions are pinned on a real kernel in
 * `@objectstack/runtime` (`form-type-switch-boot-guard.kernel.test.ts`), and
 * the upgrade sequence on the showcase in
 * `form-type-switch-boot-refusal.dogfood.test.ts`. Both compose the guard
 * themselves. What is pinned HERE is the wiring only `serve.ts` owns, on the
 * shipped entrypoint in production posture, one boot per shape:
 *
 *   1. a database this boot creates is served, and carries the switch record
 *      from birth (`details.birth`);
 *   2. the same database with that record gone, which is how a database an
 *      earlier release created reads, is refused: the process exits non-zero
 *      before its ready banner and names `os migrate protocol --to 19`,
 *      without printing the auth secret it ran with;
 *   3. a stack plugin registered under the guard's own name does not take its
 *      place (a later registration under one name replaces the earlier one):
 *      the boot is refused, naming the plugin name. Shapes 1 and 2 are its
 *      control: the same stack with that plugin under a name of its own;
 *   4. the named command, through the same binary, records the switch, and the
 *      next boot is served;
 *   2b. a database the previous major left (the ownership act done, no switch
 *      record, tables this release adds missing, a legacy telemetry file
 *      beside it) is refused by a development boot with NOTHING written to it,
 *      on a stack that declares a second datasource
 *      (no table created, no index reconciled away, no telemetry row merged),
 *      and the printed refusal carries `FORM_TYPE_SWITCH_REQUIRED` on the line
 *      that names the command.
 *
 * ## Why `bin/run.js` with `NODE_ENV` unset
 *
 * Production posture, which `bin/run-dev.js` cannot reach; `NODE_ENV` unset is
 * also what makes oclif resolve the command from `dist/`, so this file needs a
 * built CLI (CI declares it: `@objectstack/cli#test` dependsOn `build`).
 * `src/` cannot import `test/helpers/serve-process.ts`, so the few helpers it
 * needs are local, as in `serve-no-server-banner.integration.test.ts`.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
/** `bin/run.js` — the SHIPPED entrypoint. See the header for why this one. */
const CLI = resolve(HERE, '../../bin/run.js');
/** What one build emits for every command; its absence means "never built". */
const BUILT_SERVE = resolve(HERE, '../../dist/commands/serve.js');

/** The complete banner — keyed on its LAST line, so the whole block is on the stream. */
const READY_BANNER_TAIL = /Press Ctrl\+C to stop/;

const AUTH_SECRET = 'os-37112-auth-secret-not-a-real-credential';
const SECRET_KEY = '0e2e'.repeat(16);
const GUARD_NAME = 'com.objectstack.form-type-switch-boot-guard';

const OBJECT = `{ name: 'fx_task', label: 'Task', pluralLabel: 'Tasks', fields: { title: { type: 'text', label: 'Title' } } }`;
const MANIFEST = `{ id: 'com.example.fx37112', namespace: 'fx', version: '1.0.0', type: 'app', name: 'Fx' }`;
/** An instantiated plugin, which is what makes this a HOST config. */
const hostPlugin = (name: string) => `{ name: '${name}', version: '1.0.0', init: async () => {}, start: async () => {} }`;

/** What `spawn(…, { stdio: ['ignore', 'pipe', 'pipe'] })` returns — no `stdin`. */
type BootChild = ChildProcessByStdio<null, Readable, Readable>;

const children: BootChild[] = [];
let root: string;
/** One object and a host plugin under a name of its own. */
let plainDir: string;
/** The same, the host plugin registered under the guard's name. */
let impostorDir: string;
/** The plain stack plus a second declared datasource, as the showcase has one. */
let twoStoresDir: string;

/** The root of an installed dependency of this package, found through `node_modules`. */
function packageRoot(specifier: string): string {
  let dir = dirname(createRequire(import.meta.url).resolve(specifier));
  while (!existsSync(join(dir, 'package.json'))) {
    if (dirname(dir) === dir) throw new Error(`${specifier} resolved to no package root`);
    dir = dirname(dir);
  }
  return dir;
}

function writeFixture(dir: string, pluginName: string, more = ''): void {
  mkdirSync(join(dir, 'node_modules', '@objectstack'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fx-37112', private: true, type: 'module' }));
  writeFileSync(
    join(dir, 'objectstack.config.ts'),
    `import { defineStack } from '@objectstack/spec';\n`
      + `export default defineStack({ manifest: ${MANIFEST}, objects: [${OBJECT}], plugins: [${hostPlugin(pluginName)}]${more} });\n`,
  );
  symlinkSync(packageRoot('@objectstack/spec'), join(dir, 'node_modules', '@objectstack', 'spec'), 'dir');
}

/**
 * This process's environment for a child, minus the vitest worker family and
 * every input that would point the boot at another store. An `undefined`
 * entry unsets a variable.
 */
function childEnv(cwd: string, database: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key === 'TEST' || key === 'VITEST' || key.startsWith('VITEST_') || key === 'NODE_PATH') continue;
    env[key] = value;
  }
  return {
    ...env,
    NO_COLOR: '1',
    OS_LOG_LEVEL: '',
    OS_DISABLE_CONSOLE: '1',
    OS_CLOUD_URL: 'off',
    OS_HOME: join(cwd, '.os-home'),
    OS_SECRET_KEY: SECRET_KEY,
    OS_DATABASE_URL: `file:${database}`,
    DATABASE_URL: undefined,
    OS_DATABASE_DRIVER: undefined,
    OS_AUTH_SECRET: AUTH_SECRET,
    OS_TENANCY_POSTURE: undefined,
    OS_MULTI_ORG_ENABLED: undefined,
    OS_AUTH_URL: undefined,
    BETTER_AUTH_URL: undefined,
    OS_BASE_URL: undefined,
    // Truly unset: production posture, and oclif resolves the command from `dist/`.
    NODE_ENV: undefined,
  };
}

interface Outcome {
  /** True when the complete ready banner printed (the child was then stopped). */
  served: boolean;
  /** The exit code of a child that exited before its banner; null when it was served. */
  code: number | null;
  output: string;
}

/**
 * Spawn `os serve --no-server` over `database` and resolve on whichever comes
 * first: the complete ready banner (the child is then stopped and awaited, so
 * the file is closed before the caller reads it) or the child's own exit.
 */
function serve(cwd: string, database: string, extraArgs: string[] = []): Promise<Outcome> {
  const child = spawn(process.execPath, [CLI, 'serve', 'objectstack.config.ts', '--no-server', ...extraArgs], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv(cwd, database),
  }) as BootChild;
  children.push(child);

  let output = '';
  return new Promise<Outcome>((done, fail) => {
    let served = false;
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error(`serve neither printed its complete banner nor exited\n--- output ---\n${output}`));
    }, 150_000);
    const onData = (d: unknown) => {
      output += String(d);
      if (!served && READY_BANNER_TAIL.test(output)) {
        served = true;
        child.kill('SIGTERM');
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => {
      clearTimeout(timer);
      done({ served, code: served ? null : code, output });
    });
  });
}

interface MarkerRow { verified_at: unknown; applied_at: unknown; blocking: unknown; details: unknown }

/** The switch record of `database`, read on a connection of our own; undefined when there is none. */
function switchMarker(database: string): MarkerRow | undefined {
  const db = new Database(database, { readonly: true });
  try {
    return db.prepare('SELECT verified_at, applied_at, blocking, details FROM sys_migration WHERE id = ?')
      .get(FORM_TYPE_SWITCH_MIGRATION_ID) as MarkerRow | undefined;
  } finally {
    db.close();
  }
}

/** Every table and index of `database` with its DDL, and each table's row count: what a refused boot must leave as it found it. */
function storeState(database: string): { schema: unknown[]; rows: Record<string, number> } {
  const db = new Database(database, { readonly: true });
  try {
    const schema = db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all() as Array<{ type: string; name: string }>;
    const rows: Record<string, number> = {};
    for (const { type, name } of schema) {
      if (type === 'table') rows[name] = (db.prepare(`SELECT count(*) AS n FROM "${name}"`).get() as { n: number }).n;
    }
    return { schema, rows };
  } finally {
    db.close();
  }
}

let born: string;
let unswitched: string;

beforeAll(() => {
  if (!existsSync(BUILT_SERVE)) {
    throw new Error(
      `packages/cli is not built: ${BUILT_SERVE} does not exist. This file spawns bin/run.js with NODE_ENV unset, `
        + 'which resolves the command from dist/. Run: pnpm exec turbo run build --filter=@objectstack/cli',
    );
  }
  root = mkdtempSync(join(tmpdir(), 'os-serve-form-type-switch-'));
  plainDir = join(root, 'plain');
  writeFixture(plainDir, 'com.example.fx37112.host-plugin');
  impostorDir = join(root, 'impostor');
  writeFixture(impostorDir, GUARD_NAME);
  twoStoresDir = join(root, 'two-stores');
  writeFixture(twoStoresDir, 'com.example.fx37112.host-plugin',
    `, datasources: [{ name: 'archive', label: 'Archive', driver: 'sqlite', config: { filename: './archive.db' } }]`);
  born = join(root, 'born.db');
  unswitched = join(root, 'unswitched.db');
});

afterAll(() => {
  for (const child of children) {
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
  }
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('os serve — a database is served only once the protocol-19 switch is recorded on it (ADR-0159 D7)', () => {
  it('1. a database this boot creates is served, and carries the switch record from birth', async () => {
    const outcome = await serve(plainDir, born);
    expect(outcome.served, `not served\n--- output ---\n${outcome.output}`).toBe(true);
    const marker = switchMarker(born);
    expect(marker?.verified_at, 'the birth marker is a verified record').toBeTruthy();
    expect(Number(marker?.blocking)).toBe(0);
    expect(marker?.applied_at ?? null, 'no ceremony ran, and the record claims none').toBeNull();
    expect(JSON.parse(String(marker?.details)).birth.protocol).toBe(19);
  }, 240_000);

  it('2. the same database with no switch record is refused before the banner, naming the command and no credential', async () => {
    // Every table of the served database, and no switch record: how a
    // database an earlier release created reads to this boot.
    copyFileSync(born, unswitched);
    const db = new Database(unswitched);
    try {
      expect(db.prepare('DELETE FROM sys_migration WHERE id = ?').run(FORM_TYPE_SWITCH_MIGRATION_ID).changes).toBe(1);
    } finally {
      db.close();
    }

    const outcome = await serve(plainDir, unswitched);
    const seen = `\n--- output ---\n${outcome.output}`;
    expect(outcome.served, `an unswitched database was served${seen}`).toBe(false);
    expect(outcome.code, `the refused boot exited 0${seen}`).not.toBe(0);
    expect(outcome.output, `the refusal does not name the command${seen}`).toContain('os migrate protocol --to 19');
    expect(outcome.output, seen).toContain('--apply --yes');
    expect(outcome.output, `the refusal printed the auth secret${seen}`).not.toContain(AUTH_SECRET);
    expect(switchMarker(unswitched), 'a refused boot records nothing').toBeUndefined();
  }, 240_000);

  it('2b. a database the previous major left is refused by os dev with nothing written to it, printing FORM_TYPE_SWITCH_REQUIRED beside the command', async () => {
    // How an 18 database reads to a 19 boot: the organization-ownership act
    // done (the birth marker this boot wrote), no switch record, the tables
    // 19 adds missing, an index 19 retired still there, and the legacy
    // telemetry file a development boot used to keep beside it.
    const database = join(root, 'previous-major.db');
    copyFileSync(born, database);
    const db = new Database(database);
    let dropped: string[];
    try {
      expect(db.prepare('DELETE FROM sys_migration WHERE id = ?').run(FORM_TYPE_SWITCH_MIGRATION_ID).changes).toBe(1);
      const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((t) => t.name));
      dropped = ['sys_note', 'sys_task', 'sys_unit'].filter((t) => tables.has(t));
      for (const table of dropped) db.exec(`DROP TABLE "${table}"`);
      db.exec('CREATE INDEX idx_sys_assignment_rule_organization_id ON sys_assignment_rule (organization_id)');
    } finally {
      db.close();
    }
    expect(dropped.length, 'the fixture drops at least one table this release adds').toBeGreaterThan(0);
    const legacy = new Database(join(root, 'previous-major.telemetry.db'));
    try {
      legacy.exec("CREATE TABLE fx_legacy_log (id TEXT PRIMARY KEY, note TEXT); INSERT INTO fx_legacy_log VALUES ('l1', 'kept')");
    } finally {
      legacy.close();
    }

    const before = storeState(database);
    const outcome = await serve(twoStoresDir, database, ['--dev']);
    const seen = `\n--- output ---\n${outcome.output}`;
    expect(outcome.served, `an unswitched database was served${seen}`).toBe(false);
    expect(outcome.code, `the refused boot exited 0${seen}`).not.toBe(0);
    // Nothing written: no table created, no index dropped, no row merged.
    expect(storeState(database), `the refused boot wrote to the database${seen}`).toEqual(before);
    // The code, on the line that names the command.
    const refusalLine = outcome.output.split('\n').find((line) => line.includes('FORM_TYPE_SWITCH_REQUIRED'));
    expect(refusalLine, `the refusal does not print its code${seen}`).toBeDefined();
    expect(refusalLine).toContain('os migrate protocol --to 19 --dev');
  }, 240_000);

  it('3. a stack plugin under the guard\'s name does not take its place: the boot is refused, naming that name', async () => {
    const database = join(root, 'impostor.db');
    copyFileSync(unswitched, database);
    const outcome = await serve(impostorDir, database);
    const seen = `\n--- output ---\n${outcome.output}`;
    expect(outcome.served, `the database was served behind a plugin that took the guard's name${seen}`).toBe(false);
    expect(outcome.code, `the refused boot exited 0${seen}`).not.toBe(0);
    expect(outcome.output, `the refusal does not name the plugin name${seen}`).toContain(`'${GUARD_NAME}'`);
    expect(switchMarker(database), 'a refused boot records nothing').toBeUndefined();
  }, 240_000);

  it('4. the named command records the switch through the same binary, and the next boot is served', async () => {
    const database = join(root, 'switched.db');
    copyFileSync(unswitched, database);
    const run = spawnSync(process.execPath, [CLI, 'migrate', 'protocol', '--to', '19', '--apply', '--yes'], {
      cwd: plainDir, encoding: 'utf8', timeout: 200_000, env: childEnv(plainDir, database) as NodeJS.ProcessEnv,
    });
    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(switchMarker(database)?.verified_at, 'the command verified its record').toBeTruthy();

    const outcome = await serve(plainDir, database);
    expect(outcome.served, `not served after the switch\n--- output ---\n${outcome.output}`).toBe(true);
  }, 480_000);
});
