// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47324] The dry run and the write mode of each data command, on a Turso
 * REMOTE database: a real `sqld` reached as `libsql://127.0.0.1:<port>?tls=0`.
 *
 * Before, every dry run here ended at its boot (`Deferred schema DDL is not
 * supported by the Turso REMOTE transport`), while the write mode of thirteen
 * of them synced every table of the app and then wrote. What holds now, read
 * back through a libSQL connection of the test's own, each case on its own copy
 * of one database an older release left:
 *
 *  - a dry run answers and leaves every table and every row as it was;
 *  - what it counts is what the write mode then writes, a column or a table the
 *    database lacks included;
 *  - the write mode creates what is missing, which the dry run named, and syncs
 *    no other table;
 *  - a journaled conversion is refused before anything is created: that
 *    transport offers no transaction that can be rolled back.
 *
 * It needs a `sqld` binary, so it is skipped unless `OS_TEST_SQLD_BIN` names
 * one (`organization-ownership.remote-face.integration.test.ts` says how to get
 * one). CI has none: there `../../utils/previewed-boot.test.ts` holds the same
 * posture without a remote database.
 *
 *     OS_TEST_SQLD_BIN=/path/to/sqld pnpm --filter @objectstack/cli exec \
 *       vitest run --project integration src/commands/migrate/previewed-commands.remote-face.integration.test.ts
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { createCipheriv, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TursoDriver } from '@objectstack/driver-turso';
import { RECORDED_BY_SENTINEL, RECORDED_BY_SENTINEL_PLAN_ID } from '@objectstack/metadata-protocol';
import { FORM_TYPE_SWITCH_MIGRATION_ID, ORGANIZATION_OWNERSHIP_MIGRATION_ID } from '@objectstack/spec/system';

const SQLD = process.env.OS_TEST_SQLD_BIN;
const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** The shipped entry: the commands compiled in `dist/`. */
const CLI = join(CLI_ROOT, 'bin', 'run.js');
const HOOK_TIMEOUT_MS = 300_000;
const RUN_BUDGET_MS = 120_000;
const KEY = '4732'.repeat(16);
const AT = '2026-01-05T01:02:03.000Z';
const PKG = 'com.example.pc47324';

const text = { type: 'text' };
/** The app of this release, or of the one that made the database: a field and an object came since. */
const app = (now: boolean) => ({
  manifest: { id: PKG, name: 'pc', version: now ? '1.1.0' : '1.0.0', type: 'app', namespace: 'pc' },
  objects: [
    { name: 'pc_thing', label: 'Thing', sharingModel: 'private', fields: { title: text, done_at: { type: 'datetime' }, ...(now ? { phone: text } : {}) } },
    { name: 'pc_part', label: 'Part', sharingModel: 'controlled_by_parent', fields: { title: text, thing: { type: 'master_detail', reference: 'pc_thing' } } },
    ...(now ? [{ name: 'pc_note', label: 'Note', fields: { body: text } }] : []),
  ],
  views: [{ object: 'pc_thing', list: { label: 'All', type: 'grid', columns: [{ field: 'title' }], data: { provider: 'object', object: 'pc_thing' } } }],
  permissions: [{ name: 'pc_rep', label: 'Rep', objects: {} }],
});

type Rows = Array<Record<string, unknown>>;
type Exec = (sql: string, args?: unknown[]) => Promise<Rows>;
type Dump = Record<string, Rows>;
interface Run { code: number | null; stdout: string; stderr: string }

let root: string;
const servers = new Set<ChildProcess>();

const freePort = (): Promise<number> =>
  new Promise((done, fail) => {
    const probe = createServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });

/** Serves the database directory `data`, until `stop`. */
async function serveDb(data: string): Promise<{ url: string; stop: () => Promise<void> }> {
  const port = await freePort();
  const server = spawn(SQLD!, ['-d', data, '--http-listen-addr', `127.0.0.1:${port}`], { stdio: 'ignore' });
  servers.add(server);
  for (let i = 0; i < 600; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  return {
    url: `libsql://127.0.0.1:${port}?tls=0`,
    stop: () => new Promise<void>((done) => { servers.delete(server); server.once('exit', () => done()); server.kill(); }),
  };
}

/** A connection of this test's own, never one a command booted. */
async function remote<T>(url: string, use: (exec: Exec) => Promise<T>): Promise<T> {
  const driver = new TursoDriver({ url });
  await driver.connect();
  try {
    return await use(async (sql, args = []) => (await driver.execute(sql, args)) as Rows);
  } finally {
    await driver.disconnect();
  }
}

/** Every catalog row and every table's rows. */
const dump = (url: string): Promise<Dump> => remote(url, async (exec) => {
  const catalog = await exec('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name');
  const out: Dump = { '#catalog': catalog };
  for (const { type, name } of catalog) {
    if (type === 'table' && !String(name).startsWith('sqlite_')) out[String(name)] = await exec(`SELECT * FROM "${String(name)}" ORDER BY rowid`);
  }
  return out;
});

/** The tables whose columns or whose rows differ: `+name` for a new one. A column that is new and empty is no changed row. */
function changedTables(before: Dump, after: Dump): { schema: string[]; rows: string[] } {
  const tables = (d: Dump) => new Map(d['#catalog']!.filter((r) => r.type === 'table').map((r) => [String(r.name), r.sql]));
  const [was, is] = [tables(before), tables(after)];
  const stored = (rows: Rows | undefined) => JSON.stringify((rows ?? []).map((r) => Object.entries(r).filter(([, v]) => v !== null).sort()));
  return {
    schema: [...is].filter(([name, sql]) => was.get(name) !== sql).map(([name]) => (was.has(name) ? name : `+${name}`)).sort(),
    rows: [...is.keys()].filter((name) => stored(before[name]) !== stored(after[name])).sort(),
  };
}

function childEnv(dir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(TEST|VITEST.*|NODE_PATH|NODE_ENV|OS_.*|DATABASE_URL|TURSO_.*|.*AUTH_SECRET)$/.test(key)) continue;
    env[key] = value;
  }
  return {
    ...env,
    OS_SECRET_KEY: KEY,
    OS_AUTH_SECRET: 'previewed-commands-remote-'.padEnd(40, 'x'),
    OS_TELEMETRY_DB: '0',
    OS_HOME: join(dir, 'home'),
    OS_ARTIFACT_PATH: join(dir, 'dist', 'objectstack.json'),
    NO_COLOR: '1',
  };
}

function node(args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<Run> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += String(c); });
    child.stderr.on('data', (c) => { stderr += String(c); });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error(`node ${args.slice(0, 4).join(' ').slice(0, 200)} did not finish within ${RUN_BUDGET_MS}ms`));
    }, RUN_BUDGET_MS);
    child.on('error', (err) => { clearTimeout(timer); fail(err); });
    child.on('close', (code) => { clearTimeout(timer); done({ code, stdout, stderr }); });
  });
}

const told = (r: Run): string => `exit ${r.code}\n${r.stdout.slice(0, 2000)}\n${r.stderr.slice(-3000)}`;
const doc = (r: Run): any => {
  try { return JSON.parse(r.stdout); } catch { throw new Error(`no JSON document: ${told(r)}`); }
};

/** A project directory with the app of `now`. */
function project(name: string, now: boolean): string {
  const dir = join(root, name.replace(/\W+/g, '_'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  writeFileSync(join(dir, 'dist', 'objectstack.json'), JSON.stringify(app(now)));
  return dir;
}

/** What the older release's own server made: every table of the served deployment. */
const SERVED_CHILD = `
const { bootSchemaStack } = await import(process.env.FIXTURE_BOOT);
const { buildDataMigrationPlugins } = await import(process.env.FIXTURE_PLUGINS);
const { PackageServicePlugin } = await import('@objectstack/service-package');
const stack = await bootSchemaStack({
  jsonOutput: false, databaseUrl: process.env.FIXTURE_URL, projectRoot: process.env.FIXTURE_PROJECT,
  composeHostStack: true, composeServedPlatform: true, extraPlugins: [...await buildDataMigrationPlugins({ settings: true, audit: true, storage: true, automation: true }), new PackageServicePlugin()],
});
await stack.shutdown();
process.exit(0);
`;

/** A secret sealed the way the first derivation did. */
function sealed(plain: string, namespace: string, key: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(KEY, 'hex'), iv);
  cipher.setAAD(Buffer.from([namespace, key].join('|'), 'utf8'));
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64');
}

/** One row (or more) for each command to find. */
async function plant(exec: Exec): Promise<void> {
  const put = async (table: string, row: Record<string, unknown>) => {
    const full: Record<string, unknown> = { ...row };
    for (const c of await exec(`PRAGMA table_info("${table}")`)) {
      const name = String(c.name);
      if (name in full) continue;
      if (name === 'created_at' || name === 'updated_at') full[name] = AT;
      else if (c.notnull && c.dflt_value == null) full[name] = /INT|BOOL|REAL|NUM/i.test(String(c.type)) ? 0 : `${name}-x`;
    }
    const names = Object.keys(full);
    await exec(`INSERT INTO "${table}" (${names.map((n) => `"${n}"`).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, Object.values(full));
  };
  await put('sys_user', { id: 'u1', email: 'u1@example.com', name: 'u1' });
  // A date and time in an older spelling: a remote schema sync of the table rewrites it in place.
  await put('pc_thing', { id: 't1', title: 'one', done_at: '2026-01-05 01:02:03' });
  await put('pc_part', { id: 'p1', title: 'kept', thing: 't1' });
  await put('pc_part', { id: 'p2', title: 'orphan', thing: 'gone' });
  await put('sys_activity', { id: 'act_1', timestamp: AT, type: 'updated', summary: 'a', object_name: 'pc_thing', record_id: 't1', metadata: JSON.stringify({ old: { a: 1 }, new: { a: 2 } }) });
  await exec('ALTER TABLE sys_comment ADD COLUMN reactions TEXT');
  await put('sys_comment', { id: 'c1', thread_id: 'pc_thing:t1', body: 'hello', author_id: 'u1', reactions: JSON.stringify({ '👍': ['u1'] }) });
  await put('sys_user_preference', { id: 'pr1', user_id: 'u1', key: 'ui.list.pc_thing', value: '{"a":1}' });
  await put('sys_metadata', { id: 'm_view', type: 'view', name: 'pc_thing.default', state: 'active', version: 1, metadata: JSON.stringify({
    name: 'pc_thing.default', object: 'pc_thing', viewKind: 'list', label: 'Saved', config: { type: 'grid', data: { provider: 'object', object: 'pc_thing' }, columns: [{ field: 'title' }] },
  }) });
  for (const i of [1, 2]) {
    await put('sys_metadata_history', { id: `h${i}`, event_seq: i, name: `n${i}`, type: 'object', version: 1, operation_type: 'create', recorded_by: RECORDED_BY_SENTINEL, recorded_at: AT });
  }
  await put('sys_migration_journal', { id: 'j1', run_id: 'run-1', migration_id: 'm', seq: 1, kind: 'run_started', plan_hash: 'x', detail: JSON.stringify({ planId: RECORDED_BY_SENTINEL_PLAN_ID }) });
  await put('sys_secret', { id: 'sec_left', namespace: 'ai', key: 'gateway_api_key', alg: 'aes-256-gcm', version: 1, kms_key_id: 'local:v1', ciphertext: sealed('left', 'ai', 'gateway_api_key') });
  await put('sys_secret', { id: 'sec_held', namespace: 'smtp', key: 'password', alg: 'aes-256-gcm', version: 1, kms_key_id: 'local:v1', ciphertext: sealed('held', 'smtp', 'password') });
  await put('sys_setting', { id: 'set1', namespace: 'smtp', key: 'password', value: null, value_enc: 'sec_held' });
}

interface Case {
  name: string;
  /** The dry run's argv, without the target and `--json`. */
  dry: string[];
  /** What the write mode adds. `@DIR@` is the case's directory. */
  write: string[];
  /** What a document says was, or would be, written. */
  counted: (document: any) => unknown;
  expected: unknown;
  /** The tables of the command whose rows the write mode changes. */
  rows: string[];
  /** Made before the runs. */
  before?: string[];
}
const APPLY = ['--apply', '--yes'];
const WRITES: Case[] = [
  { name: 'activity-changed-fields', dry: ['migrate', 'activity-changed-fields'], write: APPLY, counted: (d) => d.report.stamped, expected: 1, rows: ['sys_activity'] },
  { name: 'comment-parent-pair', dry: ['migrate', 'comment-parent-pair'], write: APPLY, counted: (d) => d.report.stamped, expected: 1, rows: ['sys_comment'] },
  { name: 'comment-participants', dry: ['migrate', 'comment-participants'], write: APPLY, counted: (d) => d.report.changed, expected: 1, rows: ['sys_comment'] },
  { name: 'comment-reactions', dry: ['migrate', 'comment-reactions'], write: APPLY, counted: (d) => d.report.converted, expected: 1, rows: ['sys_comment_reaction'] },
  { name: 'packageless-overlays', dry: ['migrate', 'packageless-overlays'], write: APPLY, counted: (d) => d.movable, expected: 1, rows: ['sys_metadata', 'sys_packages'] },
  {
    name: 'security-catalog-overlays', dry: ['migrate', 'security-catalog-overlays'], write: APPLY, counted: (d) => d.listed, expected: 1, rows: ['sys_metadata'],
    before: [`INSERT INTO sys_metadata (id, type, name, state, version, metadata, created_at, updated_at) VALUES ('m_perm', 'permission', 'pc_rep', 'active', 1, '{"name":"pc_rep","label":"Saved","objects":{}}', '${AT}', '${AT}')`],
  },
  { name: 'list-preferences', dry: ['migrate', 'list-preferences'], write: [...APPLY, '--export', '@DIR@/preferences.json'], counted: (d) => d.plan.counts.rows, expected: 1, rows: ['sys_user_preference'] },
  { name: 'db orphans', dry: ['db', 'orphans'], write: ['--delete', '--yes', '--export', '@DIR@/orphans.json'], counted: (d) => d.plan.counts.orphans, expected: 1, rows: ['pc_part'] },
  { name: 'secret orphans', dry: ['secret', 'orphans', '--no-declared-datasources'], write: ['--delete', '--yes', '--export', '@DIR@/secrets.json'], counted: (d) => d.plan.counts.deletable, expected: 1, rows: ['sys_secret'] },
  { name: 'secret rewrap', dry: ['secret', 'rewrap', '--no-declared-datasources'], write: APPLY, counted: (d) => d.report.counts.total - d.report.counts.left, expected: 1, rows: ['sys_secret'] },
  { name: 'meta --stored', dry: ['migrate', 'meta', '--stored'], write: APPLY, counted: (d) => [d.scanned, d.pending + d.rewritten, d.failed], expected: [1, 0, 0], rows: [] },
];

describe.skipIf(!SQLD)('data commands on a Turso REMOTE database (sqld)', () => {
  beforeAll(async () => {
    if (!existsSync(join(CLI_ROOT, 'dist', 'utils', 'previewed-boot.js'))) {
      throw new Error('packages/cli is not built. Run: pnpm exec turbo run build --filter=@objectstack/cli');
    }
    root = mkdtempSync(join(tmpdir(), 'os-47324-commands-'));
    const dir = project('template', false);
    const db = await serveDb(join(dir, 'sqld'));
    const served = await node(['--input-type=module', '-e', SERVED_CHILD], CLI_ROOT, {
      ...childEnv(dir), FIXTURE_URL: db.url, FIXTURE_PROJECT: dir,
      FIXTURE_BOOT: join(CLI_ROOT, 'dist', 'utils', 'schema-migrate.js'), FIXTURE_PLUGINS: join(CLI_ROOT, 'dist', 'utils', 'data-migration-plugins.js'),
    });
    expect(served.code, told(served)).toBe(0);
    await remote(db.url, plant);
    await db.stop();
  }, HOOK_TIMEOUT_MS);

  afterAll(() => {
    for (const server of servers) server.kill();
    if (root) rmSync(root, { recursive: true, force: true });
  });

  /** `use`, over a copy of the older release's database (or an empty one) and the app of this release. */
  async function onCopy(
    name: string,
    use: (os: (...args: string[]) => Promise<Run>, url: string, dir: string) => Promise<void>,
    opts: { now?: boolean; empty?: boolean; before?: string[] } = {},
  ): Promise<void> {
    const dir = project(name, opts.now ?? true);
    if (!opts.empty) cpSync(join(root, 'template', 'sqld'), join(dir, 'sqld'), { recursive: true });
    const db = await serveDb(join(dir, 'sqld'));
    try {
      if (opts.before) await remote(db.url, async (exec) => { for (const sql of opts.before!) await exec(sql); });
      await use((...args) => node([CLI, ...args.map((a) => a.replace('@DIR@', dir)), '--database-url', db.url], dir, childEnv(dir)), db.url, dir);
    } finally {
      await db.stop();
    }
  }

  it.concurrent.each(WRITES)('$name: the dry run writes nothing, and counts what the write mode writes', async ({ name, dry, write, counted, expected, rows, before }) => {
    await onCopy(name, async (os, url) => {
      const was = await dump(url);
      const preview = await os(...dry, '--json');
      expect(await dump(url)).toEqual(was);
      expect(counted(doc(preview)), told(preview)).toEqual(expected);
      expect(preview.stderr).toMatch(/This dry run writes nothing\. --(apply|delete) first creates .*pc_note.* pc_thing\.phone/);

      const written = await os(...dry, ...write, '--json');
      expect(written.code, told(written)).toBe(0);
      expect(counted(doc(written)), told(written)).toEqual(expected);
      const moved = changedTables(was, await dump(url));
      // What the dry run named, and no other table of the app.
      expect(moved.schema.filter((t) => !/^\+sys_(connector|flow_credential|sync)/.test(t))).toEqual(['+pc_note', 'pc_thing']);
      expect(moved.rows).toEqual(expect.arrayContaining([...rows, 'pc_thing']));
    }, before ? { before } : {});
  }, HOOK_TIMEOUT_MS);

  it.concurrent('nothing is missing: the write mode changes its own rows and no table', async () => {
    await onCopy('whole', async (os, url) => {
      const was = await dump(url);
      const preview = await os('migrate', 'list-preferences', '--json');
      expect(preview.stderr).not.toContain('first creates');
      const written = await os('migrate', 'list-preferences', ...APPLY, '--export', '@DIR@/preferences.json', '--json');
      expect(written.code, told(written)).toBe(0);
      expect(changedTables(was, await dump(url))).toEqual({ schema: [], rows: ['sys_user_preference'] });
    }, { now: false });
  }, HOOK_TIMEOUT_MS);

  it.concurrent.each([
    { command: 'comment-parent-pair', counted: 'stamped', named: 'sys_comment.object_name', drop: ['DROP INDEX idx_sys_comment_object_name_record_id', 'ALTER TABLE sys_comment DROP COLUMN object_name', 'ALTER TABLE sys_comment DROP COLUMN record_id'] },
    { command: 'comment-participants', counted: 'changed', named: 'sys_comment.participants', drop: ['ALTER TABLE sys_comment DROP COLUMN participants'] },
    { command: 'activity-changed-fields', counted: 'stamped', named: 'sys_activity.changed_fields', drop: ['ALTER TABLE sys_activity DROP COLUMN changed_fields', 'ALTER TABLE sys_activity DROP COLUMN milestone_key'] },
    { command: 'comment-reactions', counted: 'converted', named: 'sys_comment_reaction', drop: ['DROP TABLE sys_comment_reaction'] },
  ])('$command: a column or table it reads is missing, and the dry run still counts what --apply writes', async ({ command, counted, named, drop }) => {
    await onCopy(`missing ${command}`, async (os, url) => {
      const was = await dump(url);
      const preview = await os('migrate', command, '--json');
      expect(await dump(url)).toEqual(was);
      expect(doc(preview), told(preview)).toMatchObject({ apply: false, report: { [counted]: 1 } });
      expect(preview.code, told(preview)).toBe(0);
      expect(preview.stderr).toContain(named);
      const written = await os('migrate', command, ...APPLY, '--json');
      expect(doc(written), told(written)).toMatchObject({ apply: true, report: { [counted]: 1 } });
      expect(written.code).toBe(0);
    }, { before: drop });
  }, HOOK_TIMEOUT_MS);

  it.concurrent.each([
    { name: 'recorded-by', dry: ['migrate', 'recorded-by'], write: APPLY, flag: '--apply', found: { pending: 2 } },
    { name: 'resume', dry: ['migrate', 'resume'], write: ['--run', 'run-1', '--yes'], flag: '--run', found: { count: 1, interrupted: [{ runId: 'run-1', resumable: false }] } },
  ])('$name: the dry run says that the write mode is refused, and it is, before anything is created', async ({ name, dry, write, flag, found }) => {
    await onCopy(name, async (os, url) => {
      const was = await dump(url);
      const preview = await os(...dry, '--json');
      expect(doc(preview), told(preview)).toMatchObject(found);
      expect(preview.stderr).toContain(`${flag} is refused on this database`);
      const refused = await os(...dry, ...write, '--json');
      expect(doc(refused).error, told(refused)).toMatch(new RegExp(`^Nothing was changed\\. ${flag} is refused`));
      expect(refused.code).toBe(1);
      expect(await dump(url)).toEqual(was);
      if (name !== 'recorded-by') return;
      // The statement it gives instead does what --apply does elsewhere.
      await remote(url, (exec) => exec(/UPDATE .*;/.exec(doc(refused).error)![0]));
      expect(doc(await os(...dry, '--json'))).toMatchObject({ pending: 0 });
    });
  }, HOOK_TIMEOUT_MS);

  it.concurrent.each([
    { name: 'protocol', argv: ['migrate', 'protocol', '--to', '19'], codes: [0], says: 'canSwitch' },
    { name: 'protocol --apply', argv: ['migrate', 'protocol', '--to', '19', ...APPLY], codes: [0, 1], says: 'canSwitch' },
    { name: 'multi-value-columns', argv: ['migrate', 'multi-value-columns'], codes: [0], says: 'targets' },
    { name: 'multi-value-columns --apply', argv: ['migrate', 'multi-value-columns', ...APPLY], codes: [0], says: 'targets' },
    { name: 'stored-forms', argv: ['migrate', 'stored-forms'], codes: [0], says: 'forms' },
    { name: 'record-depth', argv: ['migrate', 'record-depth'], codes: [0], says: 'people' },
    { name: 'stored-references', argv: ['migrate', 'stored-references'], codes: [0], says: 'stored' },
    { name: 'duplicates', argv: ['migrate', 'duplicates'], codes: [0], says: 'duplicates' },
    { name: 'account-issuer', argv: ['migrate', 'account-issuer'], codes: [0], says: 'collisions' },
    { name: 'storage orphans', argv: ['storage', 'orphans'], codes: [0], says: 'filesScanned' },
    { name: 'plugin trust list', argv: ['plugin', 'trust', 'list'], codes: [0], says: 'keys' },
    { name: 'unmapped-columns', argv: ['migrate', 'unmapped-columns', '--object', 'sys_comment'], codes: [0], says: 'columns' },
  ])('$name: answers, and changes no table', async ({ name, argv, codes, says }) => {
    await onCopy(name, async (os, url) => {
      const was = await dump(url);
      const r = await os(...argv, ...(name === 'duplicates' ? [] : ['--json']));
      expect(doc(r), told(r)).toHaveProperty(says);
      expect(codes, told(r)).toContain(r.code);
      expect(changedTables(was, await dump(url))).toEqual({ schema: [], rows: name === 'protocol --apply' ? expect.any(Array) : [] });
    });
  }, HOOK_TIMEOUT_MS);

  it.concurrent('an empty database: the dry run reads no rows, and --apply makes it one this release created', async () => {
    await onCopy('empty', async (os, url) => {
      const preview = await os('migrate', 'comment-parent-pair', '--json');
      expect(doc(preview), told(preview)).toMatchObject({ report: { scanned: 0, failures: 0 } });
      expect(preview.stderr).toContain('read as no rows: sys_comment');
      expect((await dump(url))['#catalog']).toEqual([]);
      const written = await os('migrate', 'comment-parent-pair', ...APPLY, '--json');
      expect(written.code, told(written)).toBe(0);
      const after = await dump(url);
      expect(Object.keys(after)).toEqual(expect.arrayContaining(['sys_comment', 'pc_note', 'sys_metadata']));
      expect(after.sys_migration!.map((r) => r.id)).toEqual(expect.arrayContaining([ORGANIZATION_OWNERSHIP_MIGRATION_ID, FORM_TYPE_SWITCH_MIGRATION_ID]));
    }, { empty: true });
  }, HOOK_TIMEOUT_MS);

  it.concurrent('a database that lacks a part keeps its birth record as it is', async () => {
    await onCopy('partial', async (os, url) => {
      const was = await dump(url);
      const written = await os('migrate', 'comment-parent-pair', ...APPLY, '--json');
      expect(written.code, told(written)).toBe(0);
      expect((await dump(url)).sys_migration).toEqual(was.sys_migration);
    }, { before: [`DELETE FROM sys_migration WHERE id = '${ORGANIZATION_OWNERSHIP_MIGRATION_ID}'`] });
  }, HOOK_TIMEOUT_MS);
});
