// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46124] The `os migrate` data commands on a deployment that consists of
 * INSTALLED apps alone: a directory with no `objectstack.config.ts` and no
 * compiled artifact, one app in the install ledger, and a database holding the
 * platform's tables and that app's.
 *
 * - Each command reads the installed app's object, where it was refused with
 *   "Run os build in your project root first".
 * - Each dry run leaves the database (schema and rows), the install ledger and
 *   the directory it runs from as they were.
 * - `--apply` rewrites the installed app's rows.
 *
 * `multi-value-columns` is read by its own tests alone
 * (`multi-value-columns.no-auto-run.test.ts`), so its case is in
 * `multi-value-columns.installed-apps.integration.test.ts`.
 *
 * The commands that plan tables (`plan`, `apply`, `unmapped-columns`) still
 * compose nothing there: `installed-packages-44990.integration.test.ts`.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from '@oclif/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { isExitSignal } from '../../utils/format.js';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import BlankMultiValues from './blank-multi-values.js';
import BlankSingleValues from './blank-single-values.js';
import Duplicates from './duplicates.js';
import FilesToReferences from './files-to-references.js';
import OptionCodes from './option-codes.js';
import RecomputeBaseQuantities from './recompute-base-quantities.js';
import RecomputeHomeAmounts from './recompute-home-amounts.js';
import RecordCurrencyCodes from './record-currency-codes.js';
import StoredExpressions from './stored-expressions.js';
import SummaryNulls from './summary-nulls.js';
import TextScalars from './text-scalars.js';
import UnitCodes from './unit-codes.js';
import ValueShapes from './value-shapes.js';

// Pay the first transform of these dist-resolved workspace deps at MODULE LOAD:
// the commands reach them through dynamic `import()`s inside `run()`, which
// vitest clocks (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import '@objectstack/objectql';
import '@objectstack/platform-objects/plugin';
import '@objectstack/platform-objects/system';
import '@objectstack/service-datasource';
import '@objectstack/cloud-connection';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/spec/migrations';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-settings';
import '@objectstack/service-storage';

const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CASE_TIMEOUT_MS = 240_000;
const APP = 'com.example.alone';
const ORG = 'org_alone';

const text = (name: string) => ({ name, label: name, type: 'text' });
const manifest = {
  id: APP, name: 'alone', version: '2.1.0', type: 'app', namespace: 'alone',
  objects: [
    {
      name: 'alone_place', label: 'Place', fields: {
        title: text('title'),
        kind: { name: 'kind', label: 'Kind', type: 'select', options: [{ label: 'One', value: 'one' }] },
        tags: { name: 'tags', label: 'Tags', type: 'multiselect', options: [{ label: 'A', value: 'a' }] },
        spot: { name: 'spot', label: 'Spot', type: 'location' },
        photo: { name: 'photo', label: 'Photo', type: 'image' },
        serial: { ...text('serial'), unique: true },
      },
    },
    {
      name: 'alone_line', label: 'Line', fields: {
        quantity: { name: 'quantity', label: 'Quantity', type: 'number', scale: 5, unitConfig: {
          unitMode: 'record', unitField: 'unit_code',
          baseQuantity: { field: 'base_quantity', factorField: 'units_per_pack', factorUsedField: 'base_factor' },
        } },
        unit_code: text('unit_code'),
        units_per_pack: { name: 'units_per_pack', label: 'Units per pack', type: 'number', scale: 5 },
        base_quantity: { name: 'base_quantity', label: 'Base quantity', type: 'number', scale: 3, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
        base_factor: { name: 'base_factor', label: 'Base factor', type: 'number', scale: 12, readonly: true },
      },
    },
    {
      name: 'alone_invoice', label: 'Invoice', fields: {
        currency_code: { name: 'currency_code', label: 'Currency', type: 'text', valueDomain: 'iso_4217_currency' },
        invoice_date: { name: 'invoice_date', label: 'Invoice date', type: 'date' },
        amount: { name: 'amount', label: 'Amount', type: 'currency', currencyConfig: {
          currencyMode: 'record', currencyField: 'currency_code',
          homeAmount: { field: 'amount_home', rateDate: 'invoice_date', rateField: 'amount_rate' },
        } },
        amount_home: { name: 'amount_home', label: 'Amount (home)', type: 'currency', readonly: true },
        amount_rate: { name: 'amount_rate', label: 'Rate', type: 'number', readonly: true },
      },
    },
    {
      name: 'alone_deal', label: 'Deal', fields: {
        title: text('title'),
        currency_code: { name: 'currency_code', label: 'Currency', type: 'text', valueDomain: 'iso_4217_currency' },
        amount: { name: 'amount', label: 'Amount', type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
      },
    },
    {
      name: 'alone_material', label: 'Material', fields: {
        base_uom: { name: 'base_uom', label: 'Base unit', type: 'text', unitConfig: { unitMode: 'code' } },
      },
    },
  ],
};

let dir: string;
let home: string;
let empty: string;
let seeded: string;
let db: string;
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

type CommandClass = { run(argv: string[], opts: { root: string }): Promise<unknown> } & typeof Command;

/** One run in this process: the `--json` document, the exit status, and what the human face printed. */
async function run(command: CommandClass, ...argv: string[]): Promise<{ payload: any; exitCode: number; printed: string }> {
  const swallow = ((_chunk: unknown, ...rest: unknown[]) => {
    const cb = rest.find((a) => typeof a === 'function') as (() => void) | undefined;
    if (cb) cb();
    return true;
  }) as typeof process.stdout.write;
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(swallow);
  vi.spyOn(process.stderr, 'write').mockImplementation(swallow);
  const spies = (['log', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
  let exitCode = 0;
  try {
    try {
      await command.run([...argv, '--database-url', `file:${db}`], { root: CLI_ROOT });
    } catch (error) {
      if (!isExitSignal(error)) throw error;
      exitCode = (error as { oclif?: { exit?: number } }).oclif?.exit ?? 1;
    }
    const out = stdout.mock.calls.map((c) => String(c[0])).join('').trim();
    let payload: any;
    try { payload = JSON.parse(out); } catch { payload = { unparsed: out.slice(-400) }; }
    const printed = spies.flatMap((s) => s.mock.calls).map((c) => c.map(String).join(' ')).join('\n').replace(/\u001b\[[0-9;]*m/g, '');
    return { payload, exitCode, printed };
  } finally {
    vi.restoreAllMocks();
  }
}

/** Every table's statement and rows: what a dry run may not change. */
async function contents(file: string): Promise<Record<string, unknown>> {
  const schema = await sql(file, 'SELECT name, type, sql FROM sqlite_master ORDER BY type, name');
  const out: Record<string, unknown> = { schema };
  for (const { name, type } of schema) {
    if (type === 'table') out[name] = await sql(file, `SELECT * FROM "${name}"`);
  }
  return out;
}

/** The files of the deployment's home, with their text. */
const files = (root: string): string[] => (readdirSync(root, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name))
  .sort()
  .map((file) => `${file}\n${readFileSync(file, 'utf8')}`);

beforeAll(async () => {
  for (const key of ENV_KEYS) { savedEnv[key] = process.env[key]; delete process.env[key]; }
  dir = mkdtempSync(join(tmpdir(), 'os-installs-only-'));
  empty = join(dir, 'empty');
  home = join(dir, 'home');
  mkdirSync(join(dir, 'dist'), { recursive: true });
  mkdirSync(empty, { recursive: true });
  mkdirSync(join(home, 'installed-packages'), { recursive: true });
  process.env.NODE_ENV = 'production';
  process.env.OS_AUTH_SECRET = 'installs-only-'.padEnd(40, 'x');
  process.env.OS_HOME = home;

  // What the served deployment left: the platform's tables and the app's.
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify({
    manifest: { id: 'com.example.alonebundle', name: 'alonebundle', version: '1.0.0', type: 'app' }, packages: [{ manifest }],
  }));
  seeded = join(dir, 'seeded.db');
  const seed = await bootSchemaStack({
    jsonOutput: false, databaseUrl: `file:${seeded}`, projectRoot: dir, composeHostStack: true, hydrateMetadata: false,
    extraPlugins: await buildDataMigrationPlugins({ settings: true, audit: true }),
  });
  await seed.shutdown();
  // No project from here on: the app is in the install ledger alone.
  delete process.env.OS_ARTIFACT_PATH;
  writeFileSync(join(home, 'installed-packages', `${APP}.json`), JSON.stringify({
    packageId: APP, versionId: '2.1.0', manifestId: APP, version: '2.1.0', manifest,
    installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin', withSampleData: false,
  }));

  await sql(seeded, `INSERT INTO alone_place (id, title, kind, tags, organization_id) VALUES ('p1', 'Dock', '', '[]', '${ORG}')`);
  await sql(seeded, `INSERT INTO alone_deal (id, title, amount, organization_id) VALUES ('d1', 'Deal', 50, '${ORG}')`);
  await sql(seeded, `INSERT INTO alone_line (id, quantity, unit_code, organization_id) VALUES ('l1', 1500, 'GRM', '${ORG}')`);
  await sql(seeded, `INSERT INTO alone_material (id, base_uom, organization_id) VALUES ('m1', 'kg', '${ORG}')`);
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
  process.chdir(empty);
  db = join(dir, `case-${cases += 1}.db`);
  copyFileSync(seeded, db);
});
afterEach(() => process.chdir(savedCwd));

const scanned = (payload: any): string[] => (payload.report ?? payload.scan)?.scannedObjects ?? [];
const COMMANDS: Array<{ name: string; command: CommandClass; argv: string[]; /** `false`: it always answers in JSON and has no such flag. */ json?: false; reads: (payload: any) => void }> = [
  { name: 'blank-multi-values', command: BlankMultiValues, argv: [], reads: (p) => expect(p.report.columns).toEqual([expect.objectContaining({ object: 'alone_place', field: 'tags' })]) },
  { name: 'blank-single-values', command: BlankSingleValues, argv: [], reads: (p) => expect(p.report.columns).toEqual([expect.objectContaining({ object: 'alone_place', field: 'kind' })]) },
  { name: 'option-codes', command: OptionCodes, argv: [], reads: (p) => expect(scanned(p)).toContain('alone_place') },
  { name: 'text-scalars', command: TextScalars, argv: [], reads: (p) => expect(scanned(p)).toContain('alone_place') },
  { name: 'summary-nulls', command: SummaryNulls, argv: [], reads: (p) => expect(p.incomplete).toBeNull() },
  { name: 'stored-expressions', command: StoredExpressions, argv: [], reads: (p) => expect(p.incomplete).toBeNull() },
  { name: 'value-shapes', command: ValueShapes, argv: [], reads: (p) => expect(scanned(p)).toContain('alone_place') },
  { name: 'files-to-references', command: FilesToReferences, argv: [], reads: (p) => expect(p.verify.scannedObjects).toContain('alone_place') },
  { name: 'recompute-base-quantities', command: RecomputeBaseQuantities, argv: ['--object', 'alone_line'], reads: (p) => expect(p.report.object).toBe('alone_line') },
  { name: 'recompute-home-amounts', command: RecomputeHomeAmounts, argv: ['--object', 'alone_invoice'], reads: (p) => expect(p.report.object).toBe('alone_invoice') },
  { name: 'record-currency-codes', command: RecordCurrencyCodes, argv: ['--object', 'alone_deal', '--field', 'amount', '--code', 'USD'], reads: (p) => expect(p.report.object).toBe('alone_deal') },
  { name: 'unit-codes', command: UnitCodes, argv: ['--object', 'alone_material', '--field', 'base_uom'], reads: (p) => expect(p.report.object).toBe('alone_material') },
  { name: 'duplicates', command: Duplicates, argv: ['--object', 'alone_place'], json: false, reads: (p) => expect(p.summary.objectsScanned).toBe(1) },
];

describe('a data command on a deployment of installed apps alone', () => {
  it.each(COMMANDS)('$name: a dry run reads the installed app and changes nothing', async ({ command, argv, json, reads }) => {
    const before = { rows: await contents(db), home: files(home) };
    const { payload, exitCode } = await run(command, ...argv, ...(json === false ? [] : ['--json']));
    expect(payload).toMatchObject({ installedPackages: { read: [{ id: APP, version: '2.1.0' }], notRead: [] }, incomplete: null });
    reads(payload);
    expect(exitCode).toBe(0);
    expect(await contents(db)).toEqual(before.rows);
    expect(files(home)).toEqual(before.home);
    expect(readdirSync(empty)).toEqual([]);
  }, CASE_TIMEOUT_MS);

  it('--apply rewrites the installed app\'s rows', async () => {
    const cleared = await run(BlankMultiValues, '--apply', '--yes', '--json');
    expect(cleared.payload).toMatchObject({ incomplete: null, report: { cleared: 1 } });
    expect(cleared.exitCode).toBe(0);
    const coded = await run(RecordCurrencyCodes, '--object', 'alone_deal', '--field', 'amount', '--code', 'USD', '--apply', '--yes', '--json');
    expect(coded.exitCode).toBe(0);
    expect(await sql(db, "SELECT tags FROM alone_place WHERE id = 'p1'")).toEqual([{ tags: null }]);
    expect(await sql(db, "SELECT currency_code FROM alone_deal WHERE id = 'd1'")).toEqual([{ currency_code: 'USD' }]);
  }, CASE_TIMEOUT_MS);

  it.each([
    { name: 'value-shapes', command: ValueShapes, flag: 'adr-0104-value-shapes' },
    { name: 'files-to-references', command: FilesToReferences, flag: 'adr-0104-file-references' },
  ])('$name: --apply records the verified run, since every table that holds rows is declared', async ({ command, flag }) => {
    await sql(db, `DELETE FROM sys_migration WHERE id = '${flag}'`);
    const applied = await run(command, '--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null });
    expect(applied.exitCode).toBe(0);
    expect(await sql(db, `SELECT verified_at FROM sys_migration WHERE id = '${flag}'`)).toEqual([{ verified_at: expect.any(String) }]);
  }, CASE_TIMEOUT_MS);
});
