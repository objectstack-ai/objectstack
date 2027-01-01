// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 50 — spawns the real producer once per single-cause fixture: up to twelve commands of the CLI in this process over each of seven fixtures, each command a whole boot; 39.6 s, one local run on a shared container, x 1.25, no CI reading yet

/**
 * [#47247] A command that boots the schema stack reads and writes the default
 * datasource the project declares, here `os migrate meta --stored` and `os
 * plugin trust`. Before, the boot installed the `datasourceMapping` rule and
 * not its datasource, so each of them stopped on "Datasource … mapped for
 * object 'sys_metadata' is not registered".
 *
 * [#47276] Five of them write in one transaction: `os migrate` with `--apply`
 * for `meta --stored`, `protocol`, `packageless-overlays`,
 * `security-catalog-overlays` and `recorded-by`. The engine opened it on the
 * primary, which holds none of these tables, so each was refused and changed
 * nothing. Each finds one row to change here, and changes it.
 *
 * Three declarations: a SQLite `filename`, which every run has, and a PostgreSQL
 * `url`, and `host` and `port`, which need `OS_TEST_POSTGRES_URL`. The last one
 * is the setup where the boot opens a local SQLite file as its primary, so a row
 * that is changed in the server cannot have been changed by way of the primary.
 * Without the URL those cells are a NAMED skip, and a FAILURE under
 * `OS_EXPECT_LIVE_DIALECT_MATRIX=1`.
 *
 * [#47191] And the commands that take their own SQL to a database, `os migrate
 * multi-value-columns`, `duplicates` and the column step of
 * `files-to-references`, take it to the database that holds the rows.
 *
 * [#47291] And what `os migrate meta --stored` answers where the project has no
 * build output, so that the declaration is in the config alone, or nowhere.
 *
 * [#47322] And what the commands beside it that compose no config read there.
 * That no mode of any command answers without knowing its database is held for
 * the whole family by `schema-migrate.one-shot-family.integration.test.ts`.
 *
 * [#47290] And `os migrate organization-ownership` plans, writes and certifies
 * the declared default, and reads nothing from the local file beside it.
 *
 * That no caller leaves the datasource out is held for the whole family by
 * `data-command-database.contract.test.ts`.
 *
 * It is not about the migration lock. The file name starts with
 * `schema-migration-lock` because that is how ci.yml's "Run the CLI live cells"
 * step, which gives a test its server, selects the files beside this one.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { generateEd25519KeyPair } from '@objectstack/core';
import { RECORDED_BY_SENTINEL } from '@objectstack/metadata-protocol';
import { ORGANIZATION_OWNERSHIP_MIGRATION_ID } from '@objectstack/spec/system';
import { isExitSignal } from './format.js';
import DbOrphans from '../commands/db/orphans.js';
import MigrateAccountIssuer from '../commands/migrate/account-issuer.js';
import MigrateActivityChangedFields from '../commands/migrate/activity-changed-fields.js';
import MigrateApply from '../commands/migrate/apply.js';
import MigrateCommentParentPair from '../commands/migrate/comment-parent-pair.js';
import MigrateCommentParticipants from '../commands/migrate/comment-participants.js';
import MigrateCommentReactions from '../commands/migrate/comment-reactions.js';
import MigrateDuplicates from '../commands/migrate/duplicates.js';
import MigrateFilesToReferences from '../commands/migrate/files-to-references.js';
import MigrateListPreferences from '../commands/migrate/list-preferences.js';
import MigrateMeta from '../commands/migrate/meta.js';
import MigrateMultiValueColumns from '../commands/migrate/multi-value-columns.js';
import MigrateOrganizationOwnership from '../commands/migrate/organization-ownership.js';
import MigratePackagelessOverlays from '../commands/migrate/packageless-overlays.js';
import MigratePlan from '../commands/migrate/plan.js';
import MigrateProtocol from '../commands/migrate/protocol.js';
import MigrateRecordedBy from '../commands/migrate/recorded-by.js';
import MigrateResume from '../commands/migrate/resume.js';
import MigrateSecurityCatalogOverlays from '../commands/migrate/security-catalog-overlays.js';
import PluginTrustAdd from '../commands/plugin/trust/add.js';
import PluginTrustList from '../commands/plugin/trust/list.js';
import StorageOrphans from '../commands/storage/orphans.js';
import UserSetPassword from '../commands/user/set-password.js';

// [#10126] Pay the first transform of these dist-resolved workspace deps at
// MODULE LOAD: the commands reach them through dynamic `import()`s inside
// clocked cases (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import '@objectstack/driver-turso';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/platform-objects/system';
import '@objectstack/service-settings';
import '@objectstack/service-storage';
import '@objectstack/plugin-audit';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/rest';
import '@objectstack/metadata';
import '@objectstack/cloud-connection';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/plugin-auth';
import '@objectstack/spec/automation';

const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const EXPECT_LIVE_DIALECTS = process.env.OS_EXPECT_LIVE_DIALECT_MATRIX === '1';
const CASE_TIMEOUT_MS = 180_000;
const EXITED = '__PROCESS_EXIT__';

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

/** A pre-17 flow: `delete_record` carrying `config.filters`, which the stored pass renames to `filter`. */
const LEGACY_FLOW = {
  name: 'fx47247_purge', label: 'Purge', type: 'autolaunched', status: 'active',
  nodes: [
    { id: 'n0', type: 'start', label: 'Start' },
    { id: 'n1', type: 'delete_record', label: 'Purge', config: { objectName: 'fx47247_thing', filters: { title: 'stale' } } },
  ],
  edges: [{ id: 'e1', source: 'n0', target: 'n1' }],
};

const THING = 'fx47247_thing';
const viewOf = (label: string) => ({
  name: `${THING}.all`, object: THING, viewKind: 'list', label,
  config: { type: 'grid', data: { provider: 'object', object: THING }, columns: [{ field: 'title' }] },
});
/** What an older release stored, one row for each of the four commands beside `meta --stored`. */
const OLDER_ROWS = {
  // Over the package's view, naming no package.
  overlay: { type: 'view', name: `${THING}.all`, body: viewOf('Edited') },
  // Over the package's permission set, naming no package.
  permission: { type: 'permission', name: 'fx47247_rep', body: { name: 'fx47247_rep', label: 'Edited', objects: {} } },
  // A record form, which the switch to 19 removes from the views.
  form: {
    type: 'view', name: `${THING}.create`,
    body: { name: `${THING}.create`, object: THING, viewKind: 'form', label: 'New', config: { type: 'simple', sections: [{ fields: ['title'] }] } },
  },
};

let dir: string;
const savedCwd = process.cwd();
const CLEARED = ['OS_ARTIFACT_PATH', 'OS_DATABASE_URL', 'DATABASE_URL', 'TURSO_DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME', 'OS_AUTH_SECRET'] as const;
const SET: Record<string, string> = {
  NODE_ENV: 'production',
  OS_TELEMETRY_DB: '0',
  OS_CLOUD_URL: 'off',
  OS_DATASOURCE_ENV_CREDENTIALS: 'on',
  OS_DATASOURCE_HOME47247_PASSWORD: PASSWORD,
};
const savedEnv: Record<string, string | undefined> = {};

/** The compiled artifact, which is where a command that composes no host config reads the declaration. */
function writeArtifact(home: Record<string, unknown>, more: { datasources?: unknown[]; objects?: unknown[] } = {}): void {
  mkdirSync(join(dir, 'dist'), { recursive: true });
  writeFileSync(join(dir, 'dist', 'objectstack.json'), JSON.stringify({
    manifest: { id: 'com.example.fx47247', name: 'fx47247', namespace: 'fx47247', version: '0.0.0', type: 'app' },
    datasources: [{ name: 'home47247', ...home }, ...(more.datasources ?? [])],
    datasourceMapping: [{ default: true, datasource: 'home47247' }],
    objects: [{ name: THING, sharingModel: 'private', fields: { title: { type: 'text' } } }, ...(more.objects ?? [])],
    views: [{ object: THING, listViews: { all: { label: 'All', type: 'grid', columns: ['title'], data: { provider: 'object', object: THING } } } }],
    permissions: [{ name: 'fx47247_rep', label: 'Rep', objects: {} }],
  }));
}

/**
 * What the run under way wrote. One pair of stream functions for the whole
 * file: a `--json` command ends its process with stdout still reserved, so in
 * one process the next command writes its report to the stream function the
 * first one found.
 */
const captured = { stdout: '', all: '' };
const keep = (toStdout: boolean) => ((chunk: unknown, ...rest: unknown[]) => {
  if (toStdout) captured.stdout += String(chunk);
  captured.all += String(chunk);
  (rest.find((a) => typeof a === 'function') as (() => void) | undefined)?.();
  return true;
}) as typeof process.stdout.write;
const keepStdout = keep(true);
const keepStderr = keep(false);

/** One command, run through oclif as the binary runs it: everything it wrote, and its exit code. */
async function run(
  command: { run(argv: string[], opts: { root: string }): Promise<unknown> },
  argv: string[],
): Promise<{ stdout: string; all: string; exitCode: number }> {
  const saved = { exitCode: process.exitCode, stdout: process.stdout.write, stderr: process.stderr.write };
  captured.stdout = '';
  captured.all = '';
  process.stdout.write = keepStdout;
  process.stderr.write = keepStderr;
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      (method === 'log' ? keepStdout : keepStderr)(`${args.map(String).join(' ')}\n`);
    });
  }
  let thrownExit: number | undefined;
  // A one-shot command ends its own process. The first code is the verdict: a
  // second one is the command's catch handling this stub's own throw.
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    thrownExit ??= code ?? 0;
    throw new Error(EXITED);
  }) as never);
  try {
    await command.run(argv, { root: CLI_ROOT }).catch((error: Error & { oclif?: { exit?: number } }) => {
      if (error.message === EXITED) return;
      if (!isExitSignal(error)) throw error;
      thrownExit ??= error.oclif?.exit;
    });
    expect(captured.all).not.toContain(PASSWORD);
    return { ...captured, exitCode: thrownExit ?? (process.exitCode as number | undefined) ?? 0 };
  } finally {
    process.exitCode = saved.exitCode;
    process.stdout.write = saved.stdout;
    process.stderr.write = saved.stderr;
    vi.restoreAllMocks();
  }
}

async function runJson(command: Parameters<typeof run>[0], argv: string[], code = 0): Promise<any> {
  const { stdout, all, exitCode } = await run(command, [...argv, '--json']);
  expect(exitCode, `${argv.join(' ')}:\n${all.slice(-6000)}`).toBe(code);
  return report(stdout);
}

/** The JSON report among the log lines, which this in-process capture has on the same stream. */
function report(stdout: string): any {
  const text = /^(\{.*\}|\{$[\s\S]*?^\})$/m.exec(stdout)?.[0];
  if (!text) throw new Error(`no JSON report in:\n${stdout.slice(-1500)}`);
  return JSON.parse(text);
}

/** One statement on a connection of this test's own. */
async function onDatabase<T>(config: ConstructorParameters<typeof SqlDriver>[0], work: (knex: any) => Promise<T>): Promise<T> {
  const driver = new SqlDriver(config);
  try {
    return await work(driver.getKnex());
  } finally {
    await driver.disconnect();
  }
}
const sqlite = (filename: string): ConstructorParameters<typeof SqlDriver>[0] =>
  ({ client: 'better-sqlite3', connection: { filename }, useNullAsDefault: true });
const localTables = async (): Promise<string[]> => {
  const file = join(dir, '.objectstack', 'data', 'objectstack.db');
  if (!existsSync(file)) return [];
  return onDatabase(sqlite(file), async (k) =>
    (await k('sqlite_master').where({ type: 'table' }).whereNot('name', 'like', 'sqlite_%').select('name')).map((t: { name: string }) => t.name));
};

/** The default local file, which is no database of a project that declares its own. */
const localFile = (): string => join(dir, '.objectstack', 'data', 'objectstack.db');

/**
 * One command that adds a row, one that reads it and the five that write in one
 * transaction, each on `home`. [#47541] `inLocalFile` is what `apply` creates in
 * the local file beside it. The others run without that file and do not create it.
 */
async function runFamily(home: ConstructorParameters<typeof SqlDriver>[0], database: string, inLocalFile: string[] = []): Promise<void> {
  await runJson(MigrateApply, ['--yes']);
  expect(await localTables()).toEqual(inLocalFile);
  rmSync(dirname(localFile()), { recursive: true, force: true });
  const now = new Date().toISOString();
  await onDatabase(home, (k) => k('sys_metadata').insert({
    id: 'fx47247', type: 'flow', name: LEGACY_FLOW.name, state: 'active', version: 1, checksum: 'sha256:fx47247',
    created_at: now, updated_at: now, metadata: JSON.stringify(LEGACY_FLOW),
  }));

  writeFileSync(join(dir, 'publisher.pub.pem'), generateEd25519KeyPair().publicKeyPem);
  const added = await run(PluginTrustAdd, [join(dir, 'publisher.pub.pem'), '--key-id', 'fx47247']);
  expect(added.exitCode, added.all.slice(-1500)).toBe(0);
  expect(await onDatabase(home, async (k) => (await k('sys_trusted_key').select('key_id')).map((r: { key_id: string }) => r.key_id)))
    .toEqual(['fx47247']);
  // The write left its ledger row beside it.
  expect(await onDatabase(home, async (k) => (await k('sys_audit_log').where({ object_name: 'sys_trusted_key' })).length)).toBe(1);
  expect((await runJson(PluginTrustList, [])).keys.map((k: { key_id: string }) => k.key_id)).toEqual(['fx47247']);

  const config = async (): Promise<unknown> => onDatabase(home, async (k) => {
    const { metadata } = await k('sys_metadata').where({ id: 'fx47247' }).first('metadata');
    return (typeof metadata === 'string' ? JSON.parse(metadata) : metadata).nodes[1].config;
  });
  // A preview that finds work ends with exit 1, so that a pipeline can gate on it.
  expect(await runJson(MigrateMeta, ['--stored'], 1)).toMatchObject({ database, scanned: 1, pending: 1 });
  expect(await runJson(MigrateMeta, ['--stored', '--apply', '--yes'])).toMatchObject({ database, scanned: 1, rewritten: 1, failed: 0 });
  expect(await config()).toEqual({ objectName: 'fx47247_thing', filter: { title: 'stale' } });
  expect(await runJson(MigrateMeta, ['--stored'])).toMatchObject({ database, scanned: 1, pending: 0, canonical: 1 });

  const stored = async ({ type, name }: { type: string; name: string }): Promise<Array<string | null>> => onDatabase(home, async (k) =>
    (await k('sys_metadata').where({ type, name, state: 'active' }).select('package_id')).map((row: { package_id: string | null }) => row.package_id));
  const plant = async (id: string, { type, name, body }: { type: string; name: string; body: object }): Promise<void> => onDatabase(home, (k) =>
    k('sys_metadata').insert({ id, type, name, state: 'active', version: 1, created_at: now, updated_at: now, metadata: JSON.stringify(body) }));

  await plant('fx47276_permission', OLDER_ROWS.permission);
  await runJson(MigrateSecurityCatalogOverlays, ['--apply', '--yes']);
  expect(await stored(OLDER_ROWS.permission)).toEqual([]);

  await plant('fx47276_overlay', OLDER_ROWS.overlay);
  await runJson(MigratePackagelessOverlays, ['--apply', '--yes']);
  expect(await stored(OLDER_ROWS.overlay)).toEqual(['com.example.fx47247.custom']);

  await onDatabase(home, (k) => k('sys_metadata_history').insert({
    id: 'fx47276', event_seq: 9_000, name: 'fx47276', type: 'object', version: 1, operation_type: 'create',
    recorded_by: RECORDED_BY_SENTINEL, recorded_at: now,
  }));
  await runJson(MigrateRecordedBy, ['--apply', '--yes']);
  expect(await onDatabase(home, async (k) => (await k('sys_metadata_history').where({ id: 'fx47276' }).first('recorded_by')).recorded_by)).toBeNull();

  await plant('fx47276_form', OLDER_ROWS.form);
  await runJson(MigrateProtocol, ['--to', '19', '--apply', '--yes']);
  expect(await stored(OLDER_ROWS.form)).toEqual([]);
  expect(existsSync(localFile())).toBe(false);
}

/** A port nothing listens on. */
async function closedPort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => (address && typeof address === 'object' ? done(address.port) : fail(new Error('no port'))));
    });
  });
}

beforeAll(() => {
  for (const key of [...CLEARED, ...Object.keys(SET)]) savedEnv[key] = process.env[key];
});

beforeEach(() => {
  for (const key of CLEARED) delete process.env[key];
  Object.assign(process.env, SET);
  dir = mkdtempSync(join(tmpdir(), 'os-47247-'));
  process.chdir(dir);
  dir = process.cwd();
});

afterEach(() => {
  process.chdir(savedCwd);
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(dir, { recursive: true, force: true });
});

describe('the commands over the platform\'s own tables, on a default datasource declared by a SQLite filename', () => {
  it('they read and write the declared file', async () => {
    const file = join(dir, 'data', 'home.db');
    writeArtifact({ driver: 'sqlite', config: { filename: './data/home.db' } });
    await runFamily(sqlite(file), file);
    expect(await localTables()).toEqual([]);
  }, CASE_TIMEOUT_MS);

  it('a second declared datasource whose server is down does not stop them; a declared default that is down does, by name', async () => {
    const down = { driver: 'postgres', config: { host: '127.0.0.1', port: await closedPort(), database: 'fx47247', username: 'fx47247' } };
    const archived = { name: 'fx47247_old', sharingModel: 'private', datasource: 'archive47247', fields: { title: { type: 'text' } } };
    writeArtifact({ driver: 'sqlite', config: { filename: './data/home.db' } });
    await runJson(MigrateApply, ['--yes']);
    writeArtifact(
      { driver: 'sqlite', config: { filename: './data/home.db' } },
      { datasources: [{ name: 'archive47247', ...down }], objects: [archived] },
    );
    expect(await runJson(MigrateMeta, ['--stored'])).toMatchObject({ scanned: 0, failed: 0 });

    writeArtifact(down);
    const refused = await run(MigrateMeta, ['--stored', '--json']);
    expect(refused.exitCode).toBe(1);
    const { error } = report(refused.stdout);
    expect(error).toContain("'home47247'");
    expect(error).toContain('OS_DATABASE_URL');
  }, CASE_TIMEOUT_MS);
});

/** An object whose `code` is unique inside an organization, with a `tags` and a `cover` column. */
const THING47191 = (tags: Record<string, unknown> = { type: 'text' }) => ({
  name: 'fx47191_thing', sharingModel: 'private',
  fields: { code: { type: 'text', unique: 'organization' }, tags, cover: { type: 'file' } },
});
/** Two rows that hold one `code`, each in an organization of its own. */
const TWICE = ['org_a', 'org_b'].map((organization_id, i) => ({ id: `fx${i}`, code: 'C-1', organization_id }));

describe('[#47191] the commands with SQL of their own, on a deployment with two databases', () => {
  it('duplicates are found in the declared default and in the second datasource, each with its counters', async () => {
    const archived = { ...THING47191(), name: 'fx47191_old', datasource: 'archive47191' };
    writeArtifact({ driver: 'sqlite', config: { filename: './data/home.db' } }, {
      datasources: [{ name: 'archive47191', driver: 'sqlite', config: { filename: './data/archive.db' } }],
      objects: [THING47191(), archived],
    });
    await runJson(MigrateApply, ['--yes']);
    for (const [file, table] of [['home.db', 'fx47191_thing'], ['archive.db', 'fx47191_old']] as const) {
      await onDatabase(sqlite(join(dir, 'data', file)), async (k) => { await k(table).insert(TWICE); });
    }
    const { stdout, exitCode, all } = await run(MigrateDuplicates, []);
    expect(exitCode, all.slice(-3000)).toBe(0);
    const found = report(stdout);
    expect(found.duplicates.map((d: any) => [d.object, d.field, d.value, d.partitions])).toEqual([
      ['fx47191_old', 'code', 'C-1', ['org_a', 'org_b']],
      ['fx47191_thing', 'code', 'C-1', ['org_a', 'org_b']],
    ]);
    expect(found.skipped.filter((s: any) => s.object.startsWith('fx47191'))).toEqual([]);
  }, CASE_TIMEOUT_MS);
});

/** The project loses its build output; its config, where it has one, says what the artifact said. */
function unbuild(config: 'with a config' | 'without a config'): void {
  const artifact = join(dir, 'dist', 'objectstack.json');
  if (config === 'with a config') writeFileSync(join(dir, 'objectstack.config.ts'), `export default ${readFileSync(artifact, 'utf8')};\n`);
  rmSync(artifact, { force: true });
}

const storedFlow = () => {
  const now = new Date().toISOString();
  return {
    id: 'fx47291', type: 'flow', name: LEGACY_FLOW.name, state: 'active', version: 1, checksum: 'sha256:fx47291',
    created_at: now, updated_at: now, metadata: JSON.stringify(LEGACY_FLOW),
  };
};

describe('[#47291] `os migrate meta --stored` in a project without build output', () => {
  const local = (): string => join(dir, '.objectstack', 'data', 'objectstack.db');

  it.each([
    ['the preview', []],
    ['--apply', ['--apply', '--yes']],
  ])('%s: a database with no stored metadata table is refused, and no file is created', async (_mode, argv) => {
    const refused = await runJson(MigrateMeta, ['--stored', ...argv], 1);
    expect(refused).toMatchObject({
      error: 'no_build_output', artifact: join(dir, 'dist', 'objectstack.json'), database: local(),
    });
    expect(refused.message).toEqual(expect.any(String));
    expect(refused).not.toHaveProperty('clean');
    expect(readdirSync(dir)).toEqual([]);

    const human = await run(MigrateMeta, ['--stored', ...argv]);
    expect(human.exitCode).toBe(1);
    expect(human.stdout + human.all).toContain(join(dir, 'dist', 'objectstack.json'));
    expect(readdirSync(dir)).toEqual([]);
  }, CASE_TIMEOUT_MS);

  it.each([
    ['--database-url', (url: string): string[] => ['--database-url', url]],
    ['OS_DATABASE_URL', (url: string): string[] => { process.env.OS_DATABASE_URL = url; return []; }],
  ])('a database the operator names in %s is never refused, with build output or without', async (_by, name) => {
    const file = join(dir, 'named.db');
    const named = name(`file:${file}`);
    const empty = { database: file, scanned: 0, clean: true };
    expect(await runJson(MigrateMeta, ['--stored', ...named])).toMatchObject(empty);
    writeArtifact({ driver: 'sqlite', config: { filename: './data/home.db' } });
    unbuild('with a config');
    expect(await runJson(MigrateMeta, ['--stored', ...named])).toMatchObject(empty);
    expect(existsSync(file)).toBe(false);
    // The writing boot brings the named database into existence, as it does with build output.
    expect(await runJson(MigrateMeta, ['--stored', '--apply', '--yes', ...named])).toMatchObject({ ...empty, apply: true });
    expect(await onDatabase(sqlite(file), (k) => k.schema.hasTable('sys_metadata'))).toBe(true);
    // The control, with build output: the same two answers.
    rmSync(file);
    writeArtifact({ driver: 'sqlite', config: { filename: './data/home.db' } });
    expect(await runJson(MigrateMeta, ['--stored', ...named])).toMatchObject({ scanned: 0, clean: true });
    expect(existsSync(file)).toBe(false);
  }, CASE_TIMEOUT_MS);

  it('a database nobody named that has the table and no row in it is clean', async () => {
    await runJson(MigrateMeta, ['--stored', '--apply', '--yes', '--database-url', `file:${local()}`]);
    expect(await runJson(MigrateMeta, ['--stored'])).toMatchObject({ database: local(), scanned: 0, clean: true });
    expect(await runJson(MigrateMeta, ['--stored', '--apply', '--yes'])).toMatchObject({ database: local(), scanned: 0, clean: true });
  }, CASE_TIMEOUT_MS);

  it('the default that the config declares is the database that is read', async () => {
    writeArtifact({ driver: 'sqlite', config: { filename: './data/home.db' } });
    unbuild('with a config');
    // Declared, and not there yet: refused by the declared name, and not created.
    const refused = await runJson(MigrateMeta, ['--stored'], 1);
    expect(refused).toMatchObject({ error: 'no_build_output' });
    expect(refused.database).toContain('home.db');
    expect(existsSync(join(dir, 'data'))).toBe(false);

    writeArtifact({ driver: 'sqlite', config: { filename: './data/home.db' } });
    await runJson(MigrateApply, ['--yes']);
    unbuild('with a config');
    await onDatabase(sqlite(join(dir, 'data', 'home.db')), (k) => k('sys_metadata').insert(storedFlow()));
    const found = await runJson(MigrateMeta, ['--stored'], 1);
    expect(found).toMatchObject({ scanned: 1, pending: 1 });
    expect(found.database).toContain('home.db');
    // `--apply` finds the row there too, and rewrites it there, as it does with build output (`runFamily`).
    expect(await runJson(MigrateMeta, ['--stored', '--apply', '--yes']))
      .toMatchObject({ database: found.database, scanned: 1, rewritten: 1, failed: 0 });
    expect(existsSync(local())).toBe(false);
  }, CASE_TIMEOUT_MS);

  it('a local file that holds the package registry alone is refused', async () => {
    mkdirSync(dirname(local()), { recursive: true });
    await onDatabase(sqlite(local()), (k) => k.raw('CREATE TABLE sys_packages (id text primary key)'));
    expect(await runJson(MigrateMeta, ['--stored'], 1)).toMatchObject({ error: 'no_build_output', database: local() });
    expect(await localTables()).toEqual(['sys_packages']);
  }, CASE_TIMEOUT_MS);

  it('a config that does not load is refused, unless the operator names the database', async () => {
    const file = join(dir, 'data', 'home.db');
    writeArtifact({ driver: 'sqlite', config: { filename: './data/home.db' } });
    await runJson(MigrateApply, ['--yes']);
    unbuild('without a config');
    writeFileSync(join(dir, 'objectstack.config.ts'), "throw new Error('fx47291 needs its environment');\n");
    const refused = await runJson(MigrateMeta, ['--stored'], 1);
    expect(refused).toMatchObject({ error: 'host_config_unloadable' });
    expect(refused.message).toContain('fx47291 needs its environment');
    expect(await runJson(MigrateMeta, ['--stored', '--database-url', `file:${file}`])).toMatchObject({ scanned: 0, clean: true });
  }, CASE_TIMEOUT_MS);
});

describe('[#47322] the other commands that compose no config, in a project without build output', () => {
  const local = (): string => join(dir, '.objectstack', 'data', 'objectstack.db');
  const MASTER_DETAIL = [
    { name: 'fx47322_order', sharingModel: 'private', fields: { title: { type: 'text' } } },
    { name: 'fx47322_line', sharingModel: 'controlled_by_parent', fields: { order: { type: 'master_detail', reference: 'fx47322_order' } } },
  ];
  /** One row for each command to find. */
  const plantWork = async (file: string): Promise<void> => onDatabase(sqlite(file), async (k) => {
    const now = new Date().toISOString();
    const org = { organization_id: 'org_a', created_at: now, updated_at: now };
    await k('sys_metadata_history').insert({
      id: 'fx1', event_seq: 9_000, name: 'fx47322', type: 'object', version: 1, operation_type: 'create', recorded_by: RECORDED_BY_SENTINEL, recorded_at: now,
    });
    await k('sys_migration_journal').insert({ id: 'fx2', run_id: 'fx47322', seq: 1, kind: 'run_started', migration_id: 'fx47322.plan', plan_hash: 'x', attempt: 1, created_at: now });
    await k('sys_account').insert({ id: 'fx3', provider_id: 'credential', account_id: 'u1', user_id: 'u1', created_at: now, updated_at: now });
    // `sys_activity` is a view over its shards.
    const { name: shard } = await k('sqlite_master').where({ type: 'table' }).whereRaw("name GLOB 'sys_activity__r*'").first('name');
    await k(shard).insert({ id: 'fx4', timestamp: now, type: 'updated', summary: 'x', object_name: THING, record_id: 'r1', metadata: '{"changedFields":["title"]}', ...org });
    await k('sys_comment').insert({ id: 'fx5', thread_id: `${THING}:r1`, author_id: 'u1', body: 'x', ...org });
    await k('sys_user_preference').insert({ id: 'fx6', user_id: 'u1', key: 'ui.list.fx', value: '{}', ...org });
    await k('sys_file').insert({ id: 'fx7', key: 'k', name: 'f', scope: 'attachments', status: 'committed', ...org });
    await k('sys_trusted_key').insert({ id: 'fx8', key_id: 'fx47322', status: 'active', public_key: 'x', fingerprint: 'x', source: 'operator', added_at: now });
  });
  const READINGS: Array<[string, Parameters<typeof run>[0], (report: any) => unknown, unknown]> = [
    ['migrate recorded-by', MigrateRecordedBy, (r) => r.pending, 1],
    ['migrate resume', MigrateResume, (r) => r.count, 1],
    ['migrate account-issuer', MigrateAccountIssuer, (r) => r.scanned, 1],
    ['migrate activity-changed-fields', MigrateActivityChangedFields, (r) => r.report.scanned, 1],
    ['migrate comment-parent-pair', MigrateCommentParentPair, (r) => r.report.scanned, 1],
    ['migrate comment-participants', MigrateCommentParticipants, (r) => r.report.discussions, 1],
    ['migrate comment-reactions', MigrateCommentReactions, (r) => r.report.scannedComments, 1],
    ['migrate list-preferences', MigrateListPreferences, (r) => r.plan.counts.rows, 1],
    ['plugin trust list', PluginTrustList, (r) => r.keys.length, 1],
    ['storage orphans', StorageOrphans, (r) => r.filesScanned, 1],
    ['db orphans', DbOrphans, (r) => r.plan.objects, ['fx47322_line']],
  ];

  it('each reads the database the config declares, and finds the work that is there', async () => {
    const file = join(dir, 'data', 'home.db');
    writeArtifact({ driver: 'sqlite', config: { filename: './data/home.db' } }, { objects: MASTER_DETAIL });
    await runJson(MigrateApply, ['--yes']);
    unbuild('with a config');
    // The tables of the platform's own plugins, which these writing boots create: in the declared database.
    await runJson(MigrateCommentReactions, ['--apply', '--yes']);
    const nobody = await run(UserSetPassword, ['nobody@example.com']);
    expect(nobody.exitCode, nobody.all.slice(-1500)).toBe(1);
    await plantWork(file);
    const found: Record<string, unknown> = {};
    for (const [name, command, read] of READINGS) found[name] = read(await runJson(command, []));
    expect(found).toEqual(Object.fromEntries(READINGS.map(([name, , , expected]) => [name, expected])));

    // What they write goes there too, and nowhere else.
    await runJson(MigrateRecordedBy, ['--apply', '--yes']);
    expect(await onDatabase(sqlite(file), async (k) => (await k('sys_metadata_history').where({ id: 'fx1' }).first('recorded_by')).recorded_by)).toBeNull();
    writeFileSync(join(dir, 'publisher.pub.pem'), generateEd25519KeyPair().publicKeyPem);
    const added = await run(PluginTrustAdd, [join(dir, 'publisher.pub.pem'), '--key-id', 'fx47322b']);
    expect(added.exitCode, added.all.slice(-1500)).toBe(0);
    expect((await runJson(PluginTrustList, [])).keys.map((k: { key_id: string }) => k.key_id).sort()).toEqual(['fx47322', 'fx47322b']);
    expect(existsSync(local())).toBe(false);
  }, CASE_TIMEOUT_MS);

  it('a config that declares no datasource: the default file is the project\'s, empty or not there yet', async () => {
    writeFileSync(join(dir, 'objectstack.config.ts'), `export default ${JSON.stringify({
      manifest: { id: 'com.example.fx47322', name: 'fx47322', namespace: 'fx47322', version: '0.0.0', type: 'app' }, objects: MASTER_DETAIL,
    })};\n`);
    expect(await runJson(MigrateRecordedBy, [])).toMatchObject({ pending: 0 });
    expect(await runJson(MigrateAccountIssuer, [])).toMatchObject({ database: local(), scanned: 0, ok: true });
    // The objects are the config's, so the command that reads them says which it looked at.
    expect((await runJson(DbOrphans, [])).plan.notRead).toEqual(['fx47322_line']);
    expect(existsSync(local())).toBe(false);
  }, CASE_TIMEOUT_MS);

  it('no config either: a named database is never refused, nor is a local file ObjectStack has run on', async () => {
    const named = join(dir, 'named.db');
    writeFileSync(join(dir, '.env'), `OS_DATABASE_URL=file:${named}\n`);
    expect(await runJson(MigrateAccountIssuer, [])).toMatchObject({ database: named, scanned: 0 });
    delete process.env.OS_DATABASE_URL;
    rmSync(join(dir, '.env'));
    expect(await runJson(MigrateRecordedBy, ['--database-url', `file:${named}`])).toMatchObject({ pending: 0 });
    expect(existsSync(named)).toBe(false);

    // `--apply` asks before its first write: the refused run leaves no file.
    expect(await runJson(MigrateRecordedBy, ['--apply', '--yes'], 1)).toMatchObject({ error: 'no_build_output', database: local() });
    expect(readdirSync(dir)).toEqual([]);
    mkdirSync(dirname(local()), { recursive: true });
    await onDatabase(sqlite(local()), (k) => k.raw('CREATE TABLE sys_packages (id text primary key)'));
    expect(await runJson(MigrateRecordedBy, [], 1)).toMatchObject({ error: 'no_build_output' });
    rmSync(local());
    await runJson(MigrateApply, ['--yes', '--database-url', `file:${local()}`]);
    expect(await runJson(MigrateRecordedBy, [])).toMatchObject({ pending: 0 });
    expect(await runJson(MigrateRecordedBy, ['--apply', '--yes'])).toMatchObject({ pending: 0, applied: true });
  }, CASE_TIMEOUT_MS);
});

/** Kept as a row by an earlier release; the ceremony saves it as metadata, in a transaction (#47276). */
const SETUP_SET = 'fx47276_setup';
const CEREMONY = { apply: ['--apply', '--backup-taken', '--plan-file'], id: ORGANIZATION_OWNERSHIP_MIGRATION_ID };

/**
 * A database as an earlier release left it, under the schema of this one: no
 * marker, one organization, a row of the app's object with no owner in a column
 * that takes none, a permission set made in Setup, and `sys_job` with the column
 * it has lost since.
 */
async function ageDatabase(home: ConstructorParameters<typeof SqlDriver>[0]): Promise<void> {
  await onDatabase(home, async (k) => {
    await k('sys_migration').where({ id: CEREMONY.id }).delete();
    await k('sys_organization').insert({ id: 'org_default', name: 'Default Organization', slug: 'default' });
    await k.schema.alterTable('fx47247_thing', (t: any) => { t.string('organization_id').nullable().alter(); });
    await k('fx47247_thing').insert({ id: 'thing1', title: 'Kept', organization_id: null });
    await k.schema.createTable('sys_permission_set', (t: any) => {
      t.string('id').primary();
      for (const column of ['organization_id', 'name', 'label', 'managed_by']) t.string(column);
      t.integer('active');
      for (const column of ['object_permissions', 'system_permissions']) t.text(column);
    });
    // This connection is the server's admin; the deployment's login sees only what it owns.
    if (home.client === 'pg') await k.raw(`ALTER TABLE sys_permission_set OWNER TO "${LOGIN}"`);
    await k('sys_permission_set').insert({ id: 'set1', organization_id: 'org_default', name: SETUP_SET, label: 'Made in Setup', managed_by: 'admin', active: 1, object_permissions: '{}', system_permissions: '[]' });
    await k.schema.alterTable('sys_job', (t: any) => { t.string('organization_id').nullable(); });
  });
}

/** What the ceremony changes: the row's owner, the marker's row, the saved permission set, and whether `sys_job` still has the column. */
const ceremonyState = async (home: ConstructorParameters<typeof SqlDriver>[0]): Promise<Record<string, unknown>> => onDatabase(home, async (k) => ({
  owner: (await k('fx47247_thing').where({ id: 'thing1' }).first('organization_id')).organization_id,
  certified: (await k('sys_migration').where({ id: CEREMONY.id }).whereNotNull('verified_at').select('id')).length,
  setupSets: (await k('sys_metadata').where({ type: 'permission', name: SETUP_SET, state: 'active' }).select('id')).length,
  jobColumn: await k.schema.hasColumn('sys_job', 'organization_id'),
}));
/** A deployment with an auth secret, so the auth and security families are composed, as `os serve` composes them. */
const withAuth = (): void => { process.env.OS_AUTH_SECRET = 'ceremony-47290-'.padEnd(40, 'x'); };
const AGED = { owner: null, certified: 0, setupSets: 0, jobColumn: true };
const CERTIFIED = { owner: 'org_default', certified: 1, setupSets: 1, jobColumn: false };

/** The plan, then the plan applied, on `home`; `snapshot` reads the whole database the dry run must leave alone. */
async function runCeremony(home: ConstructorParameters<typeof SqlDriver>[0], database: string, snapshot: () => Promise<unknown>): Promise<void> {
  const planFile = join(dir, 'plan.json');
  const before = await snapshot();
  const { plan } = await runJson(MigrateOrganizationOwnership, ['--out', planFile]);
  expect(plan.database).toContain(database);
  expect(plan).toMatchObject({ organizations: 1, defaultOrganization: { id: 'org_default' } });
  expect(plan.tables.find((t: any) => t.object === 'fx47247_thing')).toMatchObject({ rows: { total: 1, organizationNull: 1 } });
  expect(await snapshot()).toEqual(before);
  expect(await ceremonyState(home)).toEqual(AGED);

  const { report: applied } = await runJson(MigrateOrganizationOwnership, [...CEREMONY.apply, planFile, '--out', join(dir, 'report.json')]);
  expect(applied).toMatchObject({ complete: true, blocking: 0 });
  expect(applied.database).toBe(plan.database);
  expect(await ceremonyState(home)).toEqual(CERTIFIED);
}

describe('[#47290] os migrate organization-ownership on a default datasource declared by a SQLite filename', () => {
  // [#47541] Without build output the boot opens the local file beside the declared one.
  it.each(['with', 'without'])('it plans the declared file, and the plan is applied there, %s build output', async (output) => {
    withAuth();
    const file = join(dir, 'data', 'home.db');
    writeArtifact({ driver: 'sqlite', config: { filename: './data/home.db' } });
    await runJson(MigrateApply, ['--yes']);
    await ageDatabase(sqlite(file));
    if (output === 'without') unbuild('with a config');
    await runCeremony(sqlite(file), output === 'without' ? 'data/home.db' : file, async () => onDatabase(sqlite(file), async (k) => {
      const tables = (await k('sqlite_master').where({ type: 'table' }).orderBy('name').select('name', 'sql'));
      return Promise.all(tables.map(async (t: any) => [t.name, t.sql, await k(t.name).select('*')]));
    }));
    expect(existsSync(localFile())).toBe(false);
  }, CASE_TIMEOUT_MS);

  it('a declared default that is down refuses the plan and the apply, and the local file does not stand in for it', async () => {
    withAuth();
    // A local file that IS an ObjectStack database, so a run that fell back to it would succeed.
    writeArtifact({ driver: 'sqlite', config: { filename: './.objectstack/data/objectstack.db' } });
    await runJson(MigrateApply, ['--yes']);
    const local = sqlite(join(dir, '.objectstack', 'data', 'objectstack.db'));
    await ageDatabase(local);
    const planFile = join(dir, 'plan.json');
    await runJson(MigrateOrganizationOwnership, ['--out', planFile]);
    writeArtifact({ driver: 'postgres', config: { host: '127.0.0.1', port: await closedPort(), database: 'fx47290', username: 'fx47290' } });
    for (const argv of [['--out', join(dir, 'p2.json')], [...CEREMONY.apply, planFile, '--out', join(dir, 'r2.json')]]) {
      const refused = await runJson(MigrateOrganizationOwnership, argv, 1);
      expect(refused).toMatchObject({ error: 'boot_failed', reason: 'boot-failed' });
      expect(refused.detail).toContain("'home47247'");
    }
    expect(readdirSync(dir).filter((name) => /2\.json$/.test(name))).toEqual([]);
    expect(await ceremonyState(local)).toEqual(AGED);
  }, CASE_TIMEOUT_MS);
});

if (!PG_URL) {
  describe('the same commands on a default datasource declared by url, or by host and port (live postgres)', () => {
    it.skipIf(!EXPECT_LIVE_DIALECTS)('is provisioned — set OS_TEST_POSTGRES_URL to run this cell', () => {
      expect.fail('OS_TEST_POSTGRES_URL is unset while OS_EXPECT_LIVE_DIALECT_MATRIX=1: this cell must not be skipped.');
    });
  });
} else {
  describe('the same commands on a default datasource declared by url, or by host and port (live postgres)', () => {
    const server = new URL(PG_URL);
    const admin = { client: 'pg', connection: PG_URL } as const;
    const databases = [LIVE_DATABASE, `${LIVE_DATABASE}_url`] as const;
    const dropAll = async (): Promise<void> => onDatabase(admin, async (k) => {
      for (const name of databases) await k.raw(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await k.raw(`DROP ROLE IF EXISTS "${LOGIN}"`);
    });

    beforeAll(async () => {
      await dropAll();
      await onDatabase(admin, async (k) => {
        await k.raw(`CREATE ROLE "${LOGIN}" LOGIN PASSWORD '${PASSWORD}'`);
        for (const name of databases) await k.raw(`CREATE DATABASE "${name}" OWNER "${LOGIN}"`);
      });
    }, CASE_TIMEOUT_MS);
    afterAll(dropAll, CASE_TIMEOUT_MS);

    const port = Number(server.port || 5432);
    const reached = (name: string): ConstructorParameters<typeof SqlDriver>[0] => {
      const live = new URL(PG_URL);
      live.pathname = `/${name}`;
      return { client: 'pg', connection: live.toString() };
    };

    it('they read and write the server declared by host and port', async () => {
      writeArtifact({ driver: 'postgres', config: { host: server.hostname, port, database: LIVE_DATABASE, username: LOGIN } });
      await runFamily(reached(LIVE_DATABASE), `${server.hostname}:${port}/${LIVE_DATABASE}`, ['sys_packages']);

      // [#47291] The same server, read off the config where the build output is gone: the flow and
      // the overlay that `runFamily` leaves stored there, both canonical.
      unbuild('with a config');
      expect(await runJson(MigrateMeta, ['--stored']))
        .toMatchObject({ database: `${server.hostname}:${port}/${LIVE_DATABASE}`, scanned: 2, canonical: 2 });
      // [#47322] And so for a command that composes no config: the key `runFamily` trusted.
      expect((await runJson(PluginTrustList, [])).keys.map((k: { key_id: string }) => k.key_id)).toEqual(['fx47247']);
    }, CASE_TIMEOUT_MS);

    it('they read and write the server declared by url', async () => {
      const [, database] = databases;
      writeArtifact({ driver: 'postgres', config: { url: `postgresql://${LOGIN}@${server.hostname}:${port}/${database}` } });
      await runFamily(reached(database), `${server.hostname}:${port}/${database}`);
      expect(await localTables()).toEqual([]);
    }, CASE_TIMEOUT_MS);

    it.each([
      ['host and port', (live: URL) => ({ host: live.hostname, port: Number(live.port || 5432), database: LIVE_DATABASE, username: LOGIN })],
      ['url', (live: URL) => ({ url: `postgres://${LOGIN}@${live.host}/${LIVE_DATABASE}` })],
    ])('[#47290] the ownership ceremony plans, writes and certifies the server, and leaves the local file alone: default declared by %s', async (_by, config) => {
      withAuth();
      const live = new URL(PG_URL);
      live.pathname = `/${LIVE_DATABASE}`;
      const home = { client: 'pg', connection: live.toString() } as const;
      await onDatabase(home, (k) => k.raw(`DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION "${LOGIN}"`));
      // The decoy: the local file is an ObjectStack database too, with an owner of its own to name.
      const local = sqlite(join(dir, '.objectstack', 'data', 'objectstack.db'));
      writeArtifact({ driver: 'sqlite', config: { filename: './.objectstack/data/objectstack.db' } });
      await runJson(MigrateApply, ['--yes']);
      await ageDatabase(local);

      writeArtifact({ driver: 'postgres', config: config(live) });
      await runJson(MigrateApply, ['--yes']);
      await ageDatabase(home);
      await runCeremony(home, `${live.hostname}:${live.port || 5432}/${LIVE_DATABASE}`, async () => onDatabase(home, async (k) => {
        const { rows: columns } = await k.raw(`SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
          WHERE table_schema = 'public' ORDER BY 1, 2`);
        const tables = [...new Set<string>(columns.map((c: any) => c.table_name))];
        return [columns, await Promise.all(tables.map(async (t) => [t, await k(t).select('*')]))];
      }));
      expect(await ceremonyState(local)).toEqual(AGED);
      // The report names the server, and so does the plan file it was run from.
      expect(JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')).database).toContain(LIVE_DATABASE);
    }, CASE_TIMEOUT_MS);

    it.each([
      ['host and port', (live: URL) => ({ host: live.hostname, port: Number(live.port || 5432), database: LIVE_DATABASE, username: LOGIN })],
      // [#47300] As the file's own login too: its password is the one in the environment, and the
      // environment's password wins over one in the URL, as it does for the case above.
      ['url', (live: URL) => ({ url: `postgres://${LOGIN}@${live.host}/${LIVE_DATABASE}` })],
    ])('[#47191] the remedies of the upgrade plan work on the server: default declared by %s', async (_by, config) => {
      const live = new URL(PG_URL);
      live.pathname = `/${LIVE_DATABASE}`;
      const home = { client: 'pg', connection: live.toString() } as const;
      const database = `${live.hostname}:${live.port || 5432}/${LIVE_DATABASE}`;
      // The move below is recorded for good, so each case starts on an empty database.
      await onDatabase(home, (k) => k.raw(`DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION "${LOGIN}"`));
      const declare = (tags?: Record<string, unknown>): void =>
        writeArtifact({ driver: 'postgres', config: config(live) }, { objects: [THING47191(tags)] });
      declare();
      await runJson(MigrateApply, ['--yes']);
      await onDatabase(home, async (k) => { await k('fx47191_thing').insert(TWICE.map((row) => ({ ...row, tags: 'a' }))); });

      const duplicates = await run(MigrateDuplicates, []);
      expect(duplicates.exitCode, duplicates.all.slice(-3000)).toBe(0);
      const found = report(duplicates.stdout);
      expect(found.database).toContain(database);
      expect(found).toMatchObject({ summary: { duplicateValues: 1, duplicateRows: 2 } });
      expect(found.skipped.filter((s: any) => s.object === 'fx47191_thing')).toEqual([]);
      // The platform's own tables are asked about where they are.
      expect(found.runtimeIndexPreflight.find((p: any) => p.table === 'sys_metadata').status).toBe('clear');

      // The field became multi-value over a text column: what the plan sends to the command is what the command finds.
      declare({ type: 'multiselect', options: [{ label: 'A', value: 'a' }] });
      const planned = async (): Promise<string[]> => (await runJson(MigratePlan, [])).changes
        .filter((e: any) => e.op.type === 'manual_column_type_change').map((e: any) => `${e.op.table}.${e.op.column}`);
      expect(await planned()).toEqual(['fx47191_thing.tags']);
      const dry = await runJson(MigrateMultiValueColumns, []);
      expect(dry.targets.map((t: any) => [`${t.table}.${t.column}`, t.status])).toEqual([['fx47191_thing.tags', 'planned']]);
      expect(dry.database).toContain(database);
      expect(dry.targets[0].database).toContain(database);
      expect(await runJson(MigrateMultiValueColumns, ['--apply', '--yes'])).toMatchObject({ verified: true, targets: [{ status: 'migrated' }] });
      expect(await planned()).toEqual([]);
      const columnType = async (column: string): Promise<string> => onDatabase(home, async (k) =>
        (await k('information_schema.columns').where({ table_name: 'fx47191_thing', column_name: column }).first('data_type')).data_type);
      expect(await columnType('tags')).toBe('json');
      expect(await onDatabase(home, async (k) => (await k('fx47191_thing').select('tags')).map((r: any) => r.tags))).toEqual([['a'], ['a']]);

      // The media columns move where the rows are, and only then does the run record that they did.
      const before = await columnType('cover');
      const dryMove = await runJson(MigrateFilesToReferences, []);
      expect(dryMove.columnMove.outcomes.map((o: any) => `${o.table}.${o.column}`)).toContain('fx47191_thing.cover');
      expect(await columnType('cover')).toBe(before);
      const moved = await runJson(MigrateFilesToReferences, ['--apply', '--yes']);
      expect(moved.columnMove).toMatchObject({ recordable: true });
      expect(moved.columnsMovedAt).toEqual(expect.any(String));
      expect([before, await columnType('cover')]).toEqual(['json', 'character varying']);
    }, CASE_TIMEOUT_MS);
  });
}
