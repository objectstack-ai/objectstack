// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47834] `os migrate apply --allow-destructive` and the columns of fields that
 * people added in Studio.
 *
 * Such a field is declared by its `sys_metadata` row and by nothing else. Where
 * the row could not be read, or the command never read the table (a host that
 * brings its own `ObjectQLPlugin`), its column looked like one nobody uses, and
 * the command dropped it with its values.
 *
 * Real commands over copies of one SQLite file. `region__c` is the saved field,
 * with a value in it; `old_stage` is a column nothing declares.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { isExitSignal } from '../../utils/format.js';
import MigrateApply from './apply.js';
import MigratePlan from './plan.js';
import MigrateUnmappedColumns from './unmapped-columns.js';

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

const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CASE_TIMEOUT_MS = 180_000;
const APP = 'com.example.sav';
const DEAL = 'sav_deal';
const SAVED = { type: 'object_extension', name: DEAL, packageId: `${APP}.custom` };
const EVERYTHING = { state: 'read', reason: null, notRead: [], unservedObjects: [] };
const COMMAND = 'os migrate apply --allow-destructive';
const ENV_KEYS = ['OS_ARTIFACT_PATH', 'OS_DATABASE_URL', 'DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME', 'NODE_ENV',
  'OS_AUTH_SECRET', 'AUTH_SECRET', 'BETTER_AUTH_SECRET', 'OS_ENVIRONMENT_ID', 'OS_TELEMETRY_DB'] as const;
const savedEnv: Record<string, string | undefined> = {};
const savedCwd = process.cwd();

let dir: string;
let db: string;
let cases = 0;

async function sql(statement: string): Promise<any[]> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: db }, useNullAsDefault: true });
  try {
    return await (driver as any).knex.raw(statement);
  } finally {
    await driver.disconnect();
  }
}
const columns = async (): Promise<string[]> => (await sql(`pragma table_info("${DEAL}")`)).map((c) => c.name);
const schema = async (): Promise<unknown[]> => sql('SELECT type, name, sql FROM sqlite_master ORDER BY type, name');
const damage = (type = 'object_extension') => sql(`UPDATE sys_metadata SET metadata = '{broken' WHERE type = '${type}'`);

/** Every read of `sys_metadata` fails, as on a damaged table. */
async function whileStoreFails<T>(run: () => Promise<T>): Promise<T> {
  const { find } = SqlDriver.prototype;
  SqlDriver.prototype.find = async function (this: SqlDriver, object: string, ...rest: any[]) {
    if (object === 'sys_metadata') throw new Error('database disk image is malformed');
    return (find as any).call(this, object, ...rest);
  } as typeof find;
  try {
    return await run();
  } finally {
    SqlDriver.prototype.find = find;
  }
}

type Runnable = { run(argv: string[], opts: { root: string }): Promise<unknown> };

/** One run in this process: the `--json` document, the exit status, and what the human face printed. */
async function run(command: Runnable, ...argv: string[]): Promise<{ payload: any; exitCode: number; printed: string }> {
  const savedExit = process.exitCode;
  const swallow = ((_chunk: unknown, ...rest: unknown[]) => {
    (rest.find((a) => typeof a === 'function') as (() => void) | undefined)?.();
    return true;
  }) as typeof process.stdout.write;
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(swallow);
  vi.spyOn(process.stderr, 'write').mockImplementation(swallow);
  const spies = (['log', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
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
const DROP = ['--allow-destructive', '--yes'];

/** The host's config. `ownEngine` gives it an `ObjectQLPlugin` of its own, made by that expression. */
const writeHost = (ownEngine: boolean | string, more: Record<string, unknown> = {}): void => writeFileSync(join(dir, 'objectstack.config.ts'), [
  ...(ownEngine ? ["import { ObjectQLPlugin } from '@objectstack/objectql';"] : []),
  'export default {',
  `  manifest: { id: '${APP}', name: 'sav', namespace: 'sav', version: '1.0.0', type: 'app' },`,
  `  objects: [{ name: '${DEAL}', label: 'Deal', sharingModel: 'private', fields: ${JSON.stringify({ title: { type: 'text', label: 'Title' }, ...more })} }],`,
  ...(ownEngine ? [`  plugins: [${ownEngine === true ? 'new ObjectQLPlugin()' : ownEngine}],`] : []),
  '};',
  '',
].join('\n'));

beforeAll(async () => {
  for (const key of ENV_KEYS) { savedEnv[key] = process.env[key]; delete process.env[key]; }
  dir = mkdtempSync(join(tmpdir(), 'os-47834-'));
  process.env.NODE_ENV = 'production';
  process.env.OS_TELEMETRY_DB = '0';
  process.env.OS_HOME = join(dir, 'home');
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json'); // deliberately absent
  mkdirSync(join(dir, 'node_modules', '@objectstack'), { recursive: true });
  symlinkSync(
    resolve(dirname(createRequire(import.meta.url).resolve('@objectstack/objectql')), '..'),
    join(dir, 'node_modules', '@objectstack', 'objectql'), 'dir',
  );
  writeHost(false);
  process.chdir(dir);

  // The tables, then the saved field, then its column: what Studio leaves behind.
  db = join(dir, 'seeded.db');
  expect((await run(MigrateApply, '--yes')).exitCode).toBe(0);
  const row = (id: string, type: string, name: string, body: unknown) => sql(`INSERT INTO sys_metadata
    (id, type, name, package_id, state, version, created_at, updated_at, metadata) VALUES
    ('${id}', '${type}', '${name}', '${APP}.custom', 'active', 1, '2026-01-01', '2026-01-01', '${JSON.stringify(body)}')`);
  await row('m_ext', 'object_extension', DEAL, { extend: DEAL, fields: { region__c: { type: 'text', label: 'Region' } } });
  await row('m_view', 'view', `${DEAL}.mine`, {
    name: `${DEAL}.mine`, object: DEAL, viewKind: 'list', label: 'Mine',
    config: { type: 'grid', data: { provider: 'object', object: DEAL }, columns: [{ field: 'title' }] },
  });
  expect((await run(MigrateApply, '--yes')).exitCode).toBe(0);
  expect(await columns()).toContain('region__c');
  await sql(`ALTER TABLE ${DEAL} ADD COLUMN old_stage varchar(255)`);
  await sql(`INSERT INTO ${DEAL} (id, organization_id, title, region__c, old_stage) VALUES ('d1', 'org_q', 'D', 'EMEA', 'won')`);
}, CASE_TIMEOUT_MS);

afterAll(() => {
  process.chdir(savedCwd);
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  const copy = join(dir, `case-${cases += 1}.db`);
  copyFileSync(join(dir, 'seeded.db'), copy);
  db = copy;
});

const HOSTS = [['a host on the platform engine', false], ['a host with an ObjectQLPlugin of its own', true]] as const;

describe.each(HOSTS)('os migrate over fields added in Studio, %s (#47834)', (_name, ownEngine) => {
  beforeAll(() => writeHost(ownEngine));

  it('everything is read: the saved field is declared, and the column nothing declares is dropped as before', async () => {
    const plan = await run(MigratePlan, '--json');
    expect(plan.payload.savedChanges).toEqual(EVERYTHING);
    expect(plan.payload.changes.map((c: any) => c.op)).toEqual([{ type: 'drop_column', table: DEAL, column: 'old_stage' }]);

    const applied = await run(MigrateApply, ...DROP, '--json');
    expect(applied.exitCode).toBe(0);
    expect(applied.payload.applied).toHaveLength(1);
    expect(await columns()).not.toContain('old_stage');
    expect(await sql(`SELECT region__c FROM ${DEAL}`)).toEqual([{ region__c: 'EMEA' }]);
  }, CASE_TIMEOUT_MS);

  it('the saved row is damaged: the run is refused whole, names the row and writes nothing', async () => {
    await damage();
    const before = await schema();

    const refused = await run(MigrateApply, ...DROP, '--json');
    expect(refused.exitCode).toBe(1);
    expect(refused.payload).toMatchObject({
      message: 'refused_saved_changes_not_read', applied: [], created: [], savedChanges: { state: 'record_not_read', notRead: [SAVED] },
    });
    expect(refused.payload.skipped).toHaveLength(2);
    expect(await schema()).toEqual(before);
    expect(await sql(`SELECT region__c, old_stage FROM ${DEAL}`)).toEqual([{ region__c: 'EMEA', old_stage: 'won' }]);
  }, CASE_TIMEOUT_MS);

  it('sys_metadata cannot be read: the same', async () => {
    const before = await schema();
    const refused = await whileStoreFails(() => run(MigrateApply, ...DROP, '--json'));
    expect(refused.exitCode).toBe(1);
    expect(refused.payload).toMatchObject({ message: 'refused_saved_changes_not_read', savedChanges: { state: 'store_not_read', notRead: [] } });
    expect(await schema()).toEqual(before);
  }, CASE_TIMEOUT_MS);
});

describe('what the commands say while a saved definition is unread (#47834)', () => {
  beforeAll(() => writeHost(false));
  const NAMED = `1 definition(s) saved in Studio could not be read (object_extension '${DEAL}' of package ${APP}.custom)`;

  it('plan names the row, calls its answer incomplete and never offers the command', async () => {
    await sql(`CREATE UNIQUE INDEX uniq_${DEAL}_organization_id_old_stage ON ${DEAL} (organization_id, old_stage)`);
    await damage();
    const { printed, exitCode } = await run(MigratePlan);
    expect(exitCode).toBe(0);
    expect(printed).toContain(`This answer is INCOMPLETE: ${NAMED}`);
    expect(printed).toContain(`uniq_${DEAL}_organization_id_old_stage`);
    expect(printed).not.toContain(COMMAND);
    expect(printed).not.toContain('add --allow-destructive');
  }, CASE_TIMEOUT_MS);

  it('plan over an unreadable store says to restore it, not to delete anything', async () => {
    const { printed } = await whileStoreFails(() => run(MigratePlan));
    expect(printed).toContain('the changes saved in Studio (the table sys_metadata) could not be read');
    expect(printed).toContain('restore the database from a backup');
    expect(printed).not.toContain('Delete it');
    expect(printed).not.toContain(COMMAND);
  }, CASE_TIMEOUT_MS);

  it('apply refuses in the same words, and without the flag makes the other changes', async () => {
    await damage();
    const refused = await run(MigrateApply, ...DROP);
    expect(refused.exitCode).toBe(1);
    expect(refused.printed).toContain(`Refused: ${NAMED}`);

    await sql(`ALTER TABLE ${DEAL} DROP COLUMN title`);
    const applied = await run(MigrateApply, '--yes');
    expect(applied.exitCode).toBe(0);
    expect(applied.printed).not.toContain(COMMAND);
    expect(await columns()).toEqual(expect.arrayContaining(['title', 'region__c', 'old_stage']));
  }, CASE_TIMEOUT_MS);

  it('unmapped-columns lists the column, says why, and puts the drop after the repair', async () => {
    await damage();
    const { printed } = await run(MigrateUnmappedColumns, '--object', DEAL);
    expect(printed).toContain(NAMED);
    expect(printed).toContain(`once every change saved in Studio can be read, run "${COMMAND}"`);
    const { payload } = await run(MigrateUnmappedColumns, '--object', DEAL, '--json');
    expect(payload.savedChanges).toEqual({ ...EVERYTHING, state: 'record_not_read', notRead: [SAVED] });
  }, CASE_TIMEOUT_MS);

  it.each(['NULL', "''"])('an extension whose package_id is %s is not registered, so it is not read', async (id) => {
    await sql(`UPDATE sys_metadata SET package_id = ${id} WHERE id = 'm_ext'`);
    const refused = await run(MigrateApply, ...DROP, '--json');
    expect(refused.exitCode).toBe(1);
    expect(refused.payload.savedChanges).toEqual({ ...EVERYTHING, state: 'record_not_read', notRead: [{ ...SAVED, packageId: null }] });
    expect(await columns()).toContain('region__c');
  }, CASE_TIMEOUT_MS);

  it('a saved view that cannot be read declares no column, so nothing is refused', async () => {
    await damage('view');
    const applied = await run(MigrateApply, ...DROP, '--json');
    expect(applied.payload.savedChanges).toEqual(EVERYTHING);
    expect(applied.exitCode).toBe(0);
    expect(await columns()).not.toContain('old_stage');
  }, CASE_TIMEOUT_MS);
});

describe('a healthy database, and a host that does not read the changes saved in Studio (#47834)', () => {
  // An engine of a release before this reading has no answer on it.
  const OLDER = `(() => {
    const plugin = new ObjectQLPlugin();
    const init = plugin.init;
    plugin.init = async (ctx) => { await init.call(plugin, ctx); delete ctx.getService('objectql')[Symbol.for('objectstack.objectql.savedMetadata')]; };
    return plugin;
  })()`;

  // A protocol of a release before this reading counts the rows it left out and does not name them.
  const OLDER_PROTOCOL = `(() => {
    const plugin = new ObjectQLPlugin();
    const init = plugin.init;
    plugin.init = async (ctx) => {
      await init.call(plugin, ctx);
      const protocol = ctx.getService('protocol');
      const load = protocol.loadMetaFromDb.bind(protocol);
      protocol.loadMetaFromDb = async (options) => { const { notRead, unservedObjects, ...counts } = await load(options); return counts; };
    };
    return plugin;
  })()`;

  it.each([
    ['protocol_does_not_say', OLDER_PROTOCOL, 'Update @objectstack/metadata-protocol'],
    ['engine_does_not_say', OLDER, 'Update @objectstack/objectql'],
    ['hydration_off', "new ObjectQLPlugin({ environmentId: 'env_q', hydrateMetadataFromDb: false })", 'set hydrateMetadataFromDb: true'],
    ['hydration_off', "new ObjectQLPlugin({ environmentId: 'env_q' })", "in this kernel's own database"],
    ['no_protocol', 'new ObjectQLPlugin({ registerProtocol: false })', 'add createMetadataProtocolPlugin()'],
  ])('%s: refused, and the sentence says what ends it', async (reason, plugin, remedy) => {
    writeHost(plugin);
    const refused = await run(MigrateApply, ...DROP, '--json');
    expect(refused.exitCode).toBe(1);
    expect(refused.payload).toMatchObject({
      message: 'refused_saved_changes_not_read',
      savedChanges: { state: 'not_asked', reason, notRead: reason === 'engine_does_not_say' ? [] : [SAVED] },
    });
    expect(refused.payload.detail).toContain(remedy);
    expect(await sql(`SELECT region__c, old_stage FROM ${DEAL}`)).toEqual([{ region__c: 'EMEA', old_stage: 'won' }]);
  }, CASE_TIMEOUT_MS);

  it("a former organization's row is not the environment's, so it is not named", async () => {
    await sql('ALTER TABLE sys_metadata ADD COLUMN organization_id varchar(255)');
    await sql("UPDATE sys_metadata SET organization_id = 'org_q' WHERE id = 'm_ext'");
    writeHost("new ObjectQLPlugin({ environmentId: 'env_q' })");
    expect((await run(MigratePlan, '--json')).payload.savedChanges).toEqual(EVERYTHING);
  }, CASE_TIMEOUT_MS);

  it('the remedy ends it: with hydrateMetadataFromDb: true the saved field is part of the answer', async () => {
    writeHost("new ObjectQLPlugin({ environmentId: 'env_q', hydrateMetadataFromDb: true })");
    const applied = await run(MigrateApply, ...DROP, '--json');
    expect(applied.payload.savedChanges).toEqual(EVERYTHING);
    expect(applied.payload.applied).toHaveLength(1);
    expect(await columns()).toContain('region__c');
  }, CASE_TIMEOUT_MS);

  it.each([
    ["new ObjectQLPlugin({ environmentId: 'env_q' })"],
    ['new ObjectQLPlugin({ registerProtocol: false })'],
  ])('no field or object was saved there, so nothing is refused: %s', async (plugin) => {
    await sql("DELETE FROM sys_metadata WHERE type = 'object_extension'");
    await sql(`ALTER TABLE ${DEAL} DROP COLUMN region__c`);
    writeHost(plugin);
    const applied = await run(MigrateApply, ...DROP, '--json');
    expect(applied.payload.savedChanges).toEqual(EVERYTHING);
    expect(applied.exitCode).toBe(0);
    expect(await columns()).not.toContain('old_stage');
  }, CASE_TIMEOUT_MS);
});

describe('a whole object record an earlier release saved over an app\'s object (#47834)', () => {
  beforeAll(() => writeHost(false));
  const field = (label: string, more = {}) => ({ type: 'text', label, ...more });
  const saveObject = (metadata: string) => sql(`INSERT INTO sys_metadata (id, type, name, state, version, created_at, updated_at, metadata)
    VALUES ('m_obj', 'object', '${DEAL}', 'active', 1, '2026-01-01', '2026-01-01', '${metadata}')`);
  beforeEach(async () => {
    await saveObject(JSON.stringify({ name: DEAL, label: 'Deal', fields: { title: field('Title'), zone: field('Zone', { unique: true }), tier__c: field('Tier') } }));
    await sql(`ALTER TABLE ${DEAL} ADD COLUMN zone text`);
    await sql(`ALTER TABLE ${DEAL} ADD COLUMN tier__c text`);
    await sql(`CREATE UNIQUE INDEX uniq_${DEAL}_organization_id_zone ON ${DEAL} (organization_id, zone)`);
    await sql(`UPDATE ${DEAL} SET zone = 'north', tier__c = 'gold'`);
  });
  const KEPT = (...names: string[]) => names.map((column) => expect.objectContaining({ table: DEAL, column }));

  it('its columns and their index are kept and named, and the column nothing declares is dropped', async () => {
    const applied = await run(MigrateApply, ...DROP, '--json');
    expect(applied.exitCode).toBe(0);
    expect(applied.payload.savedChanges.unservedObjects).toEqual([{ name: DEAL, packageId: null, fields: ['title', 'zone', 'tier__c'] }]);
    expect(applied.payload.keptSavedFields).toHaveLength(3);
    expect(applied.payload.keptSavedFields).toEqual(expect.arrayContaining([
      ...KEPT('zone', 'tier__c'), { table: DEAL, column: 'zone', index: `uniq_${DEAL}_organization_id_zone`, object: DEAL },
    ]));
    expect(applied.payload.applied).toHaveLength(1);
    expect(await sql(`SELECT region__c, zone, tier__c FROM ${DEAL}`)).toEqual([{ region__c: 'EMEA', zone: 'north', tier__c: 'gold' }]);
    expect(await columns()).not.toContain('old_stage');
    expect(JSON.stringify(await schema())).toContain(`uniq_${DEAL}_organization_id_zone`);

    const { printed } = await run(MigratePlan);
    expect(printed).toContain('The record is not damaged');
    expect(printed).toContain('Nothing to migrate. 3 column(s) and index(es) of saved fields are kept');
    expect(printed).not.toContain(COMMAND);
  }, CASE_TIMEOUT_MS);

  it('the keeping ends for a field that the customization package or the app declares', async () => {
    await sql(`UPDATE sys_metadata SET metadata = '${JSON.stringify({ extend: DEAL, fields: { region__c: field('Region'), tier__c: field('Tier') } })}' WHERE id = 'm_ext'`);
    expect((await run(MigratePlan, '--json')).payload.keptSavedFields).toEqual(KEPT('zone', 'zone'));
    writeHost(false, { zone: field('Zone', { unique: true }) });
    try {
      const { payload } = await run(MigratePlan, '--json');
      expect(payload.keptSavedFields).toEqual([]);
      expect(payload.changes.map((c: any) => c.column)).toEqual(['old_stage']);
    } finally {
      writeHost(false);
    }
  }, CASE_TIMEOUT_MS);

  it('a record that does not parse says nothing about its fields, so the run is refused', async () => {
    await sql("UPDATE sys_metadata SET metadata = '{broken' WHERE id = 'm_obj'");
    const refused = await run(MigrateApply, ...DROP, '--json');
    expect(refused.payload).toMatchObject({
      message: 'refused_saved_changes_not_read', savedChanges: { notRead: [{ type: 'object', name: DEAL, packageId: null }] },
    });
    expect(await columns()).toEqual(expect.arrayContaining(['zone', 'tier__c', 'old_stage']));
  }, CASE_TIMEOUT_MS);

  it('unmapped-columns reads the values to copy, and does not say that apply drops the columns', async () => {
    const { printed } = await run(MigrateUnmappedColumns, '--object', DEAL);
    expect(printed).toMatch(/zone {2}.*its column stays/);
    expect(printed).toContain('north');
    expect(printed).not.toContain(COMMAND);
  }, CASE_TIMEOUT_MS);
});
