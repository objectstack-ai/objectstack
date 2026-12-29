// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44990] The `os migrate` commands over an app INSTALLED on the deployment
 * (its record in the install ledger, not its metadata in the compiled artifact),
 * against a real SQLite database a served deployment left behind.
 *
 * Two states per command. The app is in the ledger: the command answers what it
 * answers when the app is composed. The app is in the ledger and this release
 * does not load it: the command names it and never says there is nothing to do.
 *
 * And one rule of `plan` / `apply`: a leftover column in the installed app's OWN
 * table is listed and kept, whatever the flags; every other entry is as before.
 *
 * While the app is unread, only a write that would lose its data or place
 * something for good is refused: destructive `apply`, `packageless-overlays
 * --apply`, `stored-references bind`, and the protocol switch for the forms the
 * app itself ships, is bound to or may open. A refused run leaves the schema
 * alone too, and `security-catalog-overlays --apply` keeps what may be the app's.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { isExitSignal } from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateApply from './apply.js';
import MigrateOrganizationOwnership from './organization-ownership.js';
import MigratePackagelessOverlays from './packageless-overlays.js';
import MigratePlan from './plan.js';
import MigrateProtocol from './protocol.js';
import MigrateSecurityCatalogOverlays from './security-catalog-overlays.js';
import MigrateStoredForms from './stored-forms.js';
import MigrateStoredReferencesBind from './stored-references/bind.js';
import MigrateStoredReferences from './stored-references/index.js';
import MigrateUnmappedColumns from './unmapped-columns.js';
import { formNamesOfManifest } from '../../utils/unread-installed-forms.js';

// [#10126] Pay the first transform of these dist-resolved workspace deps at
// MODULE LOAD: the commands reach them through dynamic `import()`s inside
// `run()`, which vitest clocks (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/platform-objects/system';
import '@objectstack/spec/automation';
import '@objectstack/service-datasource';
import '@objectstack/driver-turso';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/cloud-connection';
import '@objectstack/spec/migrations';

const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CASE_TIMEOUT_MS = 180_000;
const HOST = 'com.example.hst';
const INST = 'com.example.inst';
const ORG = 'org_ip';

const crud = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const text = (name: string) => ({ [name]: { name, label: name, type: 'text' } });
const rule = (name: string, object: string) => ({
  type: 'criteria', name, label: name, object, condition: "record.title == 'x'", accessLevel: 'read',
  sharedWith: { type: 'user', value: 'u1' }, active: true,
});
const formContent = (enabled: boolean) => ({
  type: 'simple', sections: [{ fields: ['title'] }],
  sharing: { publicLink: '/forms/contact-inst', enabled, allowAnonymous: true },
});
const hostManifest = {
  id: HOST, name: 'hst', version: '1.0.0', type: 'app', namespace: 'hst',
  objects: [{ name: 'hst_deal', label: 'Deal', sharingModel: 'private', fields: text('title') }],
  sharingRules: [rule('both_share', 'hst_deal')],
};
const instManifest = {
  id: INST, name: 'inst', version: '1.4.0', type: 'app', namespace: 'inst', dependencies: { [HOST]: '^1.0.0' },
  objects: [{ name: 'inst_task', label: 'Task', sharingModel: 'private', fields: { ...text('title'), ...text('status') } }],
  objectExtensions: [{ extend: 'hst_deal', fields: { inst_score: { name: 'inst_score', label: 'Score', type: 'number' } } }],
  views: [{ object: 'inst_task', list: { label: 'All', type: 'grid', data: { provider: 'object', object: 'inst_task' }, columns: [{ field: 'title' }] } }],
  forms: [{ name: 'inst_task.contact', object: 'inst_task', label: 'Contact', ...formContent(true) }],
  permissions: [{ name: 'inst_rep', label: 'Rep', objects: { inst_task: crud } }],
  positions: [{ name: 'inst_lead', label: 'Lead', permissionSets: ['inst_rep'] }],
  sharingRules: [rule('both_share', 'inst_task')],
};
const artifact = (...manifests: unknown[]) => ({
  manifest: { id: 'com.example.bundle', name: 'bundle', version: '1.0.0', type: 'app' },
  packages: manifests.map((manifest) => ({ manifest })),
});

let dir: string;
let seeded: string;
/** The case's own copy of the database. */
let db: string;
let ledger: string;
let cases = 0;
const savedCwd = process.cwd();
const ENV_KEYS = ['OS_ARTIFACT_PATH', 'OS_DATABASE_URL', 'DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME', 'NODE_ENV',
  'OS_AUTH_SECRET', 'AUTH_SECRET', 'BETTER_AUTH_SECRET', 'OS_ENVIRONMENT_ID'] as const;
const savedEnv: Record<string, string | undefined> = {};

async function sql(file: string, statement: string): Promise<any[]> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
  try {
    return await (driver as any).knex.raw(statement);
  } finally {
    await driver.disconnect();
  }
}
const columnsOf = async (table: string): Promise<string[]> => (await sql(db, `pragma table_info("${table}")`)).map((c) => c.name);
const stored = async (): Promise<string[]> =>
  (await sql(db, "SELECT type, name, package_id p FROM sys_metadata WHERE state = 'active' ORDER BY type, name")).map((r) => `${r.type}/${r.name}@${r.p ?? '-'}`);

type Runnable = { run(argv: string[], opts: { root: string }): Promise<unknown> };

/** One run in this process: the `--json` document, the exit status, and what the human face printed. */
async function run(command: Runnable, ...argv: string[]): Promise<{ payload: any; exitCode: number; printed: string }> {
  const savedExit = process.exitCode;
  const swallow = ((_chunk: unknown, ...rest: unknown[]) => {
    const cb = rest.find((a) => typeof a === 'function') as (() => void) | undefined;
    if (cb) cb();
    return true;
  }) as typeof process.stdout.write;
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(swallow);
  vi.spyOn(process.stderr, 'write').mockImplementation(swallow);
  const spies = (['log', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
  // `plan`, `apply` and `unmapped-columns` end the process (`exitOneShotCommand`); the first code is the run's.
  let processExit: number | undefined;
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    processExit ??= code ?? 0;
    throw new Error('__PROCESS_EXIT__');
  }) as never);
  let thrownExit: number | undefined;
  try {
    try {
      await command.run([...argv, '--database-url', `file:${db}`], { root: CLI_ROOT });
    } catch (error) {
      const trapped = error instanceof Error && error.message === '__PROCESS_EXIT__';
      if (!trapped && !isExitSignal(error)) throw error;
      if (!trapped) thrownExit = (error as { oclif?: { exit?: number } }).oclif?.exit;
    }
    const out = stdout.mock.calls.map((c) => String(c[0])).join('').trim();
    let payload: any;
    try { payload = JSON.parse(out); } catch { payload = { unparsed: out.slice(-400) }; }
    const printed = spies.flatMap((s) => s.mock.calls).map((c) => c.map(String).join(' ')).join('\n').replace(/\u001b\[[0-9;]*m/g, '');
    return { payload, exitCode: processExit ?? thrownExit ?? (process.exitCode as number | undefined) ?? 0, printed };
  } finally {
    process.exitCode = savedExit;
    vi.restoreAllMocks();
  }
}

/** Put the app in the install ledger; `loads: false` gives it a protocol range this release is outside of. */
function install({ loads, manifest = instManifest }: { loads: boolean; manifest?: Record<string, unknown> }): void {
  mkdirSync(ledger, { recursive: true });
  writeFileSync(join(ledger, `${INST}.json`), JSON.stringify({
    packageId: INST, versionId: '1.4.0', manifestId: INST, version: '1.4.0',
    manifest: loads ? manifest : { ...manifest, engines: { protocol: '^3' } },
    installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin', withSampleData: false,
  }));
}

/** Compile the host app with more in it; `afterEach` puts the plain one back. */
const compileHost = (more: Record<string, unknown>): void =>
  writeFileSync(process.env.OS_ARTIFACT_PATH!, JSON.stringify(artifact({ ...hostManifest, ...more })));
/** A package written on this environment, as Studio stores one. */
async function storePackage(id: string): Promise<void> {
  await sql(db, `CREATE TABLE IF NOT EXISTS sys_packages (id TEXT, version TEXT, manifest TEXT, metadata TEXT, hash TEXT, created_at TEXT, updated_at TEXT,
    PRIMARY KEY (id, version))`);
  await sql(db, `INSERT INTO sys_packages (id, version, manifest, metadata, hash, created_at, updated_at)
    VALUES ('${id}', '1.0.0', '{"id":"${id}","name":"studio","version":"1.0.0","type":"app","scope":"environment"}', '{}', 'h', '2026-01-01', '2026-01-01')`);
}
/** Every table and column, and every index. */
const schema = async (): Promise<unknown[]> => sql(db, 'SELECT type, name, sql FROM sqlite_master ORDER BY type, name');

const READ = () => ({ ledger, read: [{ id: INST, version: '1.4.0' }], notRead: [] });
const NOT_READ = () => ({
  ledger, read: [],
  notRead: [expect.objectContaining({ file: `${INST}.json`, id: INST, version: '1.4.0', reason: 'incompatible_protocol' })],
});
/** The human face over an unread app: it is named, and the answer is called incomplete. */
function expectNamed(printed: string): void {
  expect(printed).toContain('1 installed package(s) could not be read, so this answer is INCOMPLETE');
  expect(printed).toContain(`The installed package ${INST}@1.4.0 was built for another protocol major`);
}

beforeAll(async () => {
  for (const key of ENV_KEYS) { savedEnv[key] = process.env[key]; delete process.env[key]; }
  dir = mkdtempSync(join(tmpdir(), 'os-installed-44990-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  process.env.NODE_ENV = 'production';
  process.env.OS_AUTH_SECRET = 'installed-44990-'.padEnd(40, 'x');
  process.env.OS_HOME = join(dir, 'home');
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
  ledger = join(dir, 'home', 'installed-packages');

  // What the served deployment left: both apps' tables, then rows over them.
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(artifact(hostManifest, instManifest)));
  seeded = join(dir, 'seeded.db');
  const seed = await bootSchemaStack({
    jsonOutput: false, databaseUrl: `file:${seeded}`, projectRoot: dir, composeHostStack: true, composeServedPlatform: true,
    composeAuthGatedSecurity: true, hydrateMetadata: false,
  });
  await seed.shutdown();
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(artifact(hostManifest)));

  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: seeded }, useNullAsDefault: true });
  try {
    const knex = (driver as any).knex;
    await knex('sys_organization').insert({ id: ORG, name: 'Example Org', slug: 'default' });
    // A column of the installed app's own table that no version of it here declares, and one of the host's.
    await knex.raw('ALTER TABLE inst_task ADD COLUMN legacy_note varchar(255)');
    await knex.raw('ALTER TABLE hst_deal ADD COLUMN old_stage varchar(255)');
    await knex('inst_task').insert({ id: 't1', title: 'T', legacy_note: 'keep me', organization_id: ORG });
    await knex('hst_deal').insert({ id: 'd1', title: 'D', inst_score: 42, old_stage: 'won', organization_id: ORG });
    const now = '2026-01-01T00:00:00.000Z';
    const meta = (id: string, type: string, name: string, body: unknown) => knex('sys_metadata').insert({
      id, type, name, package_id: null, state: 'active', version: 1, created_at: now, updated_at: now, metadata: JSON.stringify(body),
    });
    await meta('m_view', 'view', 'inst_task.default', {
      name: 'inst_task.default', object: 'inst_task', viewKind: 'list', label: 'Saved',
      config: { type: 'grid', data: { provider: 'object', object: 'inst_task' }, columns: [{ field: 'title' }] },
    });
    await meta('m_form', 'view', 'inst_task.contact', {
      name: 'inst_task.contact', object: 'inst_task', viewKind: 'form', label: 'Off',
      config: { ...formContent(false), data: { provider: 'object', object: 'inst_task' } },
    });
    await knex('sys_sharing_rule').insert({
      id: 'r_both', name: 'both_share', label: 'both_share', object_name: 'hst_deal', criteria_json: '{}', recipient_type: 'user',
      recipient_id: 'u1', access_level: 'read', active: false, managed_by: 'package', organization_id: ORG,
    });
    // The protocol-19 switch is owed: this database was not born on 19.
    await knex('sys_migration').where({ id: 'adr-0159-form-type-switch' }).delete();
  } finally {
    await driver.disconnect();
  }
}, CASE_TIMEOUT_MS);

afterAll(() => {
  process.chdir(savedCwd);
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
});

beforeEach(() => {
  // The commands take `process.cwd()` as the project root, as a real invocation does.
  process.chdir(dir);
  db = join(dir, `case-${cases += 1}.db`);
  copyFileSync(seeded, db);
});
afterEach(() => {
  process.chdir(savedCwd);
  rmSync(ledger, { recursive: true, force: true });
  compileHost({});
});

describe('an installed app the release loads (#44990)', () => {
  beforeEach(() => install({ loads: true }));

  it('security-catalog-overlays lists the row over its permission set, and --apply deletes it', async () => {
    // Only here: while the row is stored, no other boot can register the app.
    await sql(db, `INSERT INTO sys_metadata (id, type, name, state, version, metadata)
      VALUES ('m_perm', 'permission', 'inst_rep', 'active', 1, '{"name":"inst_rep","label":"Saved","objects":{}}')`);
    const listed = await run(MigrateSecurityCatalogOverlays, '--json');
    expect(listed.payload).toMatchObject({ listed: 1, installedPackages: READ(), rows: [{ name: 'inst_rep', heldBy: [INST] }] });
    expect(listed.exitCode).toBe(1);

    const applied = await run(MigrateSecurityCatalogOverlays, '--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ deleted: 1, failed: 0 });
    expect(applied.exitCode).toBe(0);
    expect(await stored()).not.toContain('permission/inst_rep@-');
  }, CASE_TIMEOUT_MS);

  it('packageless-overlays moves the row over its view into its customization package', async () => {
    const listed = await run(MigratePackagelessOverlays, '--json');
    expect(listed.payload).toMatchObject({ movable: 1, installedPackages: READ(), rows: [{ name: 'inst_task.default' }] });

    const applied = await run(MigratePackagelessOverlays, '--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ moved: 1, failed: 0 });
    expect(await stored()).toContain(`view/inst_task.default@${INST}.custom`);
  }, CASE_TIMEOUT_MS);

  it('stored-forms and protocol place its form as a customization of the app, not as the environment\'s own', async () => {
    const forms = await run(MigrateStoredForms, '--json');
    expect(forms.payload).toMatchObject({
      canSwitch: true, installedPackages: READ(),
      forms: [{ form: 'inst_task.contact', destination: { kind: 'pair_override', base: INST } }],
    });

    const switched = await run(MigrateProtocol, '--to', '19', '--apply', '--yes', '--json');
    expect(switched.payload).toMatchObject({ switched: true, installedPackages: READ() });
    expect(switched.exitCode).toBe(0);
    expect(await stored()).toContain(`form/inst_task.contact@${INST}.custom`);
  }, CASE_TIMEOUT_MS);

  it('stored-references finds the name it shares with the host app, and bind takes it as the candidate', async () => {
    const report = await run(MigrateStoredReferences, '--json');
    expect(report.payload.installedPackages).toEqual(READ());
    expect(report.payload.stored).toEqual([expect.objectContaining({ table: 'sys_sharing_rule', id: 'r_both', reason: 'ambiguous' })]);

    const bound = await run(MigrateStoredReferencesBind, '--table', 'sys_sharing_rule', '--id', 'r_both', '--package', INST, '--yes', '--json');
    expect(bound.payload).toMatchObject({ outcome: 'bound', written: 1, installedPackages: READ() });
    expect(await sql(db, "SELECT package_id FROM sys_sharing_rule WHERE id = 'r_both'")).toEqual([{ package_id: INST }]);
  }, CASE_TIMEOUT_MS);

  it('plan and apply --allow-destructive leave its field on the host table alone, and keep the leftover column of its own table', async () => {
    const kept = [{ table: 'inst_task', column: 'legacy_note', package: INST, version: '1.4.0', reason: 'leftover' }];
    const plan = await run(MigratePlan, '--json');
    expect(plan.payload).toMatchObject({ installedPackages: READ(), keptInstalledColumns: kept, total: 1 });
    expect(plan.payload.changes).toEqual([expect.objectContaining({ table: 'hst_deal', column: 'old_stage' })]);

    const planned = await run(MigratePlan);
    expect(planned.printed).toContain(`Installed packages: 1 read from ${ledger} (${INST}@1.4.0)`);
    expect(planned.printed).toContain("1 leftover column(s) in the tables of installed apps are KEPT");
    expect(planned.printed).toContain(`inst_task.legacy_note (${INST}@1.4.0)`);

    const applied = await run(MigrateApply, '--allow-destructive', '--yes', '--json');
    expect(applied.exitCode).toBe(0);
    expect(applied.payload).toMatchObject({ installedPackages: READ(), keptInstalledColumns: kept, skipped: [] });
    expect(applied.payload.applied).toEqual([expect.objectContaining({ table: 'hst_deal', column: 'old_stage' })]);
    // The host app's own leftover goes, as before; the installed app's data stays.
    expect(await columnsOf('hst_deal')).not.toContain('old_stage');
    expect(await sql(db, 'SELECT inst_score FROM hst_deal')).toEqual([{ inst_score: 42 }]);
    expect(await sql(db, 'SELECT legacy_note FROM inst_task')).toEqual([{ legacy_note: 'keep me' }]);

    // With only the kept column left there is nothing to apply, and the answer says what is still there.
    const again = await run(MigrateApply, '--allow-destructive', '--yes');
    expect(again.printed).toContain('Nothing to apply. 1 column(s) of installed apps are kept');
    expect(again.printed).not.toContain('already in sync');
    const planAgain = await run(MigratePlan);
    expect(planAgain.printed).toContain('Nothing to migrate. 1 column(s) of installed apps are kept');
  }, CASE_TIMEOUT_MS);

  it('unmapped-columns reads its table, and does not send the operator to a drop that keeps the column', async () => {
    const read = await run(MigrateUnmappedColumns, '--object', 'inst_task', '--json');
    expect(read.payload).toMatchObject({
      installedPackages: READ(), count: 1, columns: [{ column: 'legacy_note' }], records: [{ id: 't1', values: { legacy_note: 'keep me' } }],
    });
    const shown = await run(MigrateUnmappedColumns, '--object', 'inst_task');
    expect(shown.printed).toContain(`The table belongs to the installed app ${INST}@1.4.0, so "os migrate apply" keeps these columns`);
    expect(shown.printed).not.toContain('then run "os migrate apply --allow-destructive" to drop them');
    // The host app's own leftover keeps its remedy.
    const host = await run(MigrateUnmappedColumns, '--object', 'hst_deal');
    expect(host.printed).toContain('then run "os migrate apply --allow-destructive" to drop them');
  }, CASE_TIMEOUT_MS);
});

describe('an installed app that brings its own datasource (#44990)', () => {
  const STORE = 'inst_store';
  const storeAt = (filename: string) => ({ label: 'Store', driver: 'sqlite', config: { filename }, autoConnect: true });
  /** `inst_note` lives there by the package's default, `inst_log` by its own binding. */
  const NOTE = { name: 'inst_note', label: 'Note', sharingModel: 'private', fields: text('title') };
  const LOG = { name: 'inst_log', label: 'Log', sharingModel: 'private', datasource: STORE, fields: text('title') };
  const installWith = (body: Record<string, unknown>): void => install({ loads: true, manifest: {
    ...instManifest, defaultDatasource: STORE, objects: [NOTE, LOG],
    objectExtensions: [], views: [], forms: [], permissions: [], positions: [], sharingRules: [], ...body,
  } });
  /** A bundle: the first member declares the store, the second keeps its objects there. */
  const installBundle = (datasources: unknown): void => {
    const member = (id: string, body: Record<string, unknown>) =>
      ({ manifest: { id, name: id.split('.').pop(), version: '1.4.0', type: 'app', ...body } });
    install({ loads: true, manifest: {
      manifest: { id: INST, name: 'inst', version: '1.4.0', type: 'app' },
      packages: [
        member(`${INST}.store`, { namespace: 'instdb', datasources }),
        member(`${INST}.app`, { namespace: 'inst', defaultDatasource: STORE, objects: [NOTE, LOG] }),
      ],
    } });
  };
  const tablesOf = async (file: string): Promise<string[]> =>
    (await sql(file, "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('inst_note', 'inst_log') ORDER BY name")).map((r) => r.name);

  it.each([
    ['a list', (store: string) => installWith({ datasources: [{ name: STORE, ...storeAt(store) }] })],
    ['a map', (store: string) => installWith({ datasources: { [STORE]: storeAt(store) } })],
    // Asked for by the other member's binding alone.
    ['another member of its bundle', (store: string) => installBundle([{ name: STORE, ...storeAt(store), autoConnect: false }])],
  ])('plan and apply create its tables in that datasource, and none in the primary: declared by %s', async (_shape, declare) => {
    // An installed package names its file inside the data directory, relative to the project.
    const inDirectory = join('.objectstack', 'data', `store-${cases}.db`);
    const store = join(dir, inDirectory);
    declare(inDirectory);
    const planned = await run(MigratePlan, '--json');
    expect(planned.payload.pending.filter((w: any) => /^inst_/.test(w.table)).map((w: any) => w.table).sort()).toEqual(['inst_log', 'inst_note']);
    expect(planned.printed, planned.printed).not.toContain('is NOT in the plan below');

    await run(MigrateApply, '--yes', '--json');
    expect(await tablesOf(db)).toEqual([]);
    expect(await tablesOf(store)).toEqual(['inst_log', 'inst_note']);
  }, CASE_TIMEOUT_MS);

  it.each([
    // A directory is no SQLite file.
    ['does not open', () => {
      const folder = join('.objectstack', 'data', 'folder.db');
      mkdirSync(join(dir, folder), { recursive: true });
      installWith({ datasources: [{ name: STORE, ...storeAt(folder) }] });
    }],
    // Refused before a connection is attempted, so it has no connection state.
    ['is refused as declared', () => installWith({ datasources: [{ name: STORE, ...storeAt(join('.objectstack', 'data', 'pooled.db')), pool: { max: 5 } }] })],
  ])('names every object it did not examine when that datasource %s, and creates nothing in the primary', async (_why, declare) => {
    declare();
    const { payload } = await run(MigrateApply, '--yes', '--json');
    for (const object of ['inst_note', 'inst_log']) {
      expect(JSON.stringify(payload)).toMatch(new RegExp(`${object} of the installed app ${INST}[.a-z]* is NOT in the plan below: the datasource '${STORE}'`));
    }
    expect(await tablesOf(db)).toEqual([]);

    const asked = await run(MigrateUnmappedColumns, '--object', 'inst_note', '--json');
    expect(asked.exitCode).toBe(1);
    expect(asked.payload.error).toContain(`the datasource '${STORE}' it is kept in could not be connected here`);
  }, CASE_TIMEOUT_MS);
});

describe('an installed app the release does not load (#44990)', () => {
  beforeEach(() => install({ loads: false }));

  // Each command whose answer would have been "nothing to do" over what it could read.
  it.each([
    ['security-catalog-overlays', MigrateSecurityCatalogOverlays, [], 'nothing here refuses the cold boot'],
    ['packageless-overlays', MigratePackagelessOverlays, [], 'nothing to move'],
    ['stored-references', MigrateStoredReferences, [], 'nothing to review'],
  ] as Array<[string, Runnable, string[], string]>)('%s names it and does not say there is nothing to do', async (_name, command, argv, allClear) => {
    const { payload } = await run(command, ...argv, '--json');
    expect(payload.installedPackages, JSON.stringify(payload).slice(0, 600)).toEqual(NOT_READ());

    const { printed } = await run(command, ...argv);
    expectNamed(printed);
    expect(printed).not.toContain(allClear);
    expect(printed).toContain('in what could be read, but 1 installed package(s) could not be read (named above).');
  }, CASE_TIMEOUT_MS);

  it('security-catalog-overlays exits 1 over an empty list: what the cold boot refuses is not known', async () => {
    const listed = await run(MigrateSecurityCatalogOverlays, '--json');
    expect(listed.payload).toMatchObject({ listed: 0, installedPackages: NOT_READ() });
    expect(listed.exitCode).toBe(1);
    expect((await run(MigrateSecurityCatalogOverlays, '--apply', '--yes', '--json')).exitCode).toBe(1);
  }, CASE_TIMEOUT_MS);

  it('security-catalog-overlays --apply keeps a permission set that may be the unread app\'s own, and deletes the rest', async () => {
    // The host app ships both names; the row of the app's own set is listed only while its namespace is not known.
    compileHost({
      permissions: [{ name: 'shared_rep', label: 'Rep', objects: { hst_deal: crud } }],
      positions: [{ name: 'shared_lead', label: 'Lead', permissionSets: ['shared_rep'] }],
    });
    await storePackage('com.example.studio');
    const row = (id: string, type: string, name: string, pkg: string | null) => sql(db, `INSERT INTO sys_metadata (id, type, name, package_id, state, version, metadata)
      VALUES ('${id}', '${type}', '${name}', ${pkg === null ? 'NULL' : `'${pkg}'`}, 'active', 1, '{"name":"${name}","label":"Saved"}')`);
    await row('p_app', 'permission', 'shared_rep', INST);
    await row('p_pair', 'permission', 'shared_rep', `${INST}.custom`);
    await row('p_studio', 'permission', 'shared_rep', 'com.example.studio');
    await row('p_free', 'permission', 'shared_rep', null);
    await row('o_app', 'position', 'shared_lead', INST);

    const outcomes = (payload: any) => Object.fromEntries(payload.rows.map((r: any) => [`${r.name}@${r.packageId ?? '-'}`, r.outcome]));
    const listed = await run(MigrateSecurityCatalogOverlays, '--json');
    expect(listed.payload, JSON.stringify(listed.payload).slice(0, 900)).toMatchObject({ listed: 5, kept: 2, installedPackages: NOT_READ() });
    const applied = await run(MigrateSecurityCatalogOverlays, '--apply', '--yes', '--json');
    expect(outcomes(applied.payload)).toEqual({
      [`shared_rep@${INST}`]: 'kept', [`shared_rep@${INST}.custom`]: 'kept',
      'shared_rep@com.example.studio': 'deleted', 'shared_rep@-': 'deleted', [`shared_lead@${INST}`]: 'deleted',
    });
    expect(applied.payload).toMatchObject({ deleted: 3, failed: 0, kept: 2 });
    expect(applied.exitCode).toBe(1);
    expect((await stored()).filter((r) => r.includes('shared_'))).toEqual([`permission/shared_rep@${INST}`, `permission/shared_rep@${INST}.custom`]);
    const shown = await run(MigrateSecurityCatalogOverlays, '--apply', '--yes');
    expect(shown.printed).toContain('kept: it may be the own set of an installed package that could not be read');
    expect(shown.exitCode).toBe(1);

    // The app loads: its own set is not listed, and stays.
    install({ loads: true });
    const later = await run(MigrateSecurityCatalogOverlays, '--json');
    expect(later.payload.rows.map((r: any) => r.packageId)).not.toContain(INST);
  }, CASE_TIMEOUT_MS);

  it('packageless-overlays --apply is refused and moves nothing', async () => {
    const before = await stored();
    const shape = await schema();
    const applied = await run(MigratePackagelessOverlays, '--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ error: 'installed_packages_not_read', installedPackages: NOT_READ() });
    expect(applied.payload.message).toContain(`${INST}@1.4.0`);
    expect(applied.exitCode).toBe(1);
    const shown = await run(MigratePackagelessOverlays, '--apply', '--yes');
    expectNamed(shown.printed);
    expect(shown.printed).toContain('Refused: 1 installed package(s) could not be read');
    expect(await stored()).toEqual(before);
    expect(await schema()).toEqual(shape);
  }, CASE_TIMEOUT_MS);

  it('stored-references bind is refused before it writes', async () => {
    // A table the writing boot would create.
    await sql(db, 'DROP TABLE sys_audit_log');
    const shape = await schema();
    // The host app is a candidate this boot does know, and still not the only one.
    const refused = await run(MigrateStoredReferencesBind, '--table', 'sys_sharing_rule', '--id', 'r_both', '--package', HOST, '--yes', '--json');
    expect(refused.payload).toMatchObject({ error: 'installed_packages_not_read', installedPackages: NOT_READ() });
    expect(refused.exitCode).toBe(1);
    const { printed } = await run(MigrateStoredReferencesBind, '--table', 'sys_sharing_rule', '--id', 'r_both', '--package', HOST, '--yes');
    expectNamed(printed);
    expect(await sql(db, "SELECT package_id FROM sys_sharing_rule WHERE id = 'r_both'")).toEqual([{ package_id: null }]);
    expect(await schema()).toEqual(shape);
  }, CASE_TIMEOUT_MS);

  it('apply --allow-destructive is refused over a destructive change, and plan offers no command that drops it', async () => {
    const plan = await run(MigratePlan);
    expect(plan.printed).toContain('hst_deal.inst_score');
    expect(plan.printed).toContain('"os migrate apply" refuses destructive changes while an installed package could not be read');
    expect(plan.printed).not.toContain('add --allow-destructive');
    expect(plan.printed).not.toContain('to drop it');

    const refused = await run(MigrateApply, '--allow-destructive', '--yes', '--json');
    expect(refused.payload).toMatchObject({ message: 'refused_installed_packages_not_read', applied: [], created: [], installedPackages: NOT_READ() });
    expect(refused.payload.skipped.map((d: any) => d.column).sort()).toEqual(['old_stage']);
    expect(refused.payload.keptInstalledColumns).toEqual([expect.objectContaining({ column: 'inst_score', reason: 'app_not_read' })]);
    expect(refused.exitCode).toBe(1);
    const shown = await run(MigrateApply, '--allow-destructive', '--yes');
    expect(shown.printed).toContain('Refused: 1 installed package(s) could not be read');
    expect(shown.exitCode).toBe(1);
    expect(await sql(db, 'SELECT inst_score, old_stage FROM hst_deal')).toEqual([{ inst_score: 42, old_stage: 'won' }]);

    // Without the flag the run goes on, and still drops nothing.
    const plain = await run(MigrateApply, '--yes', '--json');
    expect(plain.exitCode).toBe(0);
    expect(plain.payload.applied).toEqual([]);
    expect(await columnsOf('hst_deal')).toEqual(expect.arrayContaining(['inst_score', 'old_stage']));
    // With nothing destructive in the plan the flag alone refuses nothing.
    await sql(db, 'ALTER TABLE hst_deal DROP COLUMN old_stage');
    await sql(db, 'ALTER TABLE hst_deal DROP COLUMN inst_score');
    expect((await run(MigrateApply, '--allow-destructive', '--yes', '--json')).exitCode).toBe(0);
  }, CASE_TIMEOUT_MS);

  it('plan and apply name it, and an otherwise clean database is not "in sync"', async () => {
    // What is left once the host's leftover and the unread app's column are gone.
    await sql(db, 'ALTER TABLE hst_deal DROP COLUMN old_stage');
    const plan = await run(MigratePlan);
    expectNamed(plan.printed);
    expect(plan.printed).toContain(`1 column(s) that an installed app adds to these tables are KEPT`);
    expect(plan.printed).toContain(`hst_deal.inst_score (${INST}@1.4.0)`);

    await sql(db, 'ALTER TABLE hst_deal DROP COLUMN inst_score');
    await run(MigrateApply, '--yes', '--json');
    const clean = await run(MigratePlan);
    expect(clean.printed).toContain('Nothing to migrate in what could be read, but 1 installed package(s) could not be read');
    expect(clean.printed).not.toContain('is in sync with metadata');
    const applied = await run(MigrateApply, '--yes', '--json');
    expect(applied.payload).toMatchObject({ message: 'in_sync_partial', installedPackages: NOT_READ(), keptInstalledColumns: [] });
  }, CASE_TIMEOUT_MS);

  it('keeps a column by its key when the field carries another name, and one under an earlier key of a field', async () => {
    await sql(db, 'ALTER TABLE hst_deal ADD COLUMN inst_points float');
    install({ loads: false, manifest: { ...instManifest, objectExtensions: [{ extend: 'hst_deal', fields: {
      inst_score: { name: 'score', label: 'Score', type: 'number' },
      inst_credit: { label: 'Credit', type: 'number', renamedFrom: ['inst_points'] },
    } }] } });
    const { payload } = await run(MigrateApply, '--allow-destructive', '--yes', '--json');
    expect(payload.keptInstalledColumns.map((c: any) => c.column).sort()).toEqual(['inst_points', 'inst_score']);
    expect(await sql(db, 'SELECT inst_score FROM hst_deal')).toEqual([{ inst_score: 42 }]);
  }, CASE_TIMEOUT_MS);

  it('unmapped-columns marks its live field as kept and gives the drop advice for the others alone', async () => {
    const both = await run(MigrateUnmappedColumns, '--object', 'hst_deal');
    expect(both.printed).toMatch(new RegExp(`inst_score .*a field of the installed app ${INST}, KEPT`));
    expect(both.printed).toContain('Convert the values of the columns not marked KEPT');
    expect(both.printed).toContain('then, once each installed app can be read, run "os migrate apply --allow-destructive" to drop them.');
    await sql(db, 'ALTER TABLE hst_deal DROP COLUMN old_stage');
    const alone = await run(MigrateUnmappedColumns, '--object', 'hst_deal');
    expect(alone.printed).toContain('There is nothing to convert: an installed app uses each of these columns.');
    expect(alone.printed).not.toContain('--allow-destructive');
  }, CASE_TIMEOUT_MS);

  it('unmapped-columns names it when the object it was asked for is not declared', async () => {
    const { payload, exitCode } = await run(MigrateUnmappedColumns, '--object', 'inst_task', '--json');
    expect(exitCode).toBe(1);
    expect(payload.code).toBe('OBJECT_NOT_FOUND');
    expect(payload.error).toContain(`The installed package ${INST}@1.4.0 was built for another protocol major`);
  }, CASE_TIMEOUT_MS);
});

describe('the protocol-19 switch while an installed app is unread (#44990)', () => {
  const HELD = [{ form: 'inst_task.contact', package: INST, version: '1.4.0', file: `${INST}.json` }];
  const switched = async () => (await sql(db, "SELECT id FROM sys_migration WHERE id = 'adr-0159-form-type-switch'")).length > 0;

  it('waits for a form the unread app ships: preview and --apply exit 1, nothing is written, and the way out is named', async () => {
    install({ loads: false });
    const before = await stored();
    const forms = await run(MigrateStoredForms, '--json');
    expect(forms.payload).toMatchObject({ canSwitch: false, formsOfUnreadPackages: HELD });

    const preview = await run(MigrateProtocol, '--to', '19', '--json');
    expect(preview.payload).toMatchObject({ canSwitch: false, formsOfUnreadPackages: HELD });
    expect(preview.exitCode).toBe(1);

    const applied = await run(MigrateProtocol, '--to', '19', '--apply', '--yes');
    expect(applied.exitCode).toBe(1);
    expectNamed(applied.printed);
    expect(applied.printed).toContain(`1 stored form(s) are, or may be, its own or opened by it ('inst_task.contact' of ${INST}@1.4.0)`);
    expect(applied.printed).toContain('deployment/cli#when-this-release-cannot-load-an-installed-app');
    expect(await stored()).toEqual(before);
    expect(await switched()).toBe(false);
  }, CASE_TIMEOUT_MS);

  it('waits for a row already in the unread app\'s customization package, where --apply used to fail after a clean preview', async () => {
    install({ loads: false });
    await sql(db, `UPDATE sys_metadata SET package_id = '${INST}.custom' WHERE id = 'm_form'`);
    const preview = await run(MigrateProtocol, '--to', '19', '--json');
    expect(preview.payload).toMatchObject({ canSwitch: false, formsOfUnreadPackages: HELD });
    expect(preview.exitCode).toBe(1);
  }, CASE_TIMEOUT_MS);

  it('waits for a package-less row over a name the unread app ships when a loaded app ships the name too', async () => {
    install({ loads: false });
    compileHost({ forms: [{ name: 'inst_task.contact', object: 'inst_task', label: 'Contact', ...formContent(true) }] });
    const preview = await run(MigrateProtocol, '--to', '19', '--json');
    expect(preview.payload.forms, JSON.stringify(preview.payload).slice(0, 900))
      .toMatchObject([{ form: 'inst_task.contact', outcome: 'move', destination: { base: HOST } }]);
    expect(preview.payload).toMatchObject({ canSwitch: false, formsOfUnreadPackages: HELD });
    expect(preview.exitCode).toBe(1);
  }, CASE_TIMEOUT_MS);

  it('waits for a row bound to a package it does not know, and not for one of a package written on this environment', async () => {
    install({ loads: false });
    // A name no install record ships, in the unread app's own package: only the binding says whose it is.
    await sql(db, `UPDATE sys_metadata SET name = 'inst_task.later', package_id = '${INST}',
      metadata = replace(metadata, 'inst_task.contact', 'inst_task.later') WHERE id = 'm_form'`);
    const own = await run(MigrateProtocol, '--to', '19', '--json');
    expect(own.payload).toMatchObject({ canSwitch: false, formsOfUnreadPackages: [{ ...HELD[0], form: 'inst_task.later' }] });

    await sql(db, "UPDATE sys_metadata SET package_id = 'com.example.other' WHERE id = 'm_form'");
    const other = await run(MigrateProtocol, '--to', '19', '--json');
    expect(other.payload.formsOfUnreadPackages).toEqual([{ form: 'inst_task.later', package: 'com.example.other', version: null, file: null }]);
    expect(other.exitCode).toBe(1);
    const shown = await run(MigrateProtocol, '--to', '19', '--apply', '--yes');
    expect(shown.printed).toContain("'inst_task.later', stored for com.example.other, which is not known here");
    expect(await switched()).toBe(false);

    await storePackage('com.example.other');
    const known = await run(MigrateProtocol, '--to', '19', '--json');
    expect(known.payload, JSON.stringify(known.payload).slice(0, 900)).toMatchObject({ canSwitch: true, formsOfUnreadPackages: [] });
    expect(known.exitCode).toBe(0);
  }, CASE_TIMEOUT_MS);

  it('waits for a package-less row it would fold behind a loaded app\'s kept form, when the unread app ships the name too', async () => {
    install({ loads: false });
    compileHost({ forms: [{ name: 'inst_task.contact', object: 'inst_task', label: 'Contact', ...formContent(true) }] });
    await sql(db, `INSERT INTO sys_metadata (id, type, name, package_id, state, version, metadata) VALUES ('m_kept', 'form', 'inst_task.contact', '${HOST}.custom', 'active', 1,
      '${JSON.stringify({ name: 'inst_task.contact', object: 'inst_task', label: 'Kept', overrides: { package: HOST, basedOn: '1.0.0' }, ...formContent(true) })}')`);
    const before = await stored();
    const held = await run(MigrateProtocol, '--to', '19', '--json');
    expect(held.payload.forms, JSON.stringify(held.payload).slice(0, 900))
      .toMatchObject([{ form: 'inst_task.contact', outcome: 'keep', behind: [{ type: 'view' }] }]);
    expect(held.payload).toMatchObject({ canSwitch: false, formsOfUnreadPackages: HELD });
    expect((await run(MigrateProtocol, '--to', '19', '--apply', '--yes', '--json')).exitCode).toBe(1);
    expect(await stored()).toEqual(before);

    // The kept form alone waits for nothing: the switch changes no row for it.
    await sql(db, "DELETE FROM sys_metadata WHERE id = 'm_form'");
    const kept = await run(MigrateProtocol, '--to', '19', '--json');
    expect(kept.payload).toMatchObject({ canSwitch: true, forms: [{ outcome: 'keep' }], formsOfUnreadPackages: [] });
  }, CASE_TIMEOUT_MS);

  it('waits for a row bound to a member of an unread bundle, and names the bundle\'s record', async () => {
    install({ loads: false, manifest: { id: INST, name: 'inst', version: '1.4.0', type: 'app',
      packages: [{ manifest: { id: 'com.example.member', name: 'member', version: '1.4.0', type: 'module', namespace: 'inst' } }] } });
    for (const binding of ['com.example.member', 'com.example.member.custom']) {
      await sql(db, `UPDATE sys_metadata SET package_id = '${binding}' WHERE id = 'm_form'`);
      const held = await run(MigrateProtocol, '--to', '19', '--json');
      expect(held.payload, binding).toMatchObject({ canSwitch: false, formsOfUnreadPackages: HELD });
    }
  }, CASE_TIMEOUT_MS);

  it('leaves a form it changes no row for, and a run after the app loads moves it', async () => {
    install({ loads: false });
    await sql(db, `UPDATE sys_metadata SET type = 'form', name = 'inst_task.later', package_id = '${INST}',
      metadata = '${JSON.stringify({ name: 'inst_task.later', object: 'inst_task', label: 'Later', ...formContent(true) })}' WHERE id = 'm_form'`);
    const before = await stored();
    const first = await run(MigrateProtocol, '--to', '19', '--apply', '--yes');
    expect(first.printed).toContain('Run this command again once it loads.');
    expect(await switched()).toBe(true);
    expect(await stored()).toEqual(before);

    install({ loads: true });
    expect((await run(MigrateProtocol, '--to', '19', '--apply', '--yes', '--json')).payload).toMatchObject({ switched: true });
    expect(await stored()).toContain(`form/inst_task.later@${INST}.custom`);
  }, CASE_TIMEOUT_MS);

  it('waits for an internal record form it would remove: an action of the unread app may open it', async () => {
    const opens = { actions: [{ name: 'inst_open', label: 'Open', type: 'form', target: 'hst_deal.form', objectName: 'hst_deal' }] };
    install({ loads: false, manifest: { ...instManifest, ...opens } });
    await sql(db, `UPDATE sys_metadata SET name = 'hst_deal.form', metadata = '${JSON.stringify({
      name: 'hst_deal.form', object: 'hst_deal', viewKind: 'form', isDefault: true, label: 'Deal',
      config: { type: 'simple', sections: [{ fields: ['title'] }], data: { provider: 'object', object: 'hst_deal' } },
    })}' WHERE id = 'm_form'`);
    const before = await stored();
    const held = await run(MigrateProtocol, '--to', '19', '--json');
    expect(held.payload.forms, JSON.stringify(held.payload).slice(0, 900)).toMatchObject([{ form: 'hst_deal.form', outcome: 'remove' }]);
    expect(held.payload.formsOfUnreadPackages).toEqual([{ form: 'hst_deal.form', package: null, version: null, file: null }]);
    const shown = await run(MigrateProtocol, '--to', '19', '--apply', '--yes');
    expect(shown.printed).toContain("'hst_deal.form', which would be removed and which an action of the app may open");
    expect(shown.exitCode).toBe(1);
    expect(await stored()).toEqual(before);

    // With the app read, its action keeps the form.
    install({ loads: true, manifest: { ...instManifest, ...opens } });
    const later = await run(MigrateProtocol, '--to', '19', '--json');
    expect(later.payload.forms).toMatchObject([{ form: 'hst_deal.form', outcome: 'move' }]);
  }, CASE_TIMEOUT_MS);

  it('switches when no stored form is the unread app\'s, and names the app', async () => {
    install({ loads: false });
    // The environment's own form, on the host app's object; the app's form row is gone.
    await sql(db, `UPDATE sys_metadata SET name = 'hst_deal.intake',
      metadata = replace(replace(metadata, 'inst_task.contact', 'hst_deal.intake'), 'inst_task', 'hst_deal') WHERE id = 'm_form'`);
    const applied = await run(MigrateProtocol, '--to', '19', '--apply', '--yes', '--json');
    expect(applied.payload, JSON.stringify(applied.payload).slice(0, 600)).toMatchObject({ switched: true, installedPackages: NOT_READ() });
    expect(applied.exitCode).toBe(0);
    expect(await switched()).toBe(true);
  }, CASE_TIMEOUT_MS);

  it('waits for a form that may be the app\'s while a record cannot be read at all, and only then', async () => {
    mkdirSync(ledger, { recursive: true });
    writeFileSync(join(ledger, 'com.example.torn.json'), '{"manifestId": "com.exa');
    const held = await run(MigrateProtocol, '--to', '19', '--json');
    expect(held.payload).toMatchObject({
      canSwitch: false, formsOfUnreadPackages: [{ form: 'inst_task.contact', package: null, file: 'com.example.torn.json' }],
    });
    expect(held.exitCode).toBe(1);
    const shown = await run(MigrateProtocol, '--to', '19', '--apply', '--yes');
    expect(shown.printed).toContain("'inst_task.contact', which may be of the app recorded in com.example.torn.json");
    expect(await switched()).toBe(false);

    // A loaded app ships the name, so the row would move into that app's package alone.
    compileHost({ forms: [{ name: 'inst_task.contact', object: 'inst_task', label: 'Contact', ...formContent(true) }] });
    const shared = await run(MigrateProtocol, '--to', '19', '--json');
    expect(shared.payload).toMatchObject({
      canSwitch: false, forms: [{ outcome: 'move', destination: { base: HOST } }], formsOfUnreadPackages: [{ package: null, file: 'com.example.torn.json' }],
    });
    // Bound to the loaded app as well: where the torn app ships the name, the switch would hold this row.
    await sql(db, `UPDATE sys_metadata SET package_id = '${HOST}' WHERE id = 'm_form'`);
    expect((await run(MigrateProtocol, '--to', '19', '--json')).payload).toMatchObject({ canSwitch: false, formsOfUnreadPackages: [{ package: null }] });
    // Bound to the app whose record is torn, only the binding says so.
    compileHost({});
    await sql(db, `UPDATE sys_metadata SET package_id = '${INST}' WHERE id = 'm_form'`);
    const bound = await run(MigrateProtocol, '--to', '19', '--json');
    expect(bound.payload.formsOfUnreadPackages).toEqual([{ form: 'inst_task.contact', package: INST, version: null, file: null }]);

    await sql(db, "DELETE FROM sys_metadata WHERE id = 'm_form'");
    const applied = await run(MigrateProtocol, '--to', '19', '--apply', '--yes', '--json');
    expect(applied.payload.installedPackages.notRead).toEqual([expect.objectContaining({ file: 'com.example.torn.json', reason: 'unreadable_file' })]);
    expect(applied.payload.switched).toBe(true);
    expect(applied.exitCode).toBe(0);
  }, CASE_TIMEOUT_MS);

  it('reads the form names of a manifest built before protocol 19, and of a bundle\'s members', () => {
    const old = { views: [{ object: 'a_task', list: { type: 'grid' }, form: { type: 'simple' }, formViews: { contact: { type: 'simple' } } }] };
    expect(formNamesOfManifest(old).sort()).toEqual(['a_task.contact', 'a_task.form']);
    expect(formNamesOfManifest({ packages: [{ manifest: old }, { manifest: { forms: [{ name: 'b.new' }] } }] }).sort())
      .toEqual(['a_task.contact', 'a_task.form', 'b.new']);
    expect(formNamesOfManifest(undefined)).toEqual([]);
  });
});

describe('organization-ownership --apply (#44990)', () => {
  /** The state the ceremony is owed on: nullable tenant columns, no marker, and a grant of the installed app's set. */
  beforeEach(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: db }, useNullAsDefault: true });
    try {
      const knex = (driver as any).knex;
      for (const { name } of await knex.raw("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")) {
        const column = (await knex.raw(`pragma table_info("${name}")`)).find((c: any) => c.name === 'organization_id');
        if (column?.notnull !== 1) continue;
        await driver.applyMigrationEntries([{
          kind: 'nullability_mismatch', remoteName: name, table: name, column: 'organization_id', category: 'needs_confirm',
          op: { type: 'relax_not_null', table: name, column: 'organization_id' },
        }] as never);
      }
      await knex('inst_task').insert({ id: 't2', title: 'T2', organization_id: null });
      await knex('sys_user_permission_set').insert({ id: 'ups1', user_id: 'u1', permission_set: 'inst_rep', organization_id: ORG });
      await knex('sys_sharing_rule').delete();
      await knex('sys_migration').where({ id: 'adr-0131-organization-ownership' }).delete();
    } finally {
      await driver.disconnect();
    }
  });
  const ceremony = async (n: string, ...argv: string[]) => {
    await run(MigrateOrganizationOwnership, '--out', join(dir, `plan-${n}.json`), '--json');
    return run(MigrateOrganizationOwnership, '--apply', '--backup-taken', '--plan-file', join(dir, `plan-${n}.json`),
      '--out', join(dir, `report-${n}.json`), ...argv);
  };

  it('resolves the installed app\'s permission set and completes, its own table included', async () => {
    install({ loads: true });
    const { payload, exitCode } = await ceremony('loads', '--json');
    expect(payload.report, JSON.stringify(payload).slice(0, 900)).toMatchObject({ complete: true, blocking: 0 });
    expect(payload.installedPackages).toEqual(READ());
    expect(exitCode).toBe(0);
    expect(await sql(db, "SELECT organization_id FROM inst_task WHERE id = 't2'")).toEqual([{ organization_id: ORG }]);
    expect((await sql(db, 'pragma table_info("inst_task")')).find((c) => c.name === 'organization_id').notnull).toBe(1);
  }, CASE_TIMEOUT_MS);

  it('completes while the app does not load and nobody holds its set, and a second run after it loads adds its constraint', async () => {
    const constraint = async () => (await sql(db, 'pragma table_info("inst_task")')).find((c) => c.name === 'organization_id').notnull;
    await sql(db, "DELETE FROM sys_user_permission_set WHERE id = 'ups1'");
    install({ loads: false });
    const first = await ceremony('first');
    expect(first.exitCode).toBe(0);
    expectNamed(first.printed);
    expect(first.printed).toContain('Run this command again once it loads.');
    expect(await sql(db, "SELECT organization_id FROM inst_task WHERE id = 't2'")).toEqual([{ organization_id: ORG }]);
    expect(await constraint()).toBe(0);

    install({ loads: true });
    expect((await ceremony('second')).exitCode).toBe(0);
    expect(await constraint()).toBe(1);
  }, CASE_TIMEOUT_MS);

  it('blocks on the grant while the app does not load, and says not to remove it', async () => {
    install({ loads: false });
    const { printed, exitCode } = await ceremony('unread');
    expect(exitCode).toBe(1);
    expectNamed(printed);
    expect(printed).toContain('get the package to load before you remove a grant, a binding or a rule a blocker names');
    expect(await sql(db, "SELECT permission_set FROM sys_user_permission_set WHERE id = 'ups1'")).toEqual([{ permission_set: 'inst_rep' }]);
  }, CASE_TIMEOUT_MS);
});

describe('where the installed apps were read from (#44990)', () => {
  it('unmapped-columns names the directory when it finds no app there and the object is not declared', async () => {
    // A run with another OS_HOME: nothing is unread, the ledger is just not the deployment's.
    const { payload, exitCode } = await run(MigrateUnmappedColumns, '--object', 'inst_task', '--json');
    expect(exitCode).toBe(1);
    expect(payload.code).toBe('OBJECT_NOT_FOUND');
    expect(payload.error).toContain(`Installed packages: none found in ${ledger}`);
    expect(payload.error).toContain('OS_HOME');
  }, CASE_TIMEOUT_MS);

  it('protocol --apply names an unread app that ships none of the forms before it moves one', async () => {
    install({ loads: false, manifest: { ...instManifest, forms: [], views: [] } });
    const { printed } = await run(MigrateProtocol, '--to', '19', '--apply', '--yes');
    expectNamed(printed);
    expect(printed.indexOf('this answer is INCOMPLETE')).toBeLessThan(printed.indexOf('Moving the stored forms'));
  }, CASE_TIMEOUT_MS);
});

describe('where no deployment is composed (#44990)', () => {
  it('names the recorded packages from a directory with no config and no compiled artifact, and does not say "in sync"', async () => {
    // One field on a table that a run with nothing composed still examines.
    install({ loads: true, manifest: {
      ...instManifest, objectExtensions: [{ extend: 'sys_metadata', fields: { inst_live: { name: 'inst_live', label: 'Live', type: 'text' } } }],
    } });
    await sql(db, 'ALTER TABLE sys_metadata ADD COLUMN inst_live varchar(255)');
    await sql(db, 'ALTER TABLE sys_metadata ADD COLUMN orphan varchar(255)');
    const artifactPath = process.env.OS_ARTIFACT_PATH!;
    process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'absent.json');
    const bare = join(dir, 'bare');
    mkdirSync(bare, { recursive: true });
    process.chdir(bare);
    try {
      const { payload } = await run(MigratePlan, '--json');
      expect(payload.installedPackages, JSON.stringify(payload).slice(0, 600)).toEqual({
        ledger, read: [], notRead: [expect.objectContaining({ id: INST, reason: 'not_registered' })],
      });
      const { printed } = await run(MigrateApply, '--yes');
      expect(printed).toContain(`The installed package ${INST}@1.4.0 was not examined`);
      expect(printed).toContain('does not cover a deployment that consists of installed apps alone');
      expect(printed).not.toContain('or install a version that loads');
      expect(printed).not.toContain('already in sync');
      // Nothing of an installed app is offered for a drop, or dropped.
      const { payload: applied } = await run(MigrateApply, '--allow-destructive', '--yes', '--json');
      expect(payload.keptInstalledColumns).toEqual([
        { table: 'sys_metadata', column: 'inst_live', package: INST, version: '1.4.0', reason: 'app_not_read' },
      ]);
      expect(payload.changes).toEqual([expect.objectContaining({ table: 'sys_metadata', column: 'orphan' })]);
      expect(applied.applied).toEqual([expect.objectContaining({ table: 'sys_metadata', column: 'orphan' })]);
      expect(await columnsOf('sys_metadata')).toContain('inst_live');
      expect(await columnsOf('hst_deal')).toContain('inst_score');
      expect(await columnsOf('inst_task')).toContain('legacy_note');
    } finally {
      process.env.OS_ARTIFACT_PATH = artifactPath;
    }
  }, CASE_TIMEOUT_MS);
});
