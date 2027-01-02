// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate value-shapes` over an app INSTALLED on the deployment: its record
 * is in the install ledger, its metadata is not in the compiled artifact, and
 * its table holds a value the write path refuses.
 *
 * - The app loads: its table is scanned, so `--apply` records the failure and
 *   never a verified run.
 * - The app does not load: `--apply` is refused before it boots to write, names
 *   the app and writes nothing; a dry run names it and calls its answer
 *   incomplete.
 * - A directory with neither a config nor a compiled artifact composes the
 *   installed apps alone (#46124): `--apply` is refused while the database holds
 *   rows in a table none of them declares. Beside an object made in Studio it
 *   does the rest, names what it did not examine and records no verified run.
 * - With a project (#46275, #46125): a leftover table is named and the run is
 *   recorded; an object whose datasource cannot be connected is named, left out,
 *   and closes the gate.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { isExitSignal } from '../../utils/format.js';
import { NO_DDL_EXECUTED_NOTICE } from '../../utils/schema-migration-plugins.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateValueShapes from './value-shapes.js';

// The boot that writes nothing passes through, then runs `afterProbe`: the
// ledger can change between it and the writing boot, as it can in production.
const hooks = vi.hoisted(() => ({ afterProbe: null as null | (() => void) }));
vi.mock('../../utils/schema-migrate.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/schema-migrate.js')>();
  return {
    ...actual,
    compositionBeforeWriting: async (...args: Parameters<typeof actual.compositionBeforeWriting>) => {
      const composition = await actual.compositionBeforeWriting(...args);
      hooks.afterProbe?.();
      return composition;
    },
  };
});

// Pay the first transform of these dist-resolved workspace deps at MODULE LOAD:
// the command reaches them through dynamic `import()`s inside `run()`, which
// vitest clocks (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import '@objectstack/objectql';
import '@objectstack/platform-objects/plugin';
import '@objectstack/platform-objects/system';
import '@objectstack/spec/system';
import '@objectstack/service-datasource';
import '@objectstack/cloud-connection';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-settings';
import '@objectstack/service-storage';
import '@objectstack/spec/migrations';

const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CASE_TIMEOUT_MS = 180_000;
const HOST = 'com.example.vsh';
const INST = 'com.example.vsi';
const ORG = 'org_vs';
const FLAG = 'adr-0104-value-shapes';

const hostManifest = {
  id: HOST, name: 'vsh', version: '1.0.0', type: 'app', namespace: 'vsh',
  objects: [{ name: 'vsh_site', label: 'Site', fields: { title: { name: 'title', label: 'Title', type: 'text' }, geo: { name: 'geo', label: 'Geo', type: 'location' } } }],
};
const instManifest = {
  id: INST, name: 'vsi', version: '2.1.0', type: 'app', namespace: 'vsi',
  objects: [{ name: 'vsi_place', label: 'Place', fields: { title: { name: 'title', label: 'Title', type: 'text' }, spot: { name: 'spot', label: 'Spot', type: 'location' } } }],
};
const artifact = (...manifests: unknown[]) => ({
  manifest: { id: 'com.example.vsbundle', name: 'vsbundle', version: '1.0.0', type: 'app' },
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
/** What a run that did not see data in use leaves in the ledger: no verified run. */
const notVerified = [{ verified_at: null, blocking: 0 }];
const flagRows = async (): Promise<Array<{ verified_at: string | null; blocking: number }>> =>
  sql(db, `SELECT verified_at, blocking FROM sys_migration WHERE id = '${FLAG}'`);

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
      await MigrateValueShapes.run([...argv, '--database-url', `file:${db}`], { root: CLI_ROOT });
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

/**
 * Put the app in the install ledger; `loads: false` gives it a protocol range
 * this release is outside of, and `manifest` replaces what it declares.
 */
function install({ loads, manifest = instManifest }: { loads: boolean; manifest?: object }): void {
  mkdirSync(ledger, { recursive: true });
  writeFileSync(join(ledger, `${INST}.json`), JSON.stringify({
    packageId: INST, versionId: '2.1.0', manifestId: INST, version: '2.1.0',
    manifest: loads ? manifest : { ...manifest, engines: { protocol: '^3' } },
    installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin', withSampleData: false,
  }));
}

/**
 * The app with its object in a datasource of its own: named by the object, or
 * the package's default. Port 1 answers nobody; a sqlite file always connects.
 */
const inOwnDatasource = (binding: 'object' | 'default', connects: boolean) => ({
  ...instManifest,
  datasources: [{ name: 'own_ds', autoConnect: true,
    ...(connects ? { driver: 'sqlite', config: { filename: join('.objectstack', 'data', `own-${cases}.db`) } } : { driver: 'postgres', config: { url: 'postgres://x@127.0.0.1:1/none' } }) }],
  ...(binding === 'default' ? { defaultDatasource: 'own_ds' } : {}),
  objects: instManifest.objects.map((object) => (binding === 'object' ? { ...object, datasource: 'own_ds' } : object)),
});

beforeAll(async () => {
  for (const key of ENV_KEYS) { savedEnv[key] = process.env[key]; delete process.env[key]; }
  dir = mkdtempSync(join(tmpdir(), 'os-value-shapes-installed-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  process.env.NODE_ENV = 'production';
  process.env.OS_AUTH_SECRET = 'value-shapes-installed-'.padEnd(40, 'x');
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

  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: seeded }, useNullAsDefault: true });
  try {
    const knex = (driver as any).knex;
    await knex('vsh_site').insert({ id: 's1', title: 'HQ', geo: JSON.stringify({ lat: 1, lng: 2 }), organization_id: ORG });
    // The installed app's off-shape value: a location keyed the retired way.
    await knex('vsi_place').insert({ id: 'p1', title: 'Dock', spot: JSON.stringify({ latitude: 1, longitude: 2 }), organization_id: ORG });
    // No run has earned the flag yet.
    await knex('sys_migration').where({ id: FLAG }).delete();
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
  // The command takes `process.cwd()` as the project root, as a real invocation does.
  process.chdir(dir);
  db = join(dir, `case-${cases += 1}.db`);
  copyFileSync(seeded, db);
});
afterEach(() => {
  process.chdir(savedCwd);
  rmSync(ledger, { recursive: true, force: true });
  hooks.afterProbe = null;
});

describe('value-shapes over an installed app the release loads', () => {
  beforeEach(() => install({ loads: true }));

  it('scans its table, and --apply records the failure, never a verified run', async () => {
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload.scan.scannedObjects).toEqual(expect.arrayContaining(['vsh_site', 'vsi_place']));
    expect(applied.payload).toMatchObject({
      gatePassed: false,
      incomplete: null,
      installedPackages: { ledger, read: [{ id: INST, version: '2.1.0' }], notRead: [] },
      scan: { blocking: 1, findings: [expect.objectContaining({ object: 'vsi_place', field: 'spot' })] },
    });
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual([{ verified_at: null, blocking: 1 }]);
  }, CASE_TIMEOUT_MS);
});

describe('value-shapes over an installed app whose JSON column holds a valid value', () => {
  beforeEach(async () => {
    install({ loads: true });
    // The installed app's location in the shape the contract takes, stored as JSON text.
    await sql(db, `UPDATE vsi_place SET spot = '${JSON.stringify({ lat: 1, lng: 2 })}' WHERE id = 'p1'`);
  });

  it('--apply reads it as JSON, finds no violation and records a verified run', async () => {
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload.scan.scannedObjects).toEqual(expect.arrayContaining(['vsh_site', 'vsi_place']));
    expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null, scan: { blocking: 0, findings: [] } });
    expect(applied.exitCode).toBe(0);
    expect(await flagRows()).toEqual([{ verified_at: expect.any(String), blocking: 0 }]);
  }, CASE_TIMEOUT_MS);
});

describe('value-shapes over an installed app the release does not load', () => {
  beforeEach(() => install({ loads: false }));

  it('--apply is refused, names the app and records nothing', async () => {
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({
      error: 'installed_packages_not_read',
      installedPackages: { ledger, read: [], notRead: [expect.objectContaining({ id: INST, reason: 'incompatible_protocol' })] },
    });
    expect(applied.payload.message).toContain(`${INST}@2.1.0`);
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual([]);

    const human = await run('--apply', '--yes');
    expect(human.exitCode).toBe(1);
    expect(human.printed).toContain(`The installed package ${INST}@2.1.0 was built for another protocol major`);
    expect(await flagRows()).toEqual([]);
  }, CASE_TIMEOUT_MS);

  it('a dry run scans what loads, names the app and calls the answer incomplete', async () => {
    const scanned = await run('--json');
    expect(scanned.payload.scan.scannedObjects).toContain('vsh_site');
    expect(scanned.payload.scan.scannedObjects).not.toContain('vsi_place');
    expect(scanned.payload.installedPackages.notRead).toEqual([expect.objectContaining({ id: INST })]);
    expect(scanned.payload).toMatchObject({ gatePassed: true, incomplete: 'installed_packages_not_read' });
    expect(scanned.exitCode).toBe(0);

    const human = await run();
    expect(human.printed).toContain('1 installed package(s) could not be read, so this answer is INCOMPLETE');
    expect(human.printed).toContain(`The installed package ${INST}@2.1.0 was built for another protocol major`);
    expect(human.printed).not.toMatch(/re-run with --apply/i);
    expect(human.printed).toContain('--apply is refused until each installed package named above can be read.');
    expect(await flagRows()).toEqual([]);
  }, CASE_TIMEOUT_MS);

  it('a dry run that finds a violation does not suggest --apply either', async () => {
    await sql(db, `INSERT INTO vsh_site (id, title, geo, organization_id) VALUES ('s2', 'Annex', '{"latitude":1,"longitude":2}', '${ORG}')`);
    const human = await run();
    expect(human.exitCode).toBe(1);
    expect(human.printed).toContain('Scan found violations — fix them, then re-run.');
    expect(human.printed).not.toMatch(/re-run with --apply/i);
    expect(await flagRows()).toEqual([]);
  }, CASE_TIMEOUT_MS);
});

describe('value-shapes over an installed app that stops loading between the two boots', () => {
  beforeEach(() => {
    install({ loads: true });
    hooks.afterProbe = () => install({ loads: false });
  });

  it('--apply is refused after the writing boot, and does not say nothing was written', async () => {
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({
      error: 'installed_packages_not_read',
      installedPackages: { notRead: [expect.objectContaining({ id: INST })] },
    });
    expect(applied.payload.message).toContain('No flag was recorded, and no table was scanned');
    expect(applied.payload.message).not.toContain('Nothing was written.');
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual([]);
  }, CASE_TIMEOUT_MS);
});

describe('value-shapes under a host config that exists and cannot be loaded', () => {
  const config = (): string => join(dir, 'objectstack.config.mjs');
  beforeEach(() => {
    install({ loads: true });
    writeFileSync(config(), "throw new Error('OS_TEST_VALUE_SHAPES_CONFIG is not set');\n");
  });
  afterEach(() => rmSync(config(), { force: true }));

  it('--apply is refused before it boots to write, and records nothing', async () => {
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ error: 'host_config_unloadable', installedPackages: null });
    expect(applied.payload.message).toContain(`Host config ${config()} exists but could not be loaded`);
    expect(applied.payload.message).toContain(NO_DDL_EXECUTED_NOTICE.trim());
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual([]);
  }, CASE_TIMEOUT_MS);

  it('a dry run calls the answer incomplete and does not suggest --apply', async () => {
    const scanned = await run('--json');
    expect(scanned.payload).toMatchObject({ gatePassed: true, installedPackages: null, incomplete: 'host_config_unloadable' });
    expect(scanned.exitCode).toBe(0);

    const human = await run();
    expect(human.printed).toContain(`but the host config ${config()} could not be loaded`);
    expect(human.printed).toContain('--apply is refused until the host config loads.');
    expect(human.printed).not.toMatch(/re-run with --apply/i);
    expect(await flagRows()).toEqual([]);
  }, CASE_TIMEOUT_MS);
});

describe('value-shapes in a project, over what it does not examine', () => {
  const unreached = `1 object(s) are kept in a datasource that could not be connected here (vsi_place of ${INST} in 'own_ds')`;
  const verified = [{ verified_at: expect.any(String), blocking: 0 }];

  it('a leftover table is named, and the run is recorded', async () => {
    // The app is not installed any more; its table and its row are still there.
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: 'tables_not_declared', undeclaredTables: ['vsi_place'] });
    expect(applied.exitCode).toBe(0);
    expect(await flagRows()).toEqual(verified);

    const human = await run('--apply', '--yes');
    expect(human.exitCode).toBe(0);
    expect(human.printed).toContain('are now enforced on this deployment. But 1 table(s) of this database hold rows and are declared by nothing here '
      + '(vsi_place). They were NOT examined. This run cannot know whether an app since uninstalled left them');
    expect(human.printed).not.toContain('Scan clean');
    expect(human.printed).not.toContain('This directory has no objectstack.config.ts');

    const dry = await run();
    expect(dry.exitCode).toBe(0);
    expect(dry.printed).toContain('--apply is not refused over this, and records the verified run.');

    const narrowed = await run('--object', 'vsh_site', '--json');
    expect(narrowed.payload).toMatchObject({ gatePassed: true, undeclaredTables: ['vsi_place'] });
    expect(narrowed.exitCode).toBe(0);
  }, CASE_TIMEOUT_MS);

  it('control: an empty leftover, a platform table and another program\'s table are not named', async () => {
    await sql(db, 'DELETE FROM vsi_place');
    await sql(db, 'CREATE TABLE sys_retired_thing (id TEXT, created_at TEXT, updated_at TEXT)');
    await sql(db, "INSERT INTO sys_retired_thing (id) VALUES ('r1')");
    await sql(db, 'CREATE TABLE accounting_export (id TEXT, created_at TEXT)');
    await sql(db, "INSERT INTO accounting_export (id) VALUES ('e1')");
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null });
    expect(applied.payload).not.toHaveProperty('undeclaredTables');
    expect(await flagRows()).toEqual(verified);
    expect((await run('--apply', '--yes')).printed).toContain('Scan clean');
  }, CASE_TIMEOUT_MS);

  describe.each(['object', 'default'] as const)('an installed app whose datasource cannot be connected (bound by the %s)', (binding) => {
    it('is named and left out, and no run is a verified one', async () => {
      // An earlier run had verified the flag: this one closes it.
      expect((await run('--apply', '--yes', '--json')).exitCode).toBe(0);
      expect(await flagRows()).toEqual(verified);
      install({ loads: true, manifest: inOwnDatasource(binding, false) });
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({
        gatePassed: false, scan: { blocking: 0, unreadableObjects: [] }, incomplete: 'installed_packages_not_read',
        objectsOutOfReach: [{ object: 'vsi_place', package: INST, datasource: 'own_ds' }],
      });
      expect(applied.payload.scan.scannedObjects).toContain('vsh_site');
      expect(applied.payload.scan.scannedObjects).not.toContain('vsi_place');
      expect(applied.exitCode).toBe(1);
      expect(await flagRows()).toEqual(notVerified);

      const human = await run('--apply', '--yes');
      expect(human.exitCode).toBe(1);
      expect(human.printed).toContain(`No violation found in what was scanned, but ${unreached}. They were NOT examined, so this is no verified run.`);
      const dry = await run();
      expect(dry.exitCode).toBe(1);
      expect(dry.printed).toContain('--apply would do the rest, record NO verified run and end with a failure.');

      const narrowed = await run('--object', 'vsi_place');
      expect(narrowed.exitCode).toBe(1);
      expect(narrowed.printed).toContain(`Not scanned: ${unreached}`);
      expect((await run('--object', 'vsh_site')).exitCode).toBe(0);
    }, CASE_TIMEOUT_MS);

    it('control: once it connects, the object is scanned there and the run is recorded', async () => {
      install({ loads: true, manifest: inOwnDatasource(binding, true) });
      await sql(db, 'DELETE FROM vsi_place');
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null });
      expect(applied.payload.scan.scannedObjects).toEqual(expect.arrayContaining(['vsh_site', 'vsi_place']));
      expect(applied.exitCode).toBe(0);
      expect(await flagRows()).toEqual(verified);
    }, CASE_TIMEOUT_MS);
  });

  // --apply is refused before it writes, as without the Studio object, so the dry run does not fail over it.
  it('an app that does not load, beside an object made in Studio: --apply is refused, and the dry run and the flag stay', async () => {
    expect((await run('--apply', '--yes', '--json')).exitCode).toBe(0);
    await sql(db, "INSERT INTO sys_metadata (id, name, type, state, metadata) VALUES ('md1', 'studio_note', 'object', 'active', "
      + `'${JSON.stringify({ name: 'studio_note', label: 'Note', fields: { title: { name: 'title', label: 'Title', type: 'text' } } })}')`);
    install({ loads: false });
    const dry = await run();
    expect(dry.exitCode).toBe(0);
    expect(dry.printed).toContain('--apply is refused until each installed package named above can be read.');
    const refused = await run('--apply', '--yes', '--json');
    expect(refused.payload).toMatchObject({ error: 'installed_packages_not_read' });
    expect(refused.exitCode).toBe(1);
    expect(await flagRows()).toEqual(verified);
  }, CASE_TIMEOUT_MS);

  describe('an object the run has nothing to miss of, and a flag that an earlier run had verified', () => {
    const title = { name: 'title', label: 'Title', type: 'text' };
    const withFields = (app: ReturnType<typeof inOwnDatasource>, extra: object, more: object = {}) => (
      { ...app, objects: app.objects.map((object) => ({ ...object, fields: { title, ...extra }, ...more })) });
    /** An app in a datasource of its own with this `schemaMode`. These boots never connect one that declares it external. */
    const inMode = (schemaMode: string | undefined, connects: boolean, extra: object, block = true) => {
      const app = inOwnDatasource('object', connects);
      return withFields({ ...app, datasources: app.datasources.map((ds) => ({ ...ds, ...(schemaMode ? { schemaMode } : {}) })) },
        extra, block ? { external: { remoteName: 'remote_rows' } } : {});
    };
    const verifiedBefore = async () => {
      await sql(db, 'DELETE FROM vsi_place');
      expect((await run('--apply', '--yes', '--json')).exitCode).toBe(0);
      expect(await flagRows()).toEqual(verified);
    };

    it.each([
      ['in a datasource that is down, only text', () => withFields(inOwnDatasource('object', false), {})],
      ['in a package default datasource that is down, only text', () => withFields(inOwnDatasource('default', false), {})],
    ])('%s: the run passes, and the flag stays', async (_case, manifest) => {
      await verifiedBefore();
      install({ loads: true, manifest: manifest() });
      const dry = await run('--json');
      expect(dry.payload).toMatchObject({ gatePassed: true, incomplete: null });
      expect(dry.exitCode).toBe(0);
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null });
      expect(applied.payload).not.toHaveProperty('objectsOutOfReach');
      expect(applied.exitCode).toBe(0);
      expect(await flagRows()).toEqual(verified);
    }, CASE_TIMEOUT_MS);

    // [#47951] Another system owns the database: not examined by design, named, and it stops nothing.
    const CHECKED = { boss: { name: 'boss', label: 'Boss', type: 'lookup', reference: 'vsh_site' } };
    it.each([
      ['up, with a field the command checks', () => inMode('external', true, CHECKED)],
      ['up, only text', () => inMode('external', true, {})],
      ['down', () => inMode('external', false, CHECKED)],
      ['declared validate-only', () => inMode('validate-only', true, CHECKED)],
      ['whose object has no external block', () => inMode('external', true, CHECKED, false)],
    ])('an external datasource %s: its object is named, the run passes and the record does not claim it', async (_case, manifest) => {
      await verifiedBefore();
      install({ loads: true, manifest: manifest() });
      const externalObjects = [{ object: 'vsi_place', package: INST, datasource: 'own_ds' }];
      for (const args of [[], ['--apply', '--yes']]) {
        const ran = await run(...args, '--json');
        expect(ran.payload).toMatchObject({ gatePassed: true, incomplete: null, externalObjects });
        expect(ran.payload).not.toHaveProperty('objectsOutOfReach');
        expect(ran.exitCode).toBe(0);
      }
      expect(await flagRows()).toEqual(verified);
      expect(JSON.parse((await sql(db, `SELECT details FROM sys_migration WHERE id = '${FLAG}'`))[0].details)).toMatchObject({ externalObjects: ['vsi_place'] });
    }, CASE_TIMEOUT_MS);

    // External is what the datasource declares: neither the object's block nor being down makes it so.
    it.each([['no schemaMode', undefined], ['a mistyped schemaMode', 'externel']])('a datasource with %s that is down closes the gate, whatever the object says', async (_case, mode) => {
      await verifiedBefore();
      install({ loads: true, manifest: inMode(mode, false, CHECKED) });
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({ gatePassed: false, incomplete: 'installed_packages_not_read', objectsOutOfReach: [{ object: 'vsi_place' }] });
      expect(applied.payload).not.toHaveProperty('externalObjects');
      expect(applied.exitCode).toBe(1);
      expect(await flagRows()).toEqual(notVerified);
    }, CASE_TIMEOUT_MS);
  });

  // [#47951] The stored row is the definition of a datasource made in Setup, and its mode counts as a declared one does.
  it.each([
    ['external, with a block on the object', 'external', true, true], ['external, without the block', 'external', false, true],
    ['validate-only', 'validate-only', true, true], ['no schemaMode, with the block', undefined, true, false],
  ] as const)('a datasource made in Setup that is %s', async (_case, schemaMode, block, passes) => {
    await sql(db, 'DELETE FROM vsi_place');
    const store = async (type: string, name: string, body: object) => sql(db, 'INSERT INTO sys_metadata (id, name, type, state, metadata) '
      + `VALUES ('${type}_${name}', '${name}', '${type}', 'active', '${JSON.stringify(body)}')`);
    await store('datasource', 'made_ds', { name: 'made_ds', label: 'Made', driver: 'sqlite', origin: 'runtime', ...(schemaMode ? { schemaMode, external: {} } : {}), config: { filename: join('.objectstack', 'data', `made-${cases}.db`) } });
    await store('object', 'studio_far', { name: 'studio_far', label: 'Far', datasource: 'made_ds', fields: { boss: { name: 'boss', label: 'Boss', type: 'lookup', reference: 'vsh_site' } }, ...(block ? { external: { remoteName: 'far' } } : {}) });
    const applied = await run('--apply', '--yes', '--json');
    const named = [{ object: 'studio_far', datasource: 'made_ds' }];
    expect(applied.payload).toMatchObject(passes
      ? { gatePassed: true, incomplete: null, externalObjects: named }
      : { gatePassed: false, incomplete: 'installed_packages_not_read', objectsOutOfReach: named });
    expect(applied.payload).not.toHaveProperty(passes ? 'objectsOutOfReach' : 'externalObjects');
    expect(applied.exitCode).toBe(passes ? 0 : 1);
    expect(await flagRows()).toEqual(passes ? [{ verified_at: expect.any(String), blocking: 0 }] : notVerified);
    const [{ details }] = await sql(db, `SELECT details FROM sys_migration WHERE id = '${FLAG}'`);
    expect(JSON.parse(details).externalObjects).toEqual(passes ? ['studio_far'] : undefined);
  }, CASE_TIMEOUT_MS);

  // The server connects such a datasource at its start; no `os migrate` boot does.
  it('an object in a datasource made in Setup closes the gate, and the answer says why', async () => {
    await sql(db, 'DELETE FROM vsi_place');
    const store = async (type: string, name: string, body: object) => sql(db, 'INSERT INTO sys_metadata (id, name, type, state, metadata) '
      + `VALUES ('${type}_${name}', '${name}', '${type}', 'active', '${JSON.stringify(body)}')`);
    await store('datasource', 'made_ds', { name: 'made_ds', label: 'Made', driver: 'sqlite', origin: 'runtime', config: { filename: join('.objectstack', 'data', `made-${cases}.db`) } });
    await store('object', 'studio_far', { name: 'studio_far', label: 'Far', datasource: 'made_ds', fields: { spot: { name: 'spot', label: 'Spot', type: 'location' } } });
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ gatePassed: false, objectsOutOfReach: [{ object: 'studio_far', datasource: 'made_ds' }] });
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual(notVerified);
    const human = await run();
    expect(human.exitCode).toBe(1);
    expect(human.printed).toContain("Made in Setup: 'made_ds'. This command does not connect a datasource made in Setup, even when its database is up");
    expect(human.printed).toContain("its stored definition has to say so: schemaMode 'external'");
    expect(human.printed).not.toContain('reachable from where this runs');
  }, CASE_TIMEOUT_MS);
});

describe('value-shapes in a directory with neither a config nor a compiled artifact', () => {
  let artifactPath: string | undefined;
  /** The installed app's own value in the shape the contract takes. */
  const repair = () => sql(db, `UPDATE vsi_place SET spot = '${JSON.stringify({ lat: 1, lng: 2 })}' WHERE id = 'p1'`);
  const verified = [{ verified_at: expect.any(String), blocking: 0 }];
  /** An object made in Studio, as `sys_metadata` holds one. */
  const makeStudioObject = () => {
    const studio = JSON.stringify({ name: 'studio_note', label: 'Note', fields: { title: { name: 'title', label: 'Title', type: 'text' } } });
    return sql(db, "INSERT INTO sys_metadata (id, name, type, scope, metadata, state, version) "
      + `VALUES ('md1', 'studio_note', 'object', 'environment', '${studio}', 'active', 1)`);
  };

  beforeEach(async () => {
    install({ loads: true });
    await repair();
    const empty = join(dir, 'empty');
    mkdirSync(empty, { recursive: true });
    artifactPath = process.env.OS_ARTIFACT_PATH;
    process.env.OS_ARTIFACT_PATH = join(empty, 'dist', 'objectstack.json');
    process.chdir(empty);
  });
  afterEach(() => { process.env.OS_ARTIFACT_PATH = artifactPath; });

  // [#47951] Another system owns an external datasource: its object is left out and named, and the flag is recorded.
  it.each([
    ['the installed apps alone', 'object', false], ['the installed apps alone', 'default', false],
    ['beside an object made in Studio', 'object', true], ['beside an object made in Studio', 'default', true],
  ] as const)('%s, an external object (bound by the %s) is named, and --apply records the flag', async (_case, binding, studio) => {
    if (studio) await makeStudioObject();
    await sql(db, 'DELETE FROM vsh_site');
    await sql(db, 'DELETE FROM vsi_place');
    const app = inOwnDatasource(binding, true);
    install({ loads: true, manifest: {
      ...app, datasources: app.datasources.map((ds) => ({ ...ds, schemaMode: 'external', external: {} })),
      objects: app.objects.map((object) => ({ ...object, external: { remoteName: 'remote_rows' } })),
    } });
    const said = `Not examined, by design: 1 object(s) are kept in an external datasource, which this command never connects (vsi_place of ${INST} in 'own_ds').`;
    const dry = await run();
    expect(dry.exitCode).toBe(0);
    expect(dry.printed.split(said)).toHaveLength(2);
    expect(dry.printed).not.toMatch(/INCOMPLETE|reachable from where this runs/);
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null, externalObjects: [{ object: 'vsi_place', package: INST, datasource: 'own_ds' }] });
    expect(applied.payload).not.toHaveProperty('objectsOutOfReach');
    expect(applied.exitCode).toBe(0);
    expect(await flagRows()).toEqual(verified);
    expect((await run('--apply', '--yes')).printed.split(said)).toHaveLength(2);
  }, CASE_TIMEOUT_MS);

  // Neither the object's block nor being down makes a datasource external: only what it declares does.
  it.each([['no schemaMode', undefined], ['a mistyped schemaMode', 'externel']])('beside an object made in Studio, an external block on a datasource with %s that is down closes the gate', async (_case, mode) => {
    await makeStudioObject();
    await sql(db, 'DELETE FROM vsh_site');
    await sql(db, 'DELETE FROM vsi_place');
    const app = inOwnDatasource('object', false);
    install({ loads: true, manifest: {
      ...app, datasources: app.datasources.map((ds) => ({ ...ds, ...(mode ? { schemaMode: mode } : {}) })),
      objects: app.objects.map((object) => ({ ...object, external: { remoteName: 'remote_rows' } })),
    } });
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ gatePassed: false, incomplete: 'installed_packages_not_read', objectsOutOfReach: [{ object: 'vsi_place' }] });
    expect(applied.payload).not.toHaveProperty('externalObjects');
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual(notVerified);
  }, CASE_TIMEOUT_MS);

  it('--apply is refused while a table that nothing here declares holds a row, and names the table', async () => {
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ error: 'tables_not_declared', installedPackages: { read: [{ id: INST, version: '2.1.0' }], notRead: [] } });
    expect(applied.payload.message).toContain('1 table(s) of this database hold rows and are declared by nothing here (vsh_site)');
    expect(applied.payload.message).toContain('Nothing was written.');
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual([]);
  }, CASE_TIMEOUT_MS);

  it('a dry run scans the installed app, names that table and does not suggest --apply', async () => {
    const scanned = await run('--json');
    expect(scanned.payload.scan.scannedObjects).toContain('vsi_place');
    expect(scanned.payload).toMatchObject({ gatePassed: true, incomplete: 'tables_not_declared', undeclaredTables: ['vsh_site'] });
    expect(scanned.exitCode).toBe(0);

    const human = await run();
    expect(human.printed).toContain('so this run covers the installed apps alone.');
    expect(human.printed).toContain('--apply is refused until every table that holds rows is declared here.');
    expect(human.printed).not.toMatch(/re-run with --apply/i);
  }, CASE_TIMEOUT_MS);

  it('a run narrowed with --object is not refused, and records nothing', async () => {
    const applied = await run('--object', 'vsi_place', '--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ gatePassed: true, flag: null, scan: { scannedObjects: ['vsi_place'] } });
    expect(applied.exitCode).toBe(0);
    expect(await flagRows()).toEqual([]);
  }, CASE_TIMEOUT_MS);

  it('an empty leftover, a platform table and another program\'s table do not stop --apply', async () => {
    await sql(db, 'DELETE FROM vsh_site');
    // Of the platform by its name, and declared by nothing here.
    await sql(db, 'CREATE TABLE sys_retired_thing (id TEXT, created_at TEXT, updated_at TEXT)');
    await sql(db, "INSERT INTO sys_retired_thing (id) VALUES ('r1')");
    // Not created by the driver: it lacks one of the columns every such table has.
    await sql(db, 'CREATE TABLE accounting_export (id TEXT, created_at TEXT)');
    await sql(db, "INSERT INTO accounting_export (id) VALUES ('e1')");
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload.scan.scannedObjects).toContain('vsi_place');
    expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null });
    expect(applied.payload).not.toHaveProperty('undeclaredTables');
    expect(applied.exitCode).toBe(0);
    expect(await flagRows()).toEqual(verified);
  }, CASE_TIMEOUT_MS);

  // This --apply is not refused, as before the installed apps were composed. What
  // it did not examine may be in use, so it records no verified run.
  it('with an object made in Studio, --apply names the tables it did not examine, records no verified run and fails', async () => {
    await makeStudioObject();
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ gatePassed: false, scan: { blocking: 0 }, flag: { verified_at: null }, incomplete: 'tables_not_declared', undeclaredTables: ['vsh_site'] });
    expect(applied.payload.scan.scannedObjects).toContain('vsi_place');
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual(notVerified);

    const human = await run('--apply', '--yes');
    expect(human.exitCode).toBe(1);
    expect(human.printed).toContain('No violation found in what was scanned, '
      + 'but 1 table(s) of this database hold rows and are declared by nothing here (vsh_site). They were NOT examined, so this is no verified run.');
    expect(human.printed).not.toContain('Scan clean');

    const dry = await run();
    expect(dry.exitCode).toBe(1);
    expect(dry.printed).toContain('--apply would do the rest, record NO verified run and end with a failure.');
  }, CASE_TIMEOUT_MS);

  it('with an object made in Studio and no installed app, the table is named too', async () => {
    rmSync(ledger, { recursive: true, force: true });
    await makeStudioObject();
    await sql(db, 'DELETE FROM vsi_place');
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ gatePassed: false, incomplete: 'tables_not_declared', undeclaredTables: ['vsh_site'] });
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual(notVerified);

    await sql(db, 'DELETE FROM vsh_site');
    const control = await run('--apply', '--yes', '--json');
    expect(control.payload).toMatchObject({ gatePassed: true, incomplete: null });
    expect(control.exitCode).toBe(0);
    expect(await flagRows()).toEqual(verified);
  }, CASE_TIMEOUT_MS);

  // The same run, over an app this release cannot load. It is the only app
  // installed, so no installed app is read.
  it('with an object made in Studio and an app that does not load, --apply names the app, records no verified run and fails', async () => {
    install({ loads: false });
    await makeStudioObject();
    await sql(db, 'DELETE FROM vsh_site');
    await sql(db, 'DELETE FROM vsi_place');
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({
      gatePassed: false, incomplete: 'installed_packages_not_read',
      installedPackages: { read: [], notRead: [expect.objectContaining({ id: INST, reason: 'incompatible_protocol' })] },
    });
    expect(applied.payload).not.toHaveProperty('undeclaredTables');
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual(notVerified);

    const human = await run('--apply', '--yes');
    expect(human.exitCode).toBe(1);
    expect(human.printed).toContain(`but 1 installed package(s) could not be read (${INST}@2.1.0). They were NOT examined`);
    expect(human.printed).not.toContain('Scan clean');

    const dry = await run();
    expect(dry.printed).toContain('this run covers the objects made in Studio alone.');
    expect(dry.printed).toContain('--apply would do the rest, record NO verified run and end with a failure.');
    expect(dry.printed).not.toMatch(/re-run with --apply/i);
  }, CASE_TIMEOUT_MS);

  it('with an object made in Studio, an app that does not load and a table that nothing declares are both named', async () => {
    install({ loads: false });
    await makeStudioObject();
    await sql(db, 'DELETE FROM vsi_place');
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({
      gatePassed: false, incomplete: 'installed_packages_not_read', undeclaredTables: ['vsh_site'],
      installedPackages: { notRead: [expect.objectContaining({ id: INST })] },
    });
    expect(await flagRows()).toEqual(notVerified);

    const human = await run('--apply', '--yes');
    expect(human.exitCode).toBe(1);
    expect(human.printed).toContain(`but 1 installed package(s) could not be read (${INST}@2.1.0), and `
      + '1 table(s) of this database hold rows and are declared by nothing here (vsh_site). They were NOT examined');
  }, CASE_TIMEOUT_MS);

  it('with an object made in Studio, a record that cannot be read at all still refuses --apply', async () => {
    writeFileSync(join(ledger, `${INST}.json`), '{ not json');
    await makeStudioObject();
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ error: 'installed_packages_not_read', installedPackages: { notRead: [expect.objectContaining({ reason: 'unreadable_file' })] } });
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual([]);
  }, CASE_TIMEOUT_MS);

  describe.each(['object', 'default'] as const)('an app whose own datasource cannot be connected (bound by the %s)', (binding) => {
    const unreached = `1 object(s) of the installed apps are kept in a datasource that could not be connected here (vsi_place of ${INST} in 'own_ds')`;
    const outOfReach = [{ object: 'vsi_place', package: INST, datasource: 'own_ds' }];
    beforeEach(async () => {
      install({ loads: true, manifest: inOwnDatasource(binding, false) });
      await sql(db, 'DELETE FROM vsh_site');
    });

    it('--apply is refused and names the object, a dry run is incomplete, and --object says it was not scanned', async () => {
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({ error: 'installed_packages_not_read', installedPackages: { read: [{ id: INST }], notRead: [] } });
      expect(applied.payload.message).toContain(`Refused: ${unreached}`);
      expect(applied.payload.message).toContain('Nothing was written.');
      expect(applied.exitCode).toBe(1);
      expect(await flagRows()).toEqual([]);

      const scanned = await run('--json');
      expect(scanned.payload).toMatchObject({ gatePassed: true, incomplete: 'installed_packages_not_read', objectsOutOfReach: outOfReach });
      expect(scanned.payload.scan.scannedObjects).not.toContain('vsi_place');
      const human = await run();
      expect(human.printed).toContain('--apply is refused until each datasource named above can be connected.');
      expect(human.printed).not.toMatch(/re-run with --apply/i);

      const narrowed = await run('--object', 'vsi_place', '--apply', '--yes');
      expect(narrowed.exitCode).toBe(0);
      expect(narrowed.printed).toContain(`Not scanned: ${unreached}`);
      expect(narrowed.printed).not.toContain('Scan clean');
      expect(await flagRows()).toEqual([]);
    }, CASE_TIMEOUT_MS);

    it('with an object made in Studio, --apply names the object, records no verified run and fails', async () => {
      await makeStudioObject();
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({ gatePassed: false, incomplete: 'installed_packages_not_read', objectsOutOfReach: outOfReach });
      expect(applied.exitCode).toBe(1);
      expect(await flagRows()).toEqual(notVerified);
      const human = await run('--apply', '--yes');
      expect(human.printed).toContain(`but ${unreached.replace(' of the installed apps', '')}. They were NOT examined`);
      expect(human.printed).not.toContain('Scan clean');
    }, CASE_TIMEOUT_MS);

    it('control: once it connects, --apply scans the object there and records the flag', async () => {
      install({ loads: true, manifest: inOwnDatasource(binding, true) });
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null });
      expect(applied.payload).not.toHaveProperty('objectsOutOfReach');
      expect(applied.payload.scan.scannedObjects).toContain('vsi_place');
      expect(applied.exitCode).toBe(0);
      expect(await flagRows()).toEqual(verified);
    }, CASE_TIMEOUT_MS);
  });

  // One install record may carry several packages, each registered under an id
  // of its own. Their objects are the app's, not made in Studio.
  describe('an install record that carries two packages, and no object made in Studio', () => {
    const MODULE = 'com.example.vsmodule';
    const module = {
      id: MODULE, name: 'vsmodule', version: '2.1.0', type: 'module', namespace: 'vsm',
      objects: [{ name: 'vsm_thing', label: 'Thing', fields: { title: { name: 'title', label: 'Title', type: 'text' }, spot: { name: 'spot', label: 'Spot', type: 'location' } } }],
    };
    const unit = (member: object) => ({ manifest: { id: INST, name: 'vsi', version: '2.1.0', type: 'app' }, packages: [{ manifest: instManifest }, { manifest: member }] });

    it('--apply is refused over a table that nothing declares, and recorded without one', async () => {
      install({ loads: true, manifest: unit(module) });
      const refused = await run('--apply', '--yes', '--json');
      expect(refused.payload).toMatchObject({ error: 'tables_not_declared', message: expect.stringContaining('(vsh_site)') });
      expect(await flagRows()).toEqual([]);

      await sql(db, 'DELETE FROM vsh_site');
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null });
      expect(applied.payload.scan.scannedObjects).toEqual(expect.arrayContaining(['vsi_place', 'vsm_thing']));
      expect(await flagRows()).toEqual(verified);
    }, CASE_TIMEOUT_MS);

    it('--apply is refused over another app that does not load', async () => {
      install({ loads: true, manifest: unit(module) });
      await sql(db, 'DELETE FROM vsh_site');
      const OLD = 'com.example.vsold';
      writeFileSync(join(ledger, `${OLD}.json`), JSON.stringify({
        packageId: OLD, versionId: '1.0.0', manifestId: OLD, version: '1.0.0',
        manifest: { id: OLD, name: 'vsold', version: '1.0.0', type: 'app', namespace: 'vsold', engines: { protocol: '^3' } },
        installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin', withSampleData: false,
      }));
      const refused = await run('--apply', '--yes', '--json');
      expect(refused.payload).toMatchObject({ error: 'installed_packages_not_read', message: expect.stringContaining(`${OLD}@1.0.0`) });
      expect(await flagRows()).toEqual([]);
    }, CASE_TIMEOUT_MS);

    it('--apply is refused over a datasource that cannot be connected, and names the package that keeps the object there', async () => {
      const { datasources } = inOwnDatasource('object', false);
      install({ loads: true, manifest: unit({ ...module, datasources, objects: module.objects.map((object) => ({ ...object, datasource: 'own_ds' })) }) });
      await sql(db, 'DELETE FROM vsh_site');
      const refused = await run('--apply', '--yes', '--json');
      expect(refused.payload).toMatchObject({ error: 'installed_packages_not_read', message: expect.stringContaining(`(vsm_thing of ${MODULE} in 'own_ds')`) });
      expect(await flagRows()).toEqual([]);
    }, CASE_TIMEOUT_MS);
  });

  // What this --apply did before the installed apps were composed is what the
  // stored row alone gave it: an object to scan, or none.
  describe('an object of the installed app, as stored in the database', () => {
    const store = (type: string, packageId: string | null, body: object) =>
      sql(db, 'INSERT INTO sys_metadata (id, name, type, scope, metadata, state, version, package_id) '
        + `VALUES ('md2', 'vsi_place', '${type}', 'environment', '${JSON.stringify(body)}', 'active', 1, ${packageId === null ? 'NULL' : `'${packageId}'`})`);

    it.each([['no package', null], ['the app itself', INST]])('its whole definition, bound to %s: --apply is not refused, names the table and records no verified run', async (_label, packageId) => {
      await store('object', packageId, { ...instManifest.objects[0], label: 'My place' });
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({ gatePassed: false, incomplete: 'tables_not_declared', undeclaredTables: ['vsh_site'] });
      expect(applied.exitCode).toBe(1);
      expect(await flagRows()).toEqual(notVerified);
    }, CASE_TIMEOUT_MS);

    it('a field added to it: --apply is refused as before', async () => {
      await store('object_extension', `${INST}.custom`, { extend: 'vsi_place', name: 'vsi_place', fields: { note: { name: 'note', label: 'Note', type: 'text' } } });
      const refused = await run('--apply', '--yes', '--json');
      expect(refused.payload).toMatchObject({ error: 'tables_not_declared' });
      expect(await flagRows()).toEqual([]);
    }, CASE_TIMEOUT_MS);
  });

  it('with no app installed, the refusal does not send the operator to a build this deployment lacks', async () => {
    rmSync(ledger, { recursive: true, force: true });
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload.error).toContain('No app objects are loaded');
    expect(applied.payload.error).toContain(`no app is installed in ${ledger}`);
    expect(applied.payload.error).not.toContain('Run "os build" in your project root first');
    expect(applied.exitCode).toBe(1);
  }, CASE_TIMEOUT_MS);
});
