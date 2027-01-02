// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42938] `os migrate apply` builds the three runtime-owned unique indexes on
 * `sys_setting`, `sys_notification_preference` and `sys_metadata_activation`,
 * and `os migrate plan` lists them first.
 *
 * ## What used to happen
 *
 * Only a serving boot built them. A deployment that runs `os migrate apply` as
 * the database's owner and the server as a user without DDL rights never got
 * them: every boot reported three errors, and a second tenant-level row for one
 * setting was accepted.
 *
 * ## What is pinned, with the real commands over a real SQLite file
 *
 *  1. an empty database: listed, then built, and the duplicate row is refused;
 *  2. a database an earlier apply left without them, with nothing else to do:
 *     not "in sync"; apply builds them, and only then does it say so;
 *  3. rows that already collide: named by the plan, refused by apply, and none
 *     of them changed.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { buildIndexName, SqlDriver } from '@objectstack/driver-sql';
import { isExitSignal } from '../../utils/format.js';
import MigrateApply from './apply.js';
import MigratePlan from './plan.js';

// Paid at module load, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/runtime';
import '@objectstack/cloud-connection';
import '@objectstack/spec/migrations';
import '@objectstack/objectql';
import '@objectstack/metadata-protocol';
import '@objectstack/driver-turso';
import '@objectstack/platform-objects/plugin';
import '@objectstack/platform-objects/system';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-datasource';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(HERE, '..', '..', '..');
const CASE_TIMEOUT_MS = 240_000;

/** Env that would point a boot somewhere other than the fixture, or change what it composes. */
const OVERRIDING_ENV = [
  'OS_DATABASE_URL', 'DATABASE_URL', 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'OS_DATABASE_AUTH_TOKEN',
  'OS_DATABASE_DRIVER', 'OS_HOME', 'OS_ARTIFACT_PATH', 'OS_TELEMETRY_DB', 'OS_TENANCY_POSTURE',
  'OS_MULTI_ORG_ENABLED', 'OS_SKIP_SCHEMA_SYNC', 'NODE_ENV', 'OS_ENVIRONMENT_ID',
  'OS_AUTH_SECRET', 'AUTH_SECRET', 'BETTER_AUTH_SECRET',
] as const;

const SETTING = 'uniq_sys_setting_organization_id_namespace_key_scope_user_id';
const PREFERENCE = 'uniq_sys_notification_preference_a22d7d27';
const LEDGER = 'uniq_sys_metadata_activation_packageless';
const ALL = [SETTING, PREFERENCE, LEDGER];

let dir: string;
let projectDir: string;
const savedEnv: Record<string, string | undefined> = {};
const savedCwd = process.cwd();

/** Run statements against the file through a connection of their own. */
function local<T>(file: string, read: (db: Database.Database) => T): T {
  const db = new Database(file);
  try {
    return read(db);
  } finally {
    db.close();
  }
}

/** Which of the three hold the runtime form, not the declared index of the same name. */
const standing = (file: string) => local(file, (db) => ALL.filter((index) => {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").get(index) as { sql: string } | undefined;
  return /COALESCE\(user_id, ''\)|WHERE package_id IS NULL/.test(row?.sql ?? '');
}));

/** What the schema sync alone leaves on the file: the declared keys, and no ledger guard. */
function loosen(file: string): void {
  local(file, (db) => db.exec(`
    DROP INDEX ${SETTING};
    CREATE UNIQUE INDEX ${SETTING} ON sys_setting (organization_id, namespace, key, scope, user_id);
    DROP INDEX ${PREFERENCE};
    CREATE UNIQUE INDEX ${PREFERENCE} ON sys_notification_preference (organization_id, user_id, topic, channel);
    DROP INDEX ${LEDGER};
  `));
}

/** A tenant-level row of one setting, with every other NOT NULL column filled. */
function tenantSetting(file: string, id: string): void {
  local(file, (db) => {
    const columns = db.prepare('PRAGMA table_info(sys_setting)').all() as Array<{ name: string; notnull: number; dflt_value: unknown }>;
    const row: Record<string, unknown> = { id, organization_id: 'org1', namespace: 'mail', key: 'from', scope: 'tenant', user_id: null };
    for (const c of columns) if (c.notnull && c.dflt_value === null && !(c.name in row)) row[c.name] = 'x';
    const names = Object.keys(row);
    db.prepare(`INSERT INTO sys_setting (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...Object.values(row));
  });
}

/** The real command, `--json`: its one document and its exit code. */
async function run(command: typeof MigrateApply | typeof MigratePlan, file: string, ...flags: string[]) {
  let stdout = '';
  const savedExit = process.exitCode;
  const write = (sink: (text: string) => void) => ((chunk: unknown, ...rest: unknown[]) => {
    sink(String(chunk));
    const cb = rest.find((a) => typeof a === 'function') as (() => void) | undefined;
    if (cb) cb();
    return true;
  }) as typeof process.stdout.write;
  vi.spyOn(process.stdout, 'write').mockImplementation(write((text) => { stdout += text; }));
  vi.spyOn(process.stderr, 'write').mockImplementation(write(() => {}));
  vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => { stdout += `${parts.map(String).join(' ')}\n`; });
  for (const channel of ['info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, channel).mockImplementation(() => {});
  let processExit: number | undefined;
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    processExit = code ?? 0;
    throw new Error(`__PROCESS_EXIT__:${processExit}`);
  }) as never);
  process.chdir(projectDir);
  let thrownExit: number | undefined;
  try {
    try {
      await (command as typeof MigrateApply).run(['--database-url', `file:${file}`, '--json', ...flags], { root: CLI_ROOT });
    } catch (error) {
      const trapped = error instanceof Error && error.message.startsWith('__PROCESS_EXIT__');
      if (!trapped && !isExitSignal(error)) throw error;
      if (!trapped) thrownExit = (error as { oclif?: { exit?: number } }).oclif?.exit;
    }
    const at = stdout.indexOf('{');
    expect(at, `no document in:\n${stdout}`).toBeGreaterThanOrEqual(0);
    return {
      document: JSON.parse(stdout.slice(at)) as Record<string, any>,
      exitCode: processExit ?? thrownExit ?? (process.exitCode as number | undefined) ?? 0,
    };
  } finally {
    process.chdir(savedCwd);
    process.exitCode = savedExit;
    vi.restoreAllMocks();
  }
}

const statuses = (document: Record<string, any>) =>
  Object.fromEntries((document.schemaSyncIndexes ?? []).filter((s: any) => ALL.includes(s.index)).map((s: any) => [s.index, s.status]));

beforeAll(() => {
  for (const key of OVERRIDING_ENV) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  dir = mkdtempSync(join(tmpdir(), 'os-42938-'));
  projectDir = join(dir, 'project');
  mkdirSync(join(projectDir, 'dist'), { recursive: true });
  writeFileSync(join(projectDir, 'objectstack.config.ts'), [
    'export default {',
    "  manifest: { id: 'com.example.m42938', name: 'm42938', version: '0.0.0', type: 'app' },",
    "  objects: [{ name: 'm42938_task', fields: { title: { type: 'text' } } }],",
    '};',
    '',
  ].join('\n'));
  process.env.OS_ARTIFACT_PATH = join(projectDir, 'dist', 'objectstack.json'); // deliberately absent
  process.env.NODE_ENV = 'production';
  process.env.OS_TELEMETRY_DB = '0';
  process.env.OS_HOME = join(dir, 'home');
  process.env.OS_AUTH_SECRET = 'm42938'.repeat(11);
});

afterAll(() => {
  process.chdir(savedCwd);
  for (const key of OVERRIDING_ENV) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('[#42938] os migrate apply builds the three runtime-owned indexes, and os migrate plan lists them', () => {
  it('an empty database: listed on the tables the same apply creates, then built; a duplicate tenant setting is refused', async () => {
    const file = join(dir, 'empty.db');
    const plan = await run(MigratePlan, file);
    expect(statuses(plan.document)).toEqual({ [SETTING]: 'build', [PREFERENCE]: 'build', [LEDGER]: 'build' });

    const apply = await run(MigrateApply, file, '--yes');
    expect(apply.exitCode).toBe(0);
    expect(apply.document.builtIndexes).toEqual(expect.arrayContaining(ALL));
    expect(standing(file)).toEqual(ALL);
    tenantSetting(file, 'a');
    expect(() => tenantSetting(file, 'b')).toThrow(/UNIQUE/);
  }, CASE_TIMEOUT_MS);

  it('nothing else to apply: still listed, waits for --yes, is built, and the next run is in sync', async () => {
    const file = join(dir, 'earlier.db');
    await run(MigrateApply, file, '--yes');
    loosen(file);
    expect(standing(file)).toEqual([]);

    const plan = await run(MigratePlan, file);
    expect(plan.document).toMatchObject({ total: 0, pending: [] });
    expect(statuses(plan.document)).toEqual({ [SETTING]: 'build', [PREFERENCE]: 'build', [LEDGER]: 'build' });

    const asked = await run(MigrateApply, file);
    expect(asked.exitCode).toBe(1);
    expect(asked.document.message).toBe('confirmation_required');
    expect(standing(file)).toEqual([]);

    const apply = await run(MigrateApply, file, '--yes');
    expect(apply.exitCode).toBe(0);
    expect(apply.document.builtIndexes).toEqual(ALL);
    expect(standing(file)).toEqual(ALL);

    const again = await run(MigrateApply, file, '--yes');
    expect(again.document.message).toBe('in_sync');
    expect(again.document).not.toHaveProperty('schemaSyncIndexes');
  }, CASE_TIMEOUT_MS);

  it('rows that already collide: the plan counts them, apply builds the other two, and every row stays', async () => {
    const file = join(dir, 'collide.db');
    await run(MigrateApply, file, '--yes');
    loosen(file);
    tenantSetting(file, 'a');
    tenantSetting(file, 'b');

    const plan = await run(MigratePlan, file);
    expect(plan.document.schemaSyncIndexes).toContainEqual(
      expect.objectContaining({ index: SETTING, status: 'blocked', duplicateKeys: 1, duplicateRows: 2 }),
    );

    const apply = await run(MigrateApply, file, '--yes');
    expect(apply.document.builtIndexes).toEqual([PREFERENCE, LEDGER]);
    expect(standing(file)).toEqual([PREFERENCE, LEDGER]);
    expect(local(file, (db) => db.prepare('SELECT id FROM sys_setting ORDER BY id').all())).toEqual([{ id: 'a' }, { id: 'b' }]);

    // Only the refused one is left: nothing to apply, and the document still says why it is not in place.
    const again = await run(MigrateApply, file, '--yes');
    expect(again.document.message).toBe('in_sync_partial');
    expect(again.document.schemaSyncIndexes).toEqual([expect.objectContaining({ index: SETTING, status: 'blocked' })]);
  }, CASE_TIMEOUT_MS);
});

describe('[#46638] one os migrate apply retires the narrower key of sys_user_position too', () => {
  const GUARD = 'uniq_sys_user_position_unitless';
  const OLD = 'uniq_sys_user_position_user_id_position_organization_id';
  const COLUMNS = '(user_id, position, organization_id)';
  const names = (file: string) => local(file, (db) => (db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'sys_user_position' AND name IN (?, ?) ORDER BY name",
  ).all(GUARD, OLD) as Array<{ name: string }>).map((row) => row.name));
  /** As 19.0.0 left the table: the narrower key, and no guard. */
  async function upgraded(name: string): Promise<string> {
    const file = join(dir, name);
    await run(MigrateApply, file, '--yes');
    local(file, (db) => db.exec(`DROP INDEX ${GUARD}; CREATE UNIQUE INDEX ${OLD} ON sys_user_position ${COLUMNS};`));
    return file;
  }

  it('the plan names it, an unconfirmed run leaves it, a confirmed one drops it behind the guard, and the next is in sync', async () => {
    const file = await upgraded('two-pass.db');
    const plan = await run(MigratePlan, file);
    expect(plan.document.schemaSyncIndexes).toEqual([expect.objectContaining({ index: GUARD, status: 'build', retires: OLD })]);

    const asked = await run(MigrateApply, file);
    expect(asked.document).toMatchObject({ message: 'confirmation_required', schemaSyncIndexes: [{ retires: OLD }] });
    expect(names(file)).toEqual([OLD]);

    const apply = await run(MigrateApply, file, '--yes');
    expect(apply.exitCode).toBe(0);
    expect(apply.document).toMatchObject({ builtIndexes: [GUARD], retiredIndexes: [OLD] });
    expect(names(file)).toEqual([GUARD]);
    expect((await run(MigrateApply, file, '--yes')).document.message).toBe('in_sync');
  }, CASE_TIMEOUT_MS);

  it('the guard could not be built: the narrower key stays, as the only rule over those rows', async () => {
    const file = await upgraded('no-guard.db');
    const { execute } = SqlDriver.prototype;
    SqlDriver.prototype.execute = async function (this: SqlDriver, sql: any, ...rest: any[]) {
      if (typeof sql === 'string' && /^CREATE UNIQUE INDEX/.test(sql) && sql.includes(GUARD)) throw new Error('permission denied');
      return (execute as any).call(this, sql, ...rest);
    } as typeof execute;
    try {
      const apply = await run(MigrateApply, file, '--yes');
      expect(apply.document.builtIndexes).toEqual([]);
      expect(apply.document).not.toHaveProperty('retiredIndexes');
      expect(apply.document.notRetiredIndexes).toEqual([OLD]);
      expect(names(file)).toEqual([OLD]);
    } finally {
      SqlDriver.prototype.execute = execute;
    }
  }, CASE_TIMEOUT_MS);

  it('another index an operator gave that name is not named and not dropped', async () => {
    const file = await upgraded('own-index.db');
    local(file, (db) => db.exec(`DROP INDEX ${OLD}; CREATE INDEX ${OLD} ON sys_user_position ${COLUMNS};`));
    const apply = await run(MigrateApply, file, '--yes');
    expect(apply.document.builtIndexes).toEqual([GUARD]);
    expect(JSON.stringify(apply.document)).not.toContain('"retire');
    expect(names(file)).toEqual([OLD, GUARD].sort());
  }, CASE_TIMEOUT_MS);

  it('the keys from before packages, of a grant and of an activation row, go in that run too', async () => {
    const file = await upgraded('package-keys.db');
    const pairs = [
      { table: 'sys_user_permission_set', guard: 'uniq_sys_user_permission_set_packageless', key: ['user_id', 'permission_set', 'organization_id'] },
      { table: 'sys_metadata_activation', guard: LEDGER, key: ['metadata_type', 'name'] },
    ].map((pair) => ({ ...pair, old: buildIndexName(pair.table, pair.key, true) }));
    for (const { table, guard, key, old } of pairs) {
      local(file, (db) => db.exec(`DROP INDEX ${guard}; CREATE UNIQUE INDEX ${old} ON ${table} (${key.join(', ')});`));
    }
    const plan = await run(MigratePlan, file);
    expect(plan.document.schemaSyncIndexes).toEqual(expect.arrayContaining(
      pairs.map(({ guard, old }) => expect.objectContaining({ index: guard, retires: old })),
    ));
    const apply = await run(MigrateApply, file, '--yes');
    expect([...apply.document.retiredIndexes].sort()).toEqual([OLD, ...pairs.map(({ old }) => old)].sort());
    for (const { guard, old } of pairs) {
      expect(local(file, (db) => db.prepare('SELECT name FROM sqlite_master WHERE name IN (?, ?)').all(guard, old))).toEqual([{ name: guard }]);
    }
    expect((await run(MigrateApply, file, '--yes')).document.message).toBe('in_sync');
  }, CASE_TIMEOUT_MS);

  it('the drop itself fails: the document names the index that stays', async () => {
    const file = await upgraded('drop-fails.db');
    const driver = SqlDriver.prototype as unknown as { dropIndexIfExists: (table: string, name: string) => Promise<void> };
    const { dropIndexIfExists } = driver;
    driver.dropIndexIfExists = async function (table, name) {
      if (name === OLD) throw new Error('other objects depend on it');
      return dropIndexIfExists.call(this, table, name);
    };
    try {
      const apply = await run(MigrateApply, file, '--yes');
      expect(apply.document).toMatchObject({ builtIndexes: [GUARD], notRetiredIndexes: [OLD] });
      expect(apply.document).not.toHaveProperty('retiredIndexes');
      expect(names(file)).toEqual([GUARD, OLD].sort());
    } finally {
      driver.dropIndexIfExists = dropIndexIfExists;
    }
  }, CASE_TIMEOUT_MS);

  it('a grant table from before the package column: the run that adds it leaves the old key and says so, the next drops it', async () => {
    const file = join(dir, 'no-package-column.db');
    await run(MigrateApply, file, '--yes');
    const old = buildIndexName('sys_user_permission_set', ['user_id', 'permission_set', 'organization_id'], true);
    const stands = () => local(file, (db) => db.prepare('SELECT name FROM sqlite_master WHERE name = ?').all(old)).length === 1;
    local(file, (db) => {
      const keyed = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'sys_user_permission_set' AND sql LIKE '%permission_set_package%'").all() as Array<{ name: string }>;
      for (const { name } of keyed) db.exec(`DROP INDEX "${name}"`);
      db.exec('ALTER TABLE sys_user_permission_set DROP COLUMN permission_set_package');
      db.exec(`CREATE UNIQUE INDEX ${old} ON sys_user_permission_set (user_id, permission_set, organization_id)`);
    });
    const first = await run(MigrateApply, file, '--yes');
    expect(first.document.notRetiredIndexes).toEqual([old]);
    expect(JSON.stringify(first.document.schemaSyncIndexes)).not.toContain('"retires"');
    expect(stands()).toBe(true);
    await run(MigrateApply, file, '--yes');
    expect(stands()).toBe(false);
    expect((await run(MigrateApply, file, '--yes')).document.message).toBe('in_sync');
  }, CASE_TIMEOUT_MS);
});
