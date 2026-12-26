// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate blank-single-values` over an app INSTALLED on the deployment:
 * its record is in the install ledger, its metadata is not in the compiled
 * artifact, and its table holds an empty string on an optional single-value
 * column.
 *
 * - The app loads: its table is walked, and `--apply` rewrites its blank.
 * - The app does not load: the run goes on over what loads, names the app, and
 *   never answers "nothing to clean"; `--json` says the answer is incomplete.
 * - The host config exists and cannot be loaded: the same, for the config.
 * - The app declares a sealed object (`lifecycle.seal`) that stores a blank:
 *   the sealed rows' own boot composes the installed apps too, so that object
 *   is walked there, and the run is not stopped for the whole deployment.
 *
 * The command records no flag, so nothing is refused here.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { isExitSignal } from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateBlankSingleValues from './blank-single-values.js';

// Pay the first transform of these dist-resolved workspace deps at MODULE LOAD:
// the command reaches them through dynamic `import()`s inside `run()`, which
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
const CASE_TIMEOUT_MS = 180_000;
const INST = 'com.example.bsvi';
const ORG = 'org_bsv';

const status = { name: 'status', label: 'Status', type: 'select', options: [{ label: 'Open', value: 'open' }] };
const hostManifest = {
  id: 'com.example.bsvh', name: 'bsvh', version: '1.0.0', type: 'app', namespace: 'bsvh',
  objects: [{ name: 'bsvh_site', label: 'Site', fields: { title: { name: 'title', label: 'Title', type: 'text' }, status } }],
};
const instManifest = {
  id: INST, name: 'bsvi', version: '2.1.0', type: 'app', namespace: 'bsvi',
  objects: [{ name: 'bsvi_place', label: 'Place', fields: { title: { name: 'title', label: 'Title', type: 'text' }, status } }],
};
/** An object of the installed app whose rows a checkpoint seals, with an optional single-value column in it. */
const sealedLedger = {
  name: 'bsvi_ledger', label: 'Ledger', systemFields: false,
  fields: {
    id: { type: 'text' },
    created_at: { type: 'datetime' },
    tenant_id: { type: 'text' },
    kind: { name: 'kind', label: 'Kind', type: 'select', options: [{ label: 'Mail', value: 'mail' }] },
  },
  lifecycle: { class: 'audit', retention: { maxAge: '30d' }, seal: { valueFields: ['kind'] } },
};
/** The same app, at the same version, with that object as well. */
const sealedInstManifest = { ...instManifest, objects: [...instManifest.objects, sealedLedger] };
const artifact = (...manifests: unknown[]) => ({
  manifest: { id: 'com.example.bsvbundle', name: 'bsvbundle', version: '1.0.0', type: 'app' },
  packages: manifests.map((manifest) => ({ manifest })),
});

let dir: string;
let seeded: string;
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

/** One run in this process: the `--json` document, the exit status, and what the human face printed. */
async function run(...argv: string[]): Promise<{ payload: any; exitCode: number; printed: string }> {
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
      await MigrateBlankSingleValues.run([...argv, '--database-url', `file:${db}`], { root: CLI_ROOT });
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
function install({ loads, manifest = instManifest }: { loads: boolean; manifest?: object }): void {
  mkdirSync(ledger, { recursive: true });
  writeFileSync(join(ledger, `${INST}.json`), JSON.stringify({
    packageId: INST, versionId: '2.1.0', manifestId: INST, version: '2.1.0',
    manifest: loads ? manifest : { ...manifest, engines: { protocol: '^3' } },
    installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin', withSampleData: false,
  }));
}

beforeAll(async () => {
  for (const key of ENV_KEYS) { savedEnv[key] = process.env[key]; delete process.env[key]; }
  dir = mkdtempSync(join(tmpdir(), 'os-blank-single-values-installed-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  process.env.NODE_ENV = 'production';
  process.env.OS_AUTH_SECRET = 'blank-single-values-installed-'.padEnd(40, 'x');
  process.env.OS_HOME = join(dir, 'home');
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
  ledger = join(dir, 'home', 'installed-packages');

  // What the served deployment left: both apps' tables, then rows over them.
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(artifact(hostManifest, sealedInstManifest)));
  seeded = join(dir, 'seeded.db');
  const seed = await bootSchemaStack({ jsonOutput: false, databaseUrl: `file:${seeded}`, projectRoot: dir, composeHostStack: true, hydrateMetadata: false });
  await seed.shutdown();
  // The host app alone is compiled: the other one is installed.
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(artifact(hostManifest)));

  await sql(seeded, `INSERT INTO bsvh_site (id, title, status, organization_id) VALUES ('s1', 'HQ', 'open', '${ORG}')`);
  // The installed app's cleared value, stored the way the door stored it before.
  await sql(seeded, `INSERT INTO bsvi_place (id, title, status, organization_id) VALUES ('p1', 'Dock', '', '${ORG}')`);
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

const NOT_READ = `The installed package ${INST}@2.1.0 was built for another protocol major`;

describe('blank-single-values over an installed app the release loads', () => {
  beforeEach(() => install({ loads: true }));

  it('walks its table, and --apply rewrites its blank', async () => {
    const dry = await run('--json');
    expect(dry.payload.report.scannedObjects).toEqual(expect.arrayContaining(['bsvh_site', 'bsvi_place']));
    expect(dry.payload).toMatchObject({
      incomplete: null,
      installedPackages: { ledger, read: [{ id: INST, version: '2.1.0' }], notRead: [] },
      report: { blankValues: 1, columns: [expect.objectContaining({ object: 'bsvi_place', field: 'status' })] },
    });
    expect(dry.exitCode).toBe(0);

    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ incomplete: null, report: { cleared: 1 } });
    expect(applied.exitCode).toBe(0);
    expect(await sql(db, "SELECT status FROM bsvi_place WHERE id = 'p1'")).toEqual([{ status: null }]);
  }, CASE_TIMEOUT_MS);
});

describe('blank-single-values over an installed app the release does not load', () => {
  beforeEach(() => install({ loads: false }));

  it('goes on over what loads, names the app, and never answers "nothing to clean"', async () => {
    const dry = await run('--json');
    expect(dry.payload.report.scannedObjects).toContain('bsvh_site');
    expect(dry.payload.report.scannedObjects).not.toContain('bsvi_place');
    expect(dry.payload).toMatchObject({
      incomplete: 'installed_packages_not_read',
      installedPackages: { ledger, read: [], notRead: [expect.objectContaining({ id: INST, reason: 'incompatible_protocol' })] },
      report: { blankValues: 0 },
    });
    expect(dry.exitCode).toBe(0);

    const human = await run('--apply', '--yes');
    expect(human.exitCode).toBe(0);
    expect(human.printed).toContain('1 installed package(s) could not be read, so this answer is INCOMPLETE');
    expect(human.printed).toContain(NOT_READ);
    expect(human.printed).not.toContain('Nothing to clean');
    expect(human.printed).toContain('No stored empty string found in what could be read, but 1 installed package(s) could not be read (named above).');
    expect(await sql(db, "SELECT status FROM bsvi_place WHERE id = 'p1'")).toEqual([{ status: '' }]);
  }, CASE_TIMEOUT_MS);
});

describe('blank-single-values under a host config that exists and cannot be loaded', () => {
  const config = (): string => join(dir, 'objectstack.config.mjs');
  beforeEach(() => {
    install({ loads: true });
    writeFileSync(config(), "throw new Error('OS_TEST_BLANK_SINGLE_VALUES_CONFIG is not set');\n");
  });
  afterEach(() => rmSync(config(), { force: true }));

  it('calls the answer incomplete and never answers "nothing to clean"', async () => {
    const dry = await run('--json');
    expect(dry.payload).toMatchObject({ installedPackages: null, incomplete: 'host_config_unloadable', report: { blankValues: 0 } });
    expect(dry.exitCode).toBe(0);

    const human = await run();
    expect(human.exitCode).toBe(0);
    expect(human.printed).toContain('Installed packages: NOT covered. The host config could not be loaded');
    expect(human.printed).toContain(`but the host config ${config()} could not be loaded`);
    expect(human.printed).not.toContain('Nothing to clean');
  }, CASE_TIMEOUT_MS);
});

describe('blank-single-values over a sealed object of an installed app', () => {
  beforeEach(async () => {
    install({ loads: true, manifest: sealedInstManifest });
    // A blank in the sealed object's column, which no checkpoint has sealed yet.
    await sql(db, "INSERT INTO bsvi_ledger (id, kind) VALUES ('l1', '')");
  });

  it('walks it on the sealed rows\' own boot, and does not stop the run for the whole deployment', async () => {
    // A run that loaded the host's plugins for a sealed object ends the process itself
    // (`exitOneShotCommand`); here that exit is recorded, and `run()` restores it.
    let exited: number | undefined;
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { exited = code; }) as never);
    const dry = await run('--json');
    expect(dry.payload.error).toBeUndefined();
    expect(exited).toBe(0);
    expect(dry.payload.report.scannedObjects).toEqual(expect.arrayContaining(['bsvh_site', 'bsvi_place', 'bsvi_ledger']));
    expect(dry.payload).toMatchObject({
      incomplete: null,
      report: {
        blankValues: 2,
        columns: expect.arrayContaining([
          expect.objectContaining({ object: 'bsvi_place', field: 'status' }),
          expect.objectContaining({ object: 'bsvi_ledger', field: 'kind' }),
        ]),
      },
    });
    expect(dry.exitCode).toBe(0);
  }, CASE_TIMEOUT_MS);
});
