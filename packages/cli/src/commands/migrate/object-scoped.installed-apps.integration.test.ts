// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The four `os migrate` commands that walk ONE named object,
 * `recompute-base-quantities`, `recompute-home-amounts`, `record-currency-codes`
 * and `unit-codes`, over an app INSTALLED on the deployment: its record is in
 * the install ledger, its metadata is not in the compiled artifact, and its
 * tables hold rows each command is about.
 *
 * - The app loads: `--object` takes its object, the walk reads its table, and
 *   `--apply` writes it (`record-currency-codes`, `unit-codes`).
 * - The app does not load: `--object` naming its object is refused before any
 *   row is read, and the refusal names the app; a run over the host's own
 *   object goes on, names the app, and never answers that there is nothing to do.
 * - The host config exists and cannot be loaded: `--object` naming the
 *   installed object is refused, and the refusal names the config.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from '@oclif/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { isExitSignal } from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
import MigrateRecomputeBaseQuantities from './recompute-base-quantities.js';
import MigrateRecomputeHomeAmounts from './recompute-home-amounts.js';
import MigrateRecordCurrencyCodes from './record-currency-codes.js';
import MigrateUnitCodes from './unit-codes.js';

// Pay the first transform of these dist-resolved workspace deps at MODULE LOAD:
// the commands reach them through dynamic `import()`s inside `run()`, which
// vitest clocks (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import '@objectstack/objectql';
import '@objectstack/platform-objects/plugin';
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
const INST = 'com.example.osci';
const ORG = 'org_osc';

const text = (name: string) => ({ name, label: name, type: 'text' });
const hostManifest = {
  id: 'com.example.osch', name: 'osch', version: '1.0.0', type: 'app', namespace: 'osch',
  objects: [{
    name: 'osch_deal', label: 'Deal', fields: {
      title: text('title'),
      currency_code: { name: 'currency_code', label: 'Currency', type: 'text', valueDomain: 'iso_4217_currency' },
      amount: { name: 'amount', label: 'Amount', type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
    },
  }],
};
const instManifest = {
  id: INST, name: 'osci', version: '2.1.0', type: 'app', namespace: 'osci',
  objects: [
    {
      name: 'osci_line', label: 'Line', fields: {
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
      name: 'osci_invoice', label: 'Invoice', fields: {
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
      name: 'osci_deal', label: 'Deal', fields: {
        title: text('title'),
        currency_code: { name: 'currency_code', label: 'Currency', type: 'text', valueDomain: 'iso_4217_currency' },
        amount: { name: 'amount', label: 'Amount', type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
      },
    },
    {
      name: 'osci_material', label: 'Material', fields: {
        base_uom: { name: 'base_uom', label: 'Base unit', type: 'text', unitConfig: { unitMode: 'code' } },
      },
    },
  ],
};
const artifact = (...manifests: unknown[]) => ({
  manifest: { id: 'com.example.oscbundle', name: 'oscbundle', version: '1.0.0', type: 'app' },
  packages: manifests.map((manifest) => ({ manifest })),
});

let dir: string;
let seeded: string;
let db: string;
let ledger: string;
let mapFile: string;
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

/** Put the app in the install ledger; `loads: false` gives it a protocol range this release is outside of. */
function install({ loads }: { loads: boolean }): void {
  mkdirSync(ledger, { recursive: true });
  writeFileSync(join(ledger, `${INST}.json`), JSON.stringify({
    packageId: INST, versionId: '2.1.0', manifestId: INST, version: '2.1.0',
    manifest: loads ? instManifest : { ...instManifest, engines: { protocol: '^3' } },
    installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin', withSampleData: false,
  }));
}

beforeAll(async () => {
  for (const key of ENV_KEYS) { savedEnv[key] = process.env[key]; delete process.env[key]; }
  dir = mkdtempSync(join(tmpdir(), 'os-object-scoped-installed-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  process.env.NODE_ENV = 'production';
  process.env.OS_AUTH_SECRET = 'object-scoped-installed-'.padEnd(40, 'x');
  process.env.OS_HOME = join(dir, 'home');
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
  ledger = join(dir, 'home', 'installed-packages');
  mapFile = join(dir, 'units.json');
  writeFileSync(mapFile, JSON.stringify({ kg: 'KGM' }));

  // What the served deployment left: both apps' tables, then rows over them.
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(artifact(hostManifest, instManifest)));
  seeded = join(dir, 'seeded.db');
  // With the settings and audit ledgers the commands' boots carry, so their tables exist as on a served deployment.
  const seed = await bootSchemaStack({
    jsonOutput: false, databaseUrl: `file:${seeded}`, projectRoot: dir, composeHostStack: true, hydrateMetadata: false,
    extraPlugins: await buildDataMigrationPlugins({ settings: true, audit: true }),
  });
  await seed.shutdown();
  // The host app alone is compiled: the other one is installed.
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(artifact(hostManifest)));

  await sql(seeded, `INSERT INTO osch_deal (id, title, amount, currency_code, organization_id) VALUES ('h1', 'Host', 50, 'EUR', '${ORG}')`);
  // The installed app's rows, each stored before what its command converts was declared.
  await sql(seeded, `INSERT INTO osci_line (id, quantity, unit_code, organization_id) VALUES ('l1', 1500, 'GRM', '${ORG}')`);
  await sql(seeded, `INSERT INTO osci_invoice (id, amount, currency_code, invoice_date, organization_id) VALUES ('i1', 100, 'USD', '2026-02-01', '${ORG}')`);
  await sql(seeded, `INSERT INTO osci_deal (id, title, amount, organization_id) VALUES ('d1', 'Codeless', 120, '${ORG}')`);
  await sql(seeded, `INSERT INTO osci_material (id, base_uom, organization_id) VALUES ('m1', 'kg', '${ORG}')`);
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
  // The command takes `process.cwd()` as the project root, as a real invocation does.
  process.chdir(dir);
  db = join(dir, `case-${cases += 1}.db`);
  copyFileSync(seeded, db);
});
afterEach(() => {
  process.chdir(savedCwd);
  rmSync(ledger, { recursive: true, force: true });
});

/** Each command, with the flags that name the installed app's object. */
const COMMANDS: Array<{ name: string; command: CommandClass; object: string; argv: string[] }> = [
  { name: 'recompute-base-quantities', command: MigrateRecomputeBaseQuantities as CommandClass, object: 'osci_line', argv: [] },
  { name: 'recompute-home-amounts', command: MigrateRecomputeHomeAmounts as CommandClass, object: 'osci_invoice', argv: [] },
  { name: 'record-currency-codes', command: MigrateRecordCurrencyCodes as CommandClass, object: 'osci_deal', argv: ['--field', 'amount', '--code', 'USD'] },
  { name: 'unit-codes', command: MigrateUnitCodes as CommandClass, object: 'osci_material', argv: ['--field', 'base_uom'] },
];

const NOT_READ = `The installed package ${INST}@2.1.0 was built for another protocol major`;

describe('the object-scoped commands over an installed app the release loads', () => {
  beforeEach(() => install({ loads: true }));

  for (const { name, command, object, argv } of COMMANDS) {
    it(`${name} takes its object and reads its table`, async () => {
      const dry = await run(command, '--object', object, ...argv, '--json');
      expect(dry.payload.error, JSON.stringify(dry.payload)).toBeUndefined();
      expect(dry.payload).toMatchObject({
        incomplete: null,
        installedPackages: { ledger, read: [{ id: INST, version: '2.1.0' }], notRead: [] },
        report: { object, scannedRecords: 1 },
      });
    }, CASE_TIMEOUT_MS);
  }

  it('record-currency-codes --apply writes the code into its row', async () => {
    const applied = await run(MigrateRecordCurrencyCodes as CommandClass, '--object', 'osci_deal', '--field', 'amount', '--code', 'USD',
      '--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ incomplete: null, report: { written: 1 } });
    expect(applied.exitCode).toBe(0);
    expect(await sql(db, "SELECT currency_code FROM osci_deal WHERE id = 'd1'")).toEqual([{ currency_code: 'USD' }]);
  }, CASE_TIMEOUT_MS);

  it('unit-codes --apply rewrites its free text into the unit code', async () => {
    const applied = await run(MigrateUnitCodes as CommandClass, '--object', 'osci_material', '--field', 'base_uom', '--map-file', mapFile,
      '--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ incomplete: null, report: { written: 1 } });
    expect(applied.exitCode).toBe(0);
    expect(await sql(db, "SELECT base_uom FROM osci_material WHERE id = 'm1'")).toEqual([{ base_uom: 'KGM' }]);
  }, CASE_TIMEOUT_MS);
});

describe('the object-scoped commands over an installed app the release does not load', () => {
  beforeEach(() => install({ loads: false }));

  for (const { name, command, object, argv } of COMMANDS) {
    it(`${name} refuses its object before any row is read, and names the app`, async () => {
      const refused = await run(command, '--object', object, ...argv, '--json');
      expect(refused.exitCode).toBe(1);
      expect(refused.payload).toMatchObject({ code: 'OBJECT_NOT_FOUND' });
      expect(refused.payload.error).toContain(`Object '${object}' not found`);
      expect(refused.payload.error).toContain(`1 installed package(s) could not be read (${INST}@2.1.0), and the object may be one of theirs`);
    }, CASE_TIMEOUT_MS);
  }

  it('record-currency-codes over the host\'s own object goes on, names the app, and never answers "nothing to backfill"', async () => {
    const dry = await run(MigrateRecordCurrencyCodes as CommandClass, '--object', 'osch_deal', '--field', 'amount', '--code', 'USD', '--json');
    expect(dry.payload).toMatchObject({
      incomplete: 'installed_packages_not_read',
      installedPackages: { ledger, read: [], notRead: [expect.objectContaining({ id: INST, reason: 'incompatible_protocol' })] },
      report: { object: 'osch_deal', codeless: 0 },
    });
    expect(dry.exitCode).toBe(0);

    const human = await run(MigrateRecordCurrencyCodes as CommandClass, '--object', 'osch_deal', '--field', 'amount', '--code', 'USD');
    expect(human.exitCode).toBe(0);
    expect(human.printed).toContain('1 installed package(s) could not be read, so this answer is INCOMPLETE');
    expect(human.printed).toContain(NOT_READ);
    // Neither the command's own closing line nor the clean line of the report body objectql formats.
    expect(human.printed).not.toMatch(/nothing to/i);
    expect(human.printed).not.toMatch(/^\s*✓/m);
    expect(human.printed).toContain('No osch_deal.amount amount without its currency code was found in what could be read, '
      + 'but 1 installed package(s) could not be read (named above).');
  }, CASE_TIMEOUT_MS);
});

describe('the object-scoped commands under a host config that exists and cannot be loaded', () => {
  const config = (): string => join(dir, 'objectstack.config.mjs');
  beforeEach(() => {
    install({ loads: true });
    writeFileSync(config(), "throw new Error('OS_TEST_OBJECT_SCOPED_CONFIG is not set');\n");
  });
  afterEach(() => rmSync(config(), { force: true }));

  it('refuses the installed app\'s object, and names the config', async () => {
    const refused = await run(MigrateUnitCodes as CommandClass, '--object', 'osci_material', '--field', 'base_uom', '--json');
    expect(refused.exitCode).toBe(1);
    expect(refused.payload).toMatchObject({ code: 'OBJECT_NOT_FOUND' });
    expect(refused.payload.error).toContain(`The host config ${config()} could not be loaded, so which apps are installed`);
  }, CASE_TIMEOUT_MS);
});
