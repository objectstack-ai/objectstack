// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate duplicates` over an app INSTALLED on the deployment: its record
 * is in the install ledger, its metadata is not in the compiled artifact, and
 * its table holds one unique value in two organizations' partitions.
 *
 * - The app loads: its table is probed, and the duplicate is reported.
 * - The app does not load: the report covers what loads, names the app, and
 *   says the scan is incomplete, so an empty `duplicates` is not read as clean.
 * - The host config exists and cannot be loaded: the same, for the config.
 *
 * The report is read-only, so nothing is refused here.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { isExitSignal } from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateDuplicates from './duplicates.js';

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
import '@objectstack/plugin-security';
import '@objectstack/rest';

const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CASE_TIMEOUT_MS = 180_000;
const INST = 'com.example.dupi';
const ORG = 'org_dup';

const ref = { name: 'ref', label: 'Reference', type: 'text', unique: true };
const hostManifest = {
  id: 'com.example.duph', name: 'duph', version: '1.0.0', type: 'app', namespace: 'duph',
  objects: [{ name: 'duph_site', label: 'Site', fields: { title: { name: 'title', label: 'Title', type: 'text' }, ref } }],
};
const instManifest = {
  id: INST, name: 'dupi', version: '2.1.0', type: 'app', namespace: 'dupi',
  objects: [{ name: 'dupi_place', label: 'Place', fields: { title: { name: 'title', label: 'Title', type: 'text' }, ref } }],
};
const artifact = (...manifests: unknown[]) => ({
  manifest: { id: 'com.example.dupbundle', name: 'dupbundle', version: '1.0.0', type: 'app' },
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
      await MigrateDuplicates.run([...argv, '--database-url', `file:${db}`], { root: CLI_ROOT });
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
  dir = mkdtempSync(join(tmpdir(), 'os-duplicates-installed-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  process.env.NODE_ENV = 'production';
  process.env.OS_AUTH_SECRET = 'duplicates-installed-'.padEnd(40, 'x');
  process.env.OS_HOME = join(dir, 'home');
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
  ledger = join(dir, 'home', 'installed-packages');

  // What the served deployment left: both apps' tables, then rows over them.
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(artifact(hostManifest, instManifest)));
  seeded = join(dir, 'seeded.db');
  const seed = await bootSchemaStack({ jsonOutput: false, databaseUrl: `file:${seeded}`, projectRoot: dir, composeHostStack: true, hydrateMetadata: false });
  await seed.shutdown();
  // The host app alone is compiled: the other one is installed.
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(artifact(hostManifest)));

  await sql(seeded, `INSERT INTO duph_site (id, title, ref, organization_id) VALUES ('s1', 'HQ', 'H1', '${ORG}'), ('s2', 'Annex', 'H2', 'org_other')`);
  // The installed app's value, held in two organizations' partitions.
  await sql(seeded, `INSERT INTO dupi_place (id, title, ref, organization_id) VALUES ('p1', 'Dock', 'R1', '${ORG}'), ('p2', 'Pier', 'R1', 'org_other')`);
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

describe('duplicates over an installed app the release loads', () => {
  beforeEach(() => install({ loads: true }));

  it('probes its table and reports its duplicate', async () => {
    const report = await run();
    expect(report.payload.scanned).toEqual(expect.arrayContaining([
      expect.objectContaining({ object: 'duph_site', field: 'ref' }),
      expect.objectContaining({ object: 'dupi_place', field: 'ref' }),
    ]));
    expect(report.payload).toMatchObject({
      reportVersion: 3,
      incomplete: null,
      installedPackages: { ledger, read: [{ id: INST, version: '2.1.0' }], notRead: [] },
      duplicates: [expect.objectContaining({ object: 'dupi_place', field: 'ref', value: 'R1', holderCount: 2 })],
    });
    expect(report.exitCode).toBe(0);
  }, CASE_TIMEOUT_MS);
});

describe('duplicates over an installed app the release does not load', () => {
  beforeEach(() => install({ loads: false }));

  it('probes what loads, names the app, and says the scan is incomplete', async () => {
    const report = await run();
    expect(report.payload.scanned.map((t: { object: string }) => t.object)).toContain('duph_site');
    expect(report.payload.scanned.map((t: { object: string }) => t.object)).not.toContain('dupi_place');
    expect(report.payload).toMatchObject({
      incomplete: 'installed_packages_not_read',
      installedPackages: { ledger, read: [], notRead: [expect.objectContaining({ id: INST, reason: 'incompatible_protocol' })] },
      duplicates: [],
    });
    expect(report.exitCode).toBe(0);
  }, CASE_TIMEOUT_MS);
});

describe('duplicates under a host config that exists and cannot be loaded', () => {
  const config = (): string => join(dir, 'objectstack.config.mjs');
  beforeEach(() => {
    install({ loads: true });
    writeFileSync(config(), "throw new Error('OS_TEST_DUPLICATES_CONFIG is not set');\n");
  });
  afterEach(() => rmSync(config(), { force: true }));

  it('says the scan is incomplete', async () => {
    const report = await run();
    expect(report.payload).toMatchObject({ installedPackages: null, incomplete: 'host_config_unloadable', duplicates: [] });
    expect(report.exitCode).toBe(0);
  }, CASE_TIMEOUT_MS);
});
