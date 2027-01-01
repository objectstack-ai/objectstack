// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 180 — with a sqld binary: a sealing pass in one child, then the built CLI twenty times, 120 s here on a shared machine; CI has no sqld and skips it

/**
 * [#47324] The runs that rewrite sealed rows (`lifecycle.seal`, ADR-0154 D7)
 * and the check of those seals, on a Turso REMOTE database: a real `sqld`
 * reached as `libsql://127.0.0.1:<port>?tls=0`.
 *
 * Before, `sealedRewriteBoot(false)` asked for a deferral that transport
 * refuses, so a dry run over a sealed record, the dry run of the four
 * `os migrate audit-*` commands and `os audit verify` ended at their boot
 * (`Deferred schema DDL is not supported by the Turso REMOTE transport`) while
 * `--apply` wrote. What holds now, read back through a libSQL connection of
 * the test's own:
 *
 *  - each dry run leaves every table and every row as it was;
 *  - what it counts is what `--apply` then writes, the signed amendments included;
 *  - an `--apply` the seal lock refuses has written nothing: its sentence says so;
 *  - a table the database lacks is read as no rows, as on a local one;
 *  - `os audit verify` answers, and reads each amended row `redacted`.
 *
 * It needs a `sqld` binary, so it is skipped unless `OS_TEST_SQLD_BIN` names
 * one (`organization-ownership.remote-face.integration.test.ts` says how to get
 * one). CI has none: there `sealed-rewrites.remote-posture.test.ts` pins the
 * posture without a database.
 *
 *     OS_TEST_SQLD_BIN=/path/to/sqld pnpm --filter @objectstack/cli exec \
 *       vitest run --project integration src/commands/migrate/sealed-rewrites.remote-face.integration.test.ts
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TursoDriver } from '@objectstack/driver-turso';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';

// Paid at module load, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/runtime';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/service-storage';
import '@objectstack/spec/migrations';

const SQLD = process.env.OS_TEST_SQLD_BIN;
const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** The shipped entry: the commands compiled in `dist/`. */
const CLI = join(CLI_ROOT, 'bin', 'run.js');
const HOOK_TIMEOUT_MS = 300_000;
const RUN_BUDGET_MS = 120_000;
const APPLY = ['--apply', '--yes', '--sealer-stopped'];
/** What the audit writer of an older release copied into the ledger. */
const LEFT = 'left-in-the-ledger-47324';

const text = (o = {}) => ({ type: 'text', ...o });
const order = { type: 'lookup', reference: 'rs_order' };
const fromOrder = { owningCompany: { inheritFrom: ['order'] } };
const sealed = (name: string, valueFields: string[], more: Record<string, unknown>) => ({
  name,
  label: name,
  ...more,
  fields: { id: text(), created_at: { type: 'datetime' }, note: text(), order, ...(more.fields as object) },
  lifecycle: { class: 'audit', retention: { maxAge: '30d' }, seal: { valueFields, chainField: 'organization_id' } },
});

/** The app as it is now, or as it was when its rows were sealed: one object had no company column then. */
function app(now: boolean) {
  const later = now ? fromOrder : { ownership: 'org' };
  return {
    manifest: { id: 'com.example.os47324', name: 'os47324', version: '1.0.0', type: 'app', namespace: 'rs' },
    objects: [
      { name: 'rs_order', label: 'Order', fields: { title: text() } },
      sealed('rs_log', ['note'], fromOrder),
      sealed('rs_mark', ['south'], { ...later, fields: {
        south: { type: 'number', ...(now ? { expression: { dialect: 'cel', source: 'record.owning_company_id == "south" ? 1 : 0' } } : {}) } } }),
      sealed('rs_form', ['remark'], { ownership: 'org', fields: { remark: { type: 'select', options: [{ label: 'Done', value: 'done' }] } } }),
    ],
  };
}

/** Serves the schema, stores the rows, seals them, and adds the ones no checkpoint lists yet. */
const SEAL_CHILD = `
const rt = await import('@objectstack/runtime');
const { PlatformObjectsPlugin } = await import('@objectstack/platform-objects/plugin');
const { AuditPlugin } = await import('@objectstack/plugin-audit');
const { LocalCryptoProvider, SettingsServicePlugin } = await import('@objectstack/service-settings');
const stack = await rt.createStandaloneStack({ projectRoot: process.env.FIXTURE_PROJECT, databaseUrl: process.env.FIXTURE_URL, skipSeedData: true });
const runtime = new rt.Runtime({ cluster: false });
const kernel = runtime.getKernel();
const crypto = () => new LocalCryptoProvider({ mode: 'production', env: { ...process.env, OS_CRYPTO_AUTOKEY: undefined } });
for (const plugin of stack.plugins) await kernel.use(plugin);
await kernel.use(new PlatformObjectsPlugin());
await kernel.use(new SettingsServicePlugin({ cryptoProvider: crypto() }));
const audit = new AuditPlugin({ cryptoProvider: crypto() });
await kernel.use(audit);
await runtime.start();
await audit.sealer.stop(); // the pass runs here, not on the loop's clock
const driver = kernel.getService('objectql').getDriverForObject('sys_audit_log');
const H = 3600000;
const at = new Date(Math.floor(Date.now() / H) * H - 3 * H + 60000).toISOString();
const put = (object, row) => {
  const full = { created_at: at, updated_at: at, ...(object.startsWith('rs_') ? { organization_id: 'org_a' } : {}), ...row };
  const names = Object.keys(full);
  return driver.execute('INSERT INTO "' + object + '" (' + names.map((n) => '"' + n + '"').join(', ') + ') VALUES (' + names.map(() => '?').join(', ') + ')', Object.values(full));
};
const copies = (suffix, more) => [
  ['sys_secret', { ciphertext: process.env.LEFT }], ['sys_email', { subject: 'kept', body_text: process.env.LEFT, body_html: process.env.LEFT }],
  ['sys_approval_request', { payload_json: process.env.LEFT }],
  ['sys_metadata', { type: 'datasource', name: 'erp', metadata: JSON.stringify({ name: 'erp', driver: 'postgres', config: { password: process.env.LEFT } }) }],
].map(([object, body], i) => put('sys_audit_log', { id: 'aud_' + i + suffix, object_name: object, record_id: 'x' + i, action: 'create', new_value: JSON.stringify({ id: 'x' + i, ...body }), ...more }));
  await put('rs_order', { id: 'o1', title: 'south', owner_id: 'chen' });
  await put('rs_log', { id: 'clear', note: 'kept', order: 'o1' });
  await put('rs_mark', { id: 'r1', south: 0, order: 'o1' });
  await put('rs_form', { id: 'f1', remark: '' });
  await Promise.all(copies('', {}));
  const checkpoints = await audit.sealer.runPass();
  const fresh = new Date().toISOString();
  await put('rs_log', { id: 'fresh', note: 'kept', order: 'o1', created_at: fresh, updated_at: fresh });
  await Promise.all(copies('_fresh', { created_at: fresh, updated_at: fresh }));
await kernel.shutdown();
process.stderr.write('[fixture] ' + JSON.stringify({ checkpoints }) + '\\n');
process.exit(0);
`;

type Rows = Array<Record<string, unknown>>;
interface Run { code: number | null; stdout: string; stderr: string }

let dir: string;
let server: ChildProcess | undefined;
let url: string;

const freePort = (): Promise<number> =>
  new Promise((done, fail) => {
    const probe = createServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });

/** A connection of this test's own, never one a command booted. */
async function remote<T>(use: (exec: (sql: string, args?: unknown[]) => Promise<Rows>) => Promise<T>): Promise<T> {
  const driver = new TursoDriver({ url });
  await driver.connect();
  try {
    return await use(async (sql, args = []) => (await driver.execute(sql, args)) as Rows);
  } finally {
    await driver.disconnect();
  }
}

/** Every catalog row and every table's rows. */
const dump = (): Promise<Record<string, Rows>> => remote(async (exec) => {
  const catalog = await exec('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name');
  const out: Record<string, Rows> = { '#catalog': catalog };
  for (const { type, name } of catalog) {
    if (type === 'table' && !String(name).startsWith('sqlite_')) out[String(name)] = await exec(`SELECT * FROM "${String(name)}" ORDER BY rowid`);
  }
  return out;
});

function childEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(TEST|VITEST.*|NODE_PATH|NODE_ENV|OS_.*|DATABASE_URL|TURSO_.*|.*AUTH_SECRET)$/.test(key)) continue;
    env[key] = value;
  }
  return {
    ...env,
    OS_SECRET_KEY: '4732'.repeat(16),
    // The business units come with the auth and sharing services.
    OS_AUTH_SECRET: 'sealed-rewrites-remote-'.padEnd(40, 'x'),
    OS_TELEMETRY_DB: '0',
    OS_HOME: join(dir, 'home'),
    OS_ARTIFACT_PATH: join(dir, 'dist', 'objectstack.json'),
    NO_COLOR: '1',
    ...overrides,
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

const os = (...args: string[]): Promise<Run> => node([CLI, ...args, '--database-url', url], dir, childEnv());
const doc = (r: Run): any => {
  try {
    return JSON.parse(r.stdout);
  } catch {
    throw new Error(`no JSON document (exit ${r.code})\n${r.stdout.slice(0, 2000)}\n${r.stderr.slice(-2000)}`);
  }
};
const told = (r: Run): string => r.stdout.slice(0, 3000) + r.stderr.slice(-3000);

beforeAll(async () => {
  if (!SQLD) return;
  if (!existsSync(join(CLI_ROOT, 'dist', 'commands', 'migrate', 'owning-companies.js'))) {
    throw new Error('packages/cli is not built. Run: pnpm exec turbo run build --filter=@objectstack/cli');
  }
  dir = mkdtempSync(join(tmpdir(), 'os-47324-remote-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  const artifact = join(dir, 'dist', 'objectstack.json');
  const port = await freePort();
  server = spawn(SQLD, ['-d', join(dir, 'sqld'), '--http-listen-addr', `127.0.0.1:${port}`], { stdio: 'ignore' });
  for (let i = 0; i < 300; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  url = `libsql://127.0.0.1:${port}?tls=0`;

  writeFileSync(artifact, JSON.stringify(app(false)));
  const seeded = await node(['--input-type=module', '-e', SEAL_CHILD], CLI_ROOT, childEnv({ FIXTURE_PROJECT: dir, FIXTURE_URL: url, LEFT }));
  expect(seeded.stderr.slice(-3000)).toContain('[fixture] {"checkpoints":4}');
  // The new release, and the syncing boot its own server makes: the company column, and the tables it reads companies from.
  writeFileSync(artifact, JSON.stringify(app(true)));
  const own = { ...process.env };
  try {
    for (const key of Object.keys(process.env)) if (/^(OS_|DATABASE_URL|TURSO_)/.test(key)) delete process.env[key];
    for (const [key, value] of Object.entries(childEnv())) if (key.startsWith('OS_')) process.env[key] = value;
    const served = await bootSchemaStack({
      jsonOutput: false, databaseUrl: url, projectRoot: dir, composeHostStack: true, composeServedPlatform: true, hydrateMetadata: false,
      extraPlugins: await buildDataMigrationPlugins({ settings: true, audit: true }),
    });
    await served.shutdown();
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in own)) delete process.env[key];
    Object.assign(process.env, own);
  }
  await remote(async (exec) => {
    const insert = (table: string, row: Record<string, unknown>) => exec(
      `INSERT INTO "${table}" (${Object.keys(row).map((k) => `"${k}"`).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row));
    await insert('sys_organization', { id: 'org_a', name: 'Group', slug: 'group' });
    for (const [id, parent] of [['group', null], ['south', 'group']] as const) {
      await insert('sys_business_unit', { id, name: id.toUpperCase(), kind: 'company', parent_business_unit_id: parent, organization_id: 'org_a' });
    }
    await insert('sys_user', { id: 'chen', name: 'chen', email: 'chen@example.com', primary_business_unit_id: 'south' });
    // The same instant, not in the canonical spelling: a remote schema sync rewrites it in place.
    await exec("UPDATE rs_mark SET updated_at = replace(substr(updated_at, 1, 19), 'T', ' ')");
  });
}, HOOK_TIMEOUT_MS);

afterAll(() => {
  server?.kill();
  if (SQLD && dir) rmSync(dir, { recursive: true, force: true });
});

/** Nothing in the database moved over `act`. */
async function unchanged<T>(act: () => Promise<T>): Promise<T> {
  const before = await dump();
  const result = await act();
  expect(await dump()).toEqual(before);
  return result;
}

/** The ids of `object` whose stored rows differ between two dumps. */
const moved = (object: string, before: Record<string, Rows>, after: Record<string, Rows>): unknown[] =>
  after[object]!.filter((row, i) => JSON.stringify(row) !== JSON.stringify(before[object]![i])).map((row) => row.id);

const LEDGER = [
  { command: 'audit-key-material', ids: ['aud_0', 'aud_0_fresh'] },
  { command: 'audit-mail-bodies', ids: ['aud_1', 'aud_1_fresh'] },
  { command: 'audit-side-copies', ids: ['aud_2', 'aud_2_fresh'] },
  { command: 'audit-metadata-bodies', ids: ['aud_3', 'aud_3_fresh'] },
];

describe.skipIf(!SQLD)('sealed rows on a Turso REMOTE database (sqld)', () => {
  it('os audit verify answers, and writes nothing', async () => {
    const r = await unchanged(() => os('audit', 'verify', '--json'));
    expect(doc(r), told(r)).toMatchObject({ schemaSync: 'skipped', signer: 'local', report: { ok: true, sealed: true } });
    expect(r.code).toBe(0);
    const face = await os('audit', 'verify');
    expect(face.stdout + face.stderr).toContain('Schema sync was SKIPPED');
  }, HOOK_TIMEOUT_MS);

  it('a table the database lacks is read as no rows, as on a local one', async () => {
    await remote((exec) => exec('ALTER TABLE sys_metadata_audit RENAME TO kept_metadata_audit'));
    try {
      const r = await unchanged(() => os('migrate', 'audit-metadata-bodies', '--json'));
      expect(doc(r), told(r)).toMatchObject({ report: { failures: 0, rewritten: 2 } });
      expect(r.stderr).toContain('read as no rows: sys_metadata_audit');
      expect(r.code).toBe(0);
    } finally {
      await remote((exec) => exec('ALTER TABLE kept_metadata_audit RENAME TO sys_metadata_audit'));
    }
  }, HOOK_TIMEOUT_MS);

  it.each([['owning-companies'], ['audit-key-material']])(
    '%s --apply that the seal lock refuses has changed nothing, and says so', async (command) => {
      const r = await unchanged(() => os('migrate', command, '--apply', '--yes', '--json'));
      expect(doc(r), told(r)).toMatchObject({ error: expect.stringMatching(/--sealer-stopped.*changed nothing/), schemaSync: 'skipped' });
      expect(r.code).toBe(1);
    }, HOOK_TIMEOUT_MS);

  it.each(LEDGER)('$command: the dry run writes nothing, and counts what --apply writes', async ({ command, ids }) => {
    const dry = await unchanged(() => os('migrate', command, '--json'));
    expect(doc(dry), told(dry)).toMatchObject({ apply: false, schemaSync: 'skipped', report: { rewritten: ids.length, refused: 0, failures: 0 } });
    expect(dry.code).toBe(0);
    expect(dry.stderr).toContain('This dry run writes nothing. --apply first brings');

    const before = await dump();
    const applied = await os('migrate', command, ...APPLY, '--json');
    expect(doc(applied), told(applied)).toMatchObject({ apply: true, schemaSync: 'skipped' });
    expect(doc(applied).report.byObject).toEqual(doc(dry).report.byObject);
    const after = await dump();
    expect(moved('sys_audit_log', before, after).sort()).toEqual(ids);
    expect(after.sys_audit_amendment!.length - before.sys_audit_amendment!.length).toBe(1);
  }, HOOK_TIMEOUT_MS);

  it('owning-companies: the dry run counts the sealed rows --apply amends and refuses', async () => {
    const dry = await unchanged(() => os('migrate', 'owning-companies', '--json'));
    const refused = [{ object: 'rs_log', recordId: 'clear' }];
    expect(doc(dry), told(dry)).toMatchObject({
      schemaSync: 'skipped', report: { applied: false, empty: 4, decided: 4, written: 0, failures: [], sealed: { amended: 1, refused } },
    });
    expect(dry.code).toBe(1);

    const before = await dump();
    const applied = await os('migrate', 'owning-companies', ...APPLY, '--json');
    expect(doc(applied), told(applied)).toMatchObject({
      report: { applied: true, empty: 4, decided: 4, written: 3, failures: [], sealed: { amended: 1, refused } },
    });
    const after = await dump();
    expect(after.rs_order![0]!.owning_company_id).toBe('south');
    expect(moved('rs_log', before, after)).toEqual(['fresh']);
    expect(after.rs_mark![0]).toMatchObject({ owning_company_id: 'south', south: 1 });
    expect(after.sys_audit_amendment!.length - before.sys_audit_amendment!.length).toBe(1);
  }, HOOK_TIMEOUT_MS);

  it('blank-single-values: the same for a sealed blank', async () => {
    const dry = await unchanged(() => os('migrate', 'blank-single-values', '--json'));
    expect(doc(dry), told(dry)).toMatchObject({ report: { applied: false, blankValues: 1, cleared: 0, sealed: { amended: 1, refused: [] } } });
    expect(dry.code).toBe(0);
    expect(dry.stderr).toContain('This dry run writes nothing. --apply first brings the tables of rs_log, rs_mark, rs_form and of the amendments up to date');
    const applied = await os('migrate', 'blank-single-values', ...APPLY, '--json');
    expect(doc(applied), told(applied)).toMatchObject({ report: { applied: true, blankValues: 1, cleared: 1, sealed: { amended: 1, refused: [] } } });
    expect((await dump()).rs_form![0]!.remark).toBeNull();
  }, HOOK_TIMEOUT_MS);

  // Last: over everything the runs above wrote.
  it('os audit verify reads each amended row redacted, and no row modified', async () => {
    const r = await os('audit', 'verify', '--json');
    expect(doc(r).report.rows.map((row: any) => `${row.object} ${row.row} ${row.verdict}`).sort(), told(r)).toEqual([
      'rs_form f1 redacted', 'rs_mark r1 redacted',
      ...[0, 1, 2, 3].map((i) => `sys_audit_log aud_${i} redacted`),
    ]);
    expect(r.code).toBe(0);
  }, HOOK_TIMEOUT_MS);
});
