// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 120 — spawns the real producer once per single-cause fixture: a sealing pass in one child, then the built CLI ten times; no CI reading yet, 24 s here on an idle machine, and the sibling sealed-rewrites files read 135 s and 139 s in CI

/**
 * [#46314] `os migrate owning-companies` over sealed objects of the app
 * (`lifecycle.seal`, ADR-0154 D7).
 *
 * A child seals the rows with plugin-audit's own sealer; then the app's current
 * metadata is put in place and the real command runs over the file. Pinned:
 *
 *   1. a row whose company was sealed empty, in clear, is refused: left as it
 *      is, counted and named, exit 1, and the dry run says the same. Red before:
 *      exit 0, and `os audit verify` read the row `modified`;
 *   2. a row sealed before the column existed, and one no checkpoint lists yet,
 *      get their company and still verify;
 *   3. where the company changes a computed value that is sealed, the row is
 *      amended first, and reads `redacted`;
 *   4. what is made from a refused row takes the company that row belongs to;
 *   5. a run that would write no sealed row takes the path it took before.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

// Paid at collection, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/runtime';

const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** The shipped entry: the commands compiled in `dist/`. */
const CLI = join(CLI_ROOT, 'bin', 'run.js');
const BUILT_COMMAND = join(CLI_ROOT, 'dist', 'commands', 'migrate', 'owning-companies.js');
const HOOK_TIMEOUT_MS = 300_000;
const RUN_BUDGET_MS = 120_000;
const APPLY = ['--apply', '--yes', '--sealer-stopped'];

const text = (o = {}) => ({ type: 'text', ...o });
const number = (o = {}) => ({ type: 'number', ...o });
const order = { type: 'lookup', reference: 'oc_order' };
const fromOrder = { owningCompany: { inheritFrom: ['order'] } };
const sealed = (name: string, valueFields: string[], more: Record<string, unknown>) => ({
  name,
  label: name,
  ...more,
  fields: { id: text(), created_at: { type: 'datetime' }, note: text(), order, ...(more.fields as object) },
  lifecycle: { class: 'audit', retention: { maxAge: '30d' }, seal: { valueFields, chainField: 'organization_id' } },
});

/** The app as it is now, or as it was when its rows were sealed: two objects had no company column then. */
function app(now: boolean) {
  const later = now ? fromOrder : { ownership: 'org' };
  return {
    manifest: { id: 'com.example.oc', name: 'oc', version: '1.0.0', type: 'app', namespace: 'oc' },
    objects: [
      { name: 'oc_order', label: 'Order', fields: { title: text() } },
      sealed('oc_log', ['note'], fromOrder),
      sealed('oc_old', ['note'], later),
      sealed('oc_mark', ['south'], { ...later, fields: {
        south: number(now ? { expression: { dialect: 'cel', source: 'record.owning_company_id == "south" ? 1 : 0' } } : {}) } }),
      // Made from a sealed row, so it asks that one for its company.
      { name: 'oc_line', label: 'Line', owningCompany: { inheritFrom: ['log'] }, fields: { log: { type: 'lookup', reference: 'oc_log' } } },
    ],
  };
}

const SEAL_CHILD = `
const rt = await import('@objectstack/runtime');
const { PlatformObjectsPlugin } = await import('@objectstack/platform-objects/plugin');
const { AuditPlugin } = await import('@objectstack/plugin-audit');
const { LocalCryptoProvider, SettingsServicePlugin } = await import('@objectstack/service-settings');
const stack = await rt.createStandaloneStack({ projectRoot: process.env.FIXTURE_PROJECT, databaseUrl: 'file:' + process.env.FIXTURE_DB, skipSeedData: true });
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
const engine = kernel.getService('objectql');
const H = 3600000;
const at = new Date(Math.floor(Date.now() / H) * H - 3 * H + 60000).toISOString();
const put = (object, row) => engine.getDriverForObject(object).knex(object).insert({ organization_id: 'org_a', created_at: at, updated_at: at, ...row });
await put('oc_order', { id: 'o1', title: 'south', owner_id: 'chen' });
await put('oc_log', { id: 'clear', note: 'kept', order: 'o1' });
await put('oc_old', { id: 'r1', note: 'kept', order: 'o1' });
await put('oc_mark', { id: 'r1', south: 0, order: 'o1' });
await put('oc_line', { id: 'l1', log: 'clear', owner_id: 'zhang' });
const checkpoints = await audit.sealer.runPass();
const fresh = new Date().toISOString();
await put('oc_log', { id: 'fresh', note: 'kept', order: 'o1', created_at: fresh, updated_at: fresh });
await kernel.shutdown();
process.stderr.write('[fixture] sealed ' + JSON.stringify({ checkpoints }) + '\\n');
process.exit(0);
`;

let dir: string;
let base: string;
let db: string;

function childEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(TEST|VITEST.*|NODE_PATH|NODE_ENV|OS_.*|DATABASE_URL|TURSO_DATABASE_URL|.*AUTH_SECRET)$/.test(key)) continue;
    env[key] = value;
  }
  return {
    ...env,
    OS_SECRET_KEY: '4631'.repeat(16),
    // The business units come with the auth and sharing services.
    OS_AUTH_SECRET: 'owning-companies-sealed-'.padEnd(40, 'x'),
    OS_TELEMETRY_DB: '0',
    OS_HOME: join(dir, 'home'),
    OS_ARTIFACT_PATH: join(dir, 'dist', 'objectstack.json'),
    NO_COLOR: '1',
    ...overrides,
  };
}

/** An installed app names its file inside the data directory, relative to the project. */
const STORE = join('.objectstack', 'data', 'store.db');

/**
 * Two apps installed on the deployment, under a home of their own. The first keeps
 * its notes (by `defaultDatasource`) and its logs (by name) in a datasource only it
 * declares. The second keeps its memos, made from those notes, in the primary.
 */
function installApps(primary: string): string {
  const home = join(dir, 'home-installed');
  const store = join(dir, STORE);
  mkdirSync(dirname(store), { recursive: true });
  mkdirSync(join(home, 'installed-packages'), { recursive: true });
  const install = (id: string, namespace: string, more: object): void =>
    writeFileSync(join(home, 'installed-packages', `${id}.json`), JSON.stringify({
      packageId: id, versionId: '1.0.0', manifestId: id, version: '1.0.0',
      installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin', withSampleData: false,
      manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace, ...more },
    }));
  install('com.example.inst', 'inst', {
    defaultDatasource: 'inst_store',
    datasources: [{ name: 'inst_store', driver: 'sqlite', schemaMode: 'managed', config: { filename: STORE }, autoConnect: true }],
    objects: [
      { name: 'inst_note', label: 'Note', fields: { title: text() } },
      { name: 'inst_log', label: 'Log', datasource: 'inst_store', fields: { title: text() } },
    ],
  });
  install('com.example.memo', 'memo', {
    objects: [{ name: 'memo_item', label: 'Memo', owningCompany: { inheritFrom: ['note'] }, fields: { note: { type: 'lookup', reference: 'inst_note' } } }],
  });
  const columns = 'id TEXT PRIMARY KEY, organization_id TEXT, owner_id TEXT';
  query(store, (one) => one.exec(`CREATE TABLE inst_note (${columns}); INSERT INTO inst_note VALUES ('n1', 'org_a', 'zhang');
    CREATE TABLE inst_log (${columns}); INSERT INTO inst_log VALUES ('g1', 'org_a', 'zhang')`));
  query(primary, (one) => one.exec(`CREATE TABLE memo_item (${columns}, note TEXT); INSERT INTO memo_item VALUES ('m1', 'org_a', 'chen', 'n1')`));
  return home;
}

interface Run { code: number | null; stdout: string; stderr: string }

function cli(...args: string[]): Promise<Run> {
  return cliAt(join(dir, 'home'), ...args);
}
function cliAt(home: string, ...args: string[]): Promise<Run> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: dir, env: childEnv({ OS_HOME: home }), stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += String(c); });
    child.stderr.on('data', (c) => { stderr += String(c); });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error(`os ${args.join(' ')} did not finish within ${RUN_BUDGET_MS}ms`));
    }, RUN_BUDGET_MS);
    child.on('error', (err) => { clearTimeout(timer); fail(err); });
    child.on('close', (code) => { clearTimeout(timer); done({ code, stdout, stderr }); });
  });
}

const migrate = (file: string, ...args: string[]): Promise<Run> =>
  cli('migrate', 'owning-companies', '--database-url', `file:${file}`, ...args);

const doc = (r: Run): any => {
  try {
    return JSON.parse(r.stdout);
  } catch {
    throw new Error(`no JSON document (exit ${r.code})\n${r.stdout.slice(0, 2000)}\n${r.stderr.slice(-2000)}`);
  }
};

function query<T>(file: string, ask: (store: InstanceType<typeof Database>) => T): T {
  const store = new Database(file);
  try {
    return ask(store);
  } finally {
    store.close();
  }
}
const rowOf = (file: string, object: string, id: string): any =>
  query(file, (store) => store.prepare(`SELECT * FROM ${object} WHERE id = ?`).get(id));

const runs = {} as Record<'dry' | 'dryText' | 'unlocked' | 'applied' | 'again' | 'verified' | 'open' | 'before' | 'added', Run>;

beforeAll(async () => {
  if (!existsSync(BUILT_COMMAND)) {
    throw new Error(`packages/cli is not built: ${BUILT_COMMAND} does not exist. Run: pnpm exec turbo run build --filter=@objectstack/cli`);
  }
  dir = mkdtempSync(join(tmpdir(), 'os-sealed-companies-'));
  mkdirSync(join(dir, 'dist'));
  const artifact = join(dir, 'dist', 'objectstack.json');
  base = join(dir, 'base.db');
  db = join(dir, 'app.db');

  writeFileSync(artifact, JSON.stringify(app(false)));
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', SEAL_CHILD], {
    cwd: CLI_ROOT, env: childEnv({ FIXTURE_PROJECT: dir, FIXTURE_DB: base }), encoding: 'utf8', timeout: RUN_BUDGET_MS,
  });
  expect(String(child.stderr).slice(-3000)).toContain('[fixture] sealed {"checkpoints":3}');
  writeFileSync(artifact, JSON.stringify(app(true)));
  // With no company there it fills nothing, and brings the tables up to date, as every --apply does first.
  const synced = await migrate(base, '--apply', '--yes', '--json');
  expect(synced.code, synced.stdout + synced.stderr).toBe(0);
  query(base, (store) => {
    const put = (table: string, row: Record<string, string | null>) => store
      .prepare(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
    put('sys_organization', { id: 'org_a', name: 'Group', slug: 'group' });
    for (const [id, parent] of [['group', null], ['east', 'group'], ['south', 'group']] as const) {
      put('sys_business_unit', { id, name: id.toUpperCase(), kind: 'company', parent_business_unit_id: parent, organization_id: 'org_a' });
    }
    for (const [id, unit] of [['zhang', 'east'], ['chen', 'south']] as const) {
      put('sys_user', { id, name: id, email: `${id}@example.com`, primary_business_unit_id: unit });
    }
  });
  copyFileSync(base, db);
  const open = join(dir, 'open.db');
  copyFileSync(base, open);
  query(open, (store) => { for (const table of ['oc_log', 'oc_old', 'oc_mark']) store.exec(`DELETE FROM ${table}`); });
  // As an upgrade finds it: the companies are there, and one sealed table has yet to get the column.
  const late = join(dir, 'late.db');
  copyFileSync(base, late);
  query(late, (store) => {
    const indexes = store.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'oc_old' AND sql LIKE '%owning_company_id%'").all() as { name: string }[];
    for (const { name } of indexes) store.exec(`DROP INDEX "${name}"`);
    store.exec('ALTER TABLE oc_old DROP COLUMN owning_company_id');
  });

  const installed = installApps(late);

  // The dry runs write nothing, so they read one file together; the others have a file each.
  const onLate = (...args: string[]) => cliAt(installed, 'migrate', 'owning-companies', '--database-url', `file:${late}`, ...args, '--json');
  [runs.dry, runs.dryText, runs.open, [runs.before, runs.added]] = await Promise.all([
    migrate(base, '--json'), migrate(base), migrate(open, '--apply', '--yes', '--json'), onLate().then(async (before): Promise<[Run, Run]> => [before, await onLate(...APPLY)]),
  ]);
  runs.unlocked = await migrate(db, '--apply', '--yes', '--json');
  runs.applied = await migrate(db, ...APPLY, '--json');
  runs.verified = await cli('audit', 'verify', '--database-url', `file:${db}`, '--json');
  runs.again = await migrate(db, ...APPLY, '--json');
}, HOOK_TIMEOUT_MS);

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const REFUSED = [{ object: 'oc_log', recordId: 'clear', fields: ['owning_company_id'], error: expect.stringContaining("column 'owning_company_id' is sealed in clear") }];
/** Per object: the counts of one organization. */
const tallies = (r: Run) => Object.fromEntries(doc(r).report.organizations.flatMap((o: any) => o.objects)
  .map((o: any) => [o.object, [o.empty, o.decided, o.written, o.failed]]));

describe('os migrate owning-companies on a sealed object', () => {
  it('the dry run says which sealed rows would be amended and which refused, exit 1, and writes nothing', () => {
    expect(doc(runs.dry).report, runs.dry.stdout + runs.dry.stderr).toMatchObject({
      applied: false, empty: 6, decided: 6, written: 0, failures: [], sealed: { amended: 1, refused: REFUSED, signing: { signer: 'local' } },
    });
    expect(runs.dry.code).toBe(1);
    expect(runs.dryText.stdout + runs.dryText.stderr).toContain('Sealed row oc_log clear (owning_company_id) would not be rewritten');
    expect(runs.dryText.code).toBe(1);
    expect(rowOf(base, 'oc_order', 'o1').owning_company_id).toBeNull();
  });

  it('--apply without --sealer-stopped is refused on SQLite before any row is written, exit 1', () => {
    expect(doc(runs.unlocked).error).toContain('--sealer-stopped');
    expect(runs.unlocked.code).toBe(1);
  });

  it('--apply leaves a row whose company was sealed empty as it is, counted and named, exit 1', () => {
    expect(doc(runs.applied).report, runs.applied.stdout + runs.applied.stderr).toMatchObject({
      applied: true, empty: 6, decided: 6, written: 5, failures: [], sealed: { amended: 1, refused: REFUSED },
    });
    expect(tallies(runs.applied)).toEqual({
      oc_order: [1, 1, 1, 0], oc_log: [2, 2, 1, 0], oc_old: [1, 1, 1, 0], oc_mark: [1, 1, 1, 0], oc_line: [1, 1, 1, 0],
    });
    expect(runs.applied.code).toBe(1);
    expect(rowOf(db, 'oc_log', 'clear')).toEqual(rowOf(base, 'oc_log', 'clear'));
  });

  it('the other rows get their company and keep their updated_at; what is made from the refused row takes its company', () => {
    for (const [object, id, more] of [
      ['oc_order', 'o1', {}], ['oc_log', 'fresh', {}], ['oc_old', 'r1', {}], ['oc_mark', 'r1', { south: 1 }], ['oc_line', 'l1', {}],
    ] as const) {
      expect(rowOf(db, object, id), `${object} ${id}`).toEqual({ ...rowOf(base, object, id), owning_company_id: 'south', ...more });
    }
  });

  it('os audit verify reads the amended row redacted, and no row modified', () => {
    expect(doc(runs.verified).report.rows.map((row: any) => `${row.object} ${row.verdict}`)).toEqual(['oc_mark redacted']);
  });

  it('a second run finds the refused row alone, exit 1', () => {
    expect(doc(runs.again).report).toMatchObject({ empty: 1, written: 0, failures: [], sealed: { amended: 0, refused: REFUSED } });
    expect(runs.again.code).toBe(1);
  });

  it('--apply that adds the company column to a sealed table itself fills its rows in the same run', () => {
    expect(doc(runs.added).report, runs.added.stdout + runs.added.stderr).toMatchObject({ empty: 9, written: 8, failures: [], sealed: { refused: REFUSED } });
    expect(tallies(runs.added).oc_old).toEqual([1, 1, 1, 0]);
  });

  it('the dry run before it decides the same, over a table without the column', () => {
    expect(doc(runs.before).report, runs.before.stdout + runs.before.stderr).toMatchObject({ empty: 9, decided: 9, written: 0, failures: [], sealed: { amended: 1, refused: REFUSED } });
    expect(runs.before.code).toBe(1);
  });

  it('beside a sealed record, an installed app\'s records are filled in the datasource only that app declares, bound by default or by name, and give their company on', () => {
    const { inst_note: note, inst_log: log, memo_item: memo } = tallies(runs.added);
    expect({ note, log, memo }).toEqual({ note: [1, 1, 1, 0], log: [1, 1, 1, 0], memo: [1, 1, 1, 0] });
    // Its owner is of another company than the note it was made from.
    expect([rowOf(join(dir, STORE), 'inst_note', 'n1'), rowOf(join(dir, 'late.db'), 'memo_item', 'm1')].map((row) => row.owning_company_id)).toEqual(['east', 'east']);
  });

  it('with no sealed row to write, the run needs no flag and its report says nothing of seals, exit 0', () => {
    expect(doc(runs.open).report).toMatchObject({ empty: 2, written: 2, failures: [] });
    expect(doc(runs.open).report).not.toHaveProperty('sealed');
    expect(runs.open.code).toBe(0);
  });
});
