// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47248] The dry run of the `os migrate` commands that rewrite rows
 * (`rewritingBoot`) on a Turso REMOTE database: a real `sqld` reached as
 * `libsql://127.0.0.1:<port>?tls=0`, the transport every hosted tenant uses.
 *
 * Before, each of these dry runs was refused at its boot (`Deferred schema DDL
 * is not supported by the Turso REMOTE transport`) while `--apply` ran, so
 * `os migrate owning-companies --apply`, which a second run does not undo,
 * was the only run there and nobody could read its counts first.
 *
 * What holds now, each claim read back through a SECOND libSQL connection:
 *
 *  - every such dry run answers, says in both faces that the schema sync was
 *    skipped ([#46134]), and leaves the database as it was, a stored
 *    datetime in a spelling a remote schema sync would rewrite included;
 *  - the companies `owning-companies` counts are the ones `--apply` writes;
 *  - where the database lacks a column this release declares, both modes end
 *    with an error, say that the schema sync was skipped, and write nothing.
 *
 * It needs a `sqld` binary, so it is skipped unless `OS_TEST_SQLD_BIN` names
 * one (`organization-ownership.remote-face.integration.test.ts` says how to get
 * one). CI has none: there `owning-companies.remote-posture.test.ts` pins the
 * posture without a database.
 *
 *     OS_TEST_SQLD_BIN=/path/to/sqld pnpm --filter @objectstack/cli exec \
 *       vitest run --project integration src/commands/migrate/owning-companies.remote-face.integration.test.ts
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from '@oclif/core';
import { TursoDriver } from '@objectstack/driver-turso';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
import { isExitSignal } from '../../utils/format.js';
import { isStdoutReserved } from '../../utils/json-stdout.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateBlankMultiValues from './blank-multi-values.js';
import MigrateBlankSingleValues from './blank-single-values.js';
import MigrateFilesToReferences from './files-to-references.js';
import MigrateOptionCodes from './option-codes.js';
import MigrateOwningCompanies from './owning-companies.js';
import MigrateRecomputeBaseQuantities from './recompute-base-quantities.js';
import MigrateRecomputeHomeAmounts from './recompute-home-amounts.js';
import MigrateRecordCurrencyCodes from './record-currency-codes.js';
import MigrateStoredExpressions from './stored-expressions.js';
import MigrateSummaryNulls from './summary-nulls.js';
import MigrateTextScalars from './text-scalars.js';
import MigrateUnitCodes from './unit-codes.js';
import MigrateValueShapes from './value-shapes.js';

// Paid at module load, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/runtime';
import '@objectstack/objectql';
import '@objectstack/cloud-connection';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/service-storage';
import '@objectstack/spec/migrations';
import '@objectstack/platform-objects/system';
import '@objectstack/driver-sql';

const SQLD = process.env.OS_TEST_SQLD_BIN;
const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CASE_TIMEOUT_MS = 240_000;
const ORG = 'org_os47248';
/** Not the canonical spelling: a remote schema sync rewrites it in place. */
const OLD = '2025-02-02 03:04:05';

type CommandClass = { run(argv: string[], opts: { root: string }): Promise<unknown> } & typeof Command;
type Rows = Array<Record<string, unknown>>;
type Exec = (sql: string, args?: unknown[]) => Promise<Rows>;

const text = (more = {}) => ({ type: 'text', ...more });
const lookup = (reference: string) => ({ type: 'lookup', reference });
const code = text({ valueDomain: 'iso_4217_currency' });
const app = {
  manifest: { id: 'com.example.os47248', name: 'os47248', version: '1.0.0', type: 'app', namespace: 'rdr' },
  objects: [
    { name: 'rdr_account', label: 'Account', fields: { title: text() } },
    { name: 'rdr_order', label: 'Order', owningCompany: { inheritFrom: ['contract'] }, fields: { title: text(), contract: lookup('rdr_contract') } },
    { name: 'rdr_contract', label: 'Contract', fields: { title: text() } },
    { name: 'rdr_bill', label: 'Bill', owningCompany: { inheritFrom: ['order'] }, fields: {
      title: text(), order: lookup('rdr_order'), currency_code: code, billed_on: { type: 'date' },
      amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code',
        homeAmount: { field: 'amount_home', rateDate: 'billed_on', rateField: 'amount_rate' } } },
      amount_home: { type: 'currency', readonly: true }, amount_rate: { type: 'number', readonly: true },
    } },
    { name: 'rdr_line', label: 'Line', fields: {
      quantity: { type: 'number', scale: 5, unitConfig: { unitMode: 'record', unitField: 'unit_code',
        baseQuantity: { field: 'base_quantity', factorField: 'per_pack', factorUsedField: 'base_factor' } } },
      unit_code: text(), per_pack: { type: 'number', scale: 5 },
      base_quantity: { type: 'number', scale: 3, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
      base_factor: { type: 'number', scale: 12, readonly: true },
    } },
    { name: 'rdr_material', label: 'Material', fields: { base_uom: text({ unitConfig: { unitMode: 'code' } }) } },
    { name: 'rdr_site', label: 'Site', fields: {
      title: text(),
      level: { type: 'select', options: [{ label: 'Yes', value: 'true' }] },
      status: { type: 'select', options: [{ label: 'Open', value: 'open' }] },
      tags: { type: 'multiselect', options: [{ label: 'A', value: 'a' }] },
      geo: { type: 'location' }, photo: { type: 'image' }, met: { type: 'datetime' },
      qty: { type: 'number' }, twice: { type: 'number', expression: { source: 'record.qty * 2', dialect: 'cel' } },
      item_count: { type: 'summary', summaryOperations: { object: 'rdr_item', field: 'id', function: 'count' } },
    } },
    { name: 'rdr_item', label: 'Item', fields: { title: text(), parent: { ...lookup('rdr_site'), type: 'master_detail' } } },
  ],
};

/** Every command that boots through `rewritingBoot`, with the flags it needs here and a sign that it found what is stored. */
const COMMANDS: Array<{ name: string; command: CommandClass; argv?: string[]; finds?: RegExp }> = [
  { name: 'owning-companies', command: MigrateOwningCompanies as CommandClass, finds: /"decided":4\b/ },
  { name: 'blank-multi-values', command: MigrateBlankMultiValues as CommandClass, finds: /"field":"tags"/ },
  { name: 'blank-single-values', command: MigrateBlankSingleValues as CommandClass, finds: /"field":"status"/ },
  { name: 'option-codes', command: MigrateOptionCodes as CommandClass, finds: /"field":"level"/ },
  { name: 'text-scalars', command: MigrateTextScalars as CommandClass },
  { name: 'summary-nulls', command: MigrateSummaryNulls as CommandClass, finds: /"field":"item_count"/ },
  { name: 'stored-expressions', command: MigrateStoredExpressions as CommandClass, finds: /"field":"twice"/ },
  { name: 'value-shapes', command: MigrateValueShapes as CommandClass, finds: /"field":"geo"/ },
  { name: 'files-to-references', command: MigrateFilesToReferences as CommandClass },
  { name: 'recompute-base-quantities', command: MigrateRecomputeBaseQuantities as CommandClass, argv: ['--object', 'rdr_line'], finds: /"scannedRecords":1\b/ },
  { name: 'recompute-home-amounts', command: MigrateRecomputeHomeAmounts as CommandClass, argv: ['--object', 'rdr_bill'], finds: /"scannedRecords":1\b/ },
  { name: 'record-currency-codes', command: MigrateRecordCurrencyCodes as CommandClass, argv: ['--object', 'rdr_bill', '--field', 'amount', '--code', 'USD'], finds: /"codeless":1\b/ },
  { name: 'unit-codes', command: MigrateUnitCodes as CommandClass, argv: ['--object', 'rdr_material', '--field', 'base_uom', '--map-file', 'units.json'], finds: /"mapped":1\b/ },
];

let dir: string;
let server: ChildProcess | undefined;
let url: string;
const savedCwd = process.cwd();
const savedEnv: Record<string, string | undefined> = {};
/** Env that would point a boot somewhere other than the fixture, or change what it composes. */
const ENV_KEYS = ['OS_DATABASE_URL', 'DATABASE_URL', 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'OS_DATABASE_AUTH_TOKEN', 'OS_DATABASE_DRIVER',
  'OS_HOME', 'OS_ARTIFACT_PATH', 'OS_TELEMETRY_DB', 'OS_SKIP_SCHEMA_SYNC', 'OS_ENVIRONMENT_ID', 'NODE_ENV', 'OS_AUTH_SECRET', 'AUTH_SECRET', 'BETTER_AUTH_SECRET'] as const;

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
async function remote<T>(use: (exec: Exec) => Promise<T>): Promise<T> {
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

/** The real command in this process: its `--json` document, or what the human face printed. */
async function run(command: CommandClass, ...argv: string[]): Promise<{ payload: any; exitCode: number; printed: string }> {
  // A `--json` boot that failed keeps stdout reserved for good, and this case's document would go unread.
  expect(isStdoutReserved(), 'an earlier case\'s --json boot failed and left stdout reserved').toBe(false);
  const swallow = ((_chunk: unknown, ...rest: unknown[]) => {
    const cb = rest.find((a) => typeof a === 'function') as (() => void) | undefined;
    if (cb) cb();
    return true;
  }) as typeof process.stdout.write;
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(swallow);
  vi.spyOn(process.stderr, 'write').mockImplementation(swallow);
  const said: string[] = [];
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => { said.push(parts.map(String).join(' ')); });
  }
  let exitCode = 0;
  process.chdir(dir);
  try {
    try {
      await command.run([...argv, '--database-url', url], { root: CLI_ROOT });
    } catch (error) {
      if (!isExitSignal(error)) throw error;
      exitCode = (error as { oclif?: { exit?: number } }).oclif?.exit ?? 1;
    }
    const out = stdout.mock.calls.map((c) => String(c[0])).join('').trim();
    let payload: any = null;
    if (argv.includes('--json')) {
      try { payload = JSON.parse(out); } catch { payload = { unparsed: out.slice(-600) }; }
    }
    return { payload, exitCode, printed: said.join('\n') };
  } finally {
    process.chdir(savedCwd);
    vi.restoreAllMocks();
  }
}

beforeAll(async () => {
  if (!SQLD) return;
  for (const key of ENV_KEYS) { savedEnv[key] = process.env[key]; delete process.env[key]; }
  dir = mkdtempSync(join(tmpdir(), 'os-47248-remote-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  Object.assign(process.env, {
    NODE_ENV: 'production', OS_TELEMETRY_DB: '0', OS_HOME: join(dir, 'home'), OS_ARTIFACT_PATH: join(dir, 'dist', 'objectstack.json'),
    // The business units come with the auth and sharing services.
    OS_AUTH_SECRET: 'owning-companies-remote-'.padEnd(40, 'x'),
  });
  writeFileSync(join(dir, 'dist', 'objectstack.json'), JSON.stringify(app));
  writeFileSync(join(dir, 'units.json'), JSON.stringify({ kg: 'KGM' }));

  const port = await freePort();
  server = spawn(SQLD, ['-d', join(dir, 'sqld'), '--http-listen-addr', `127.0.0.1:${port}`], { stdio: 'ignore' });
  for (let i = 0; i < 300; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  url = `libsql://127.0.0.1:${port}?tls=0`;

  // What the served deployment left: its own syncing boot, then rows from before the fields were declared.
  const served = await bootSchemaStack({
    jsonOutput: false, databaseUrl: url, projectRoot: dir, composeHostStack: true, composeServedPlatform: true, hydrateMetadata: false,
    extraPlugins: await buildDataMigrationPlugins({ settings: true, audit: true }),
  });
  await served.shutdown();
  await remote(async (exec) => {
    const insert = (table: string, row: Record<string, unknown>) => exec(
      `INSERT INTO "${table}" (${Object.keys(row).map((k) => `"${k}"`).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row));
    await insert('sys_organization', { id: ORG, name: 'Group', slug: 'group' });
    for (const [id, parent] of [['group', null], ['east', 'group'], ['south', 'group']] as const) {
      await insert('sys_business_unit', { id, name: id.toUpperCase(), kind: 'company', parent_business_unit_id: parent, organization_id: ORG });
    }
    for (const [id, unit] of [['zhang', 'east'], ['chen', 'south']] as const) {
      await insert('sys_user', { id, name: id, email: `${id}@example.com`, primary_business_unit_id: unit });
    }
    const old = { organization_id: ORG, created_at: OLD, updated_at: OLD };
    await insert('rdr_account', { id: 'acc', title: 'acc', owner_id: 'zhang', ...old });
    await insert('rdr_contract', { id: 'con', title: 'con', owner_id: 'chen', ...old });
    // Each of these two takes its source's company, not its owner's.
    await insert('rdr_order', { id: 'ord', title: 'ord', owner_id: 'zhang', contract: 'con', ...old });
    await insert('rdr_bill', { id: 'bill', title: 'bill', owner_id: 'zhang', order: 'ord', amount: 100, billed_on: '2026-02-01', ...old });
    await insert('rdr_line', { id: 'l1', quantity: 1500, unit_code: 'GRM', ...old });
    await insert('rdr_material', { id: 'm1', base_uom: 'kg', ...old });
    await insert('rdr_site', { id: 's1', title: 'HQ', level: '1.0', status: '', tags: '[]', geo: '{"latitude":1,"longitude":2}', met: OLD, qty: 2, ...old });
    await exec('UPDATE rdr_site SET twice = NULL, item_count = NULL');
  });
}, CASE_TIMEOUT_MS);

afterAll(() => {
  server?.kill();
  if (!SQLD) return;
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!SQLD)('a dry run on a Turso REMOTE database (sqld)', () => {
  for (const { name, command, argv = [], finds } of COMMANDS) {
    it(`${name}: answers, and leaves the database as it was`, async () => {
      const before = await dump();
      expect(before.rdr_site![0]!.met).toBe(OLD);
      const { payload } = await run(command, ...argv, '--json');
      expect(payload, JSON.stringify(payload).slice(0, 800)).not.toHaveProperty('error');
      if (finds) expect(JSON.stringify(payload)).toMatch(finds);
      // [#46134] Every one of them says in both faces that its boot skipped the schema sync.
      expect(payload).toMatchObject({ schemaSync: 'skipped' });
      const { printed } = await run(command, ...argv);
      expect(printed).toContain('Schema sync was SKIPPED');
      expect(await dump()).toEqual(before);
    }, CASE_TIMEOUT_MS);
  }

  it('owning-companies, human face: says that the schema sync was skipped, and how many records would get a company', async () => {
    const { printed, exitCode } = await run(MigrateOwningCompanies as CommandClass);
    expect(exitCode, printed.slice(-1500)).toBe(0);
    expect(printed).toContain('Schema sync was SKIPPED');
    expect(printed).toContain('Dry run only: 4 record(s) would get a company.');
  }, CASE_TIMEOUT_MS);

  it.each([['the dry run', []], ['--apply', ['--apply', '--yes']]] as Array<[string, string[]]>)(
    'owning-companies, %s over a database without a declared company column: an error that says why, and no write', async (_mode, argv) => {
      await remote((exec) => exec('ALTER TABLE rdr_item DROP COLUMN owning_company_id'));
      try {
        const before = await dump();
        const { payload, exitCode } = await run(MigrateOwningCompanies as CommandClass, ...argv, '--json');
        expect(payload).toMatchObject({ error: expect.stringContaining('rdr_item'), schemaSync: 'skipped' });
        expect(exitCode).toBe(1);
        expect(await dump()).toEqual(before);
      } finally {
        await remote((exec) => exec('ALTER TABLE rdr_item ADD COLUMN owning_company_id TEXT'));
      }
    }, CASE_TIMEOUT_MS);

  // Last: it writes.
  it('owning-companies --apply writes the companies the dry run counted', async () => {
    const counted = (report: any): Record<string, Record<string, number>> => Object.fromEntries(report.organizations.flatMap((org: any) =>
      org.objects.filter((o: any) => o.decided > 0).map((o: any) => [o.object, Object.fromEntries(o.companies.map((c: any) => [c.companyId, c.records]))])));
    const dry = await run(MigrateOwningCompanies as CommandClass, '--json');
    expect(dry.payload).toMatchObject({ schemaSync: 'skipped', report: { applied: false, decided: 4 } });
    expect(counted(dry.payload.report)).toEqual({
      rdr_account: { east: 1 }, rdr_contract: { south: 1 }, rdr_order: { south: 1 }, rdr_bill: { south: 1 },
    });

    const applied = await run(MigrateOwningCompanies as CommandClass, '--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ schemaSync: 'skipped', report: { applied: true, written: 4 } });
    const stored = await dump();
    const written: Record<string, Record<string, number>> = {};
    for (const [table, rows] of Object.entries(stored).filter(([name]) => name.startsWith('rdr_'))) {
      for (const { owning_company_id: company } of rows) {
        if (typeof company !== 'string') continue;
        (written[table] ??= {})[company] = (written[table]?.[company] ?? 0) + 1;
      }
    }
    expect(written).toEqual(counted(dry.payload.report));
  }, CASE_TIMEOUT_MS);
});
