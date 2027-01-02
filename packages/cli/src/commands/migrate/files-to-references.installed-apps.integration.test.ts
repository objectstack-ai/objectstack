// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate files-to-references` over an app INSTALLED on the deployment: its
 * record is in the install ledger, its metadata is not in the compiled
 * artifact, and its table holds a file value in a legacy form.
 *
 * - The app loads: its records are read with the rest.
 * - The app does not load: `--apply` is refused before it boots to write, names
 *   the app and writes nothing, the flag included; a dry run names it and calls
 *   its answer incomplete.
 * - A directory with neither a config nor a compiled artifact composes the
 *   installed apps alone (#46124): `--apply` is refused while the database holds
 *   rows in a table none of them declares. Beside an object made in Studio it
 *   records the flag and names what it did not examine.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { isExitSignal } from '../../utils/format.js';
import { NO_DDL_EXECUTED_NOTICE } from '../../utils/schema-migration-plugins.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateFilesToReferences from './files-to-references.js';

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
import '@objectstack/service-storage';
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
import '@objectstack/spec/migrations';

const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CASE_TIMEOUT_MS = 180_000;
const HOST = 'com.example.frh';
const INST = 'com.example.fri';
const ORG = 'org_fr';
const FLAG = 'adr-0104-file-references';
const EXTERNAL = 'https://files.example.com/deed.png';

const hostManifest = {
  id: HOST, name: 'frh', version: '1.0.0', type: 'app', namespace: 'frh',
  objects: [{ name: 'frh_item', label: 'Item', fields: { title: { name: 'title', label: 'Title', type: 'text' }, photo: { name: 'photo', label: 'Photo', type: 'image' } } }],
};
const instManifest = {
  id: INST, name: 'fri', version: '2.1.0', type: 'app', namespace: 'fri',
  objects: [{ name: 'fri_doc', label: 'Doc', fields: { title: { name: 'title', label: 'Title', type: 'text' }, scan: { name: 'scan', label: 'Scan', type: 'image' }, pages: { name: 'pages', label: 'Pages', type: 'image', multiple: true } } }],
};
const artifact = (...manifests: unknown[]) => ({
  manifest: { id: 'com.example.frbundle', name: 'frbundle', version: '1.0.0', type: 'app' },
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
      await MigrateFilesToReferences.run([...argv, '--database-url', `file:${db}`], { root: CLI_ROOT });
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
  dir = mkdtempSync(join(tmpdir(), 'os-files-to-references-installed-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  process.env.NODE_ENV = 'production';
  process.env.OS_AUTH_SECRET = 'files-to-references-installed-'.padEnd(40, 'x');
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
    await knex('frh_item').insert({ id: 'i1', title: 'Chair', organization_id: ORG });
    // The installed app's file value in a legacy form: an external URL, which the migration names and leaves alone.
    await knex('fri_doc').insert({ id: 'd1', title: 'Deed', scan: EXTERNAL, organization_id: ORG });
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

describe('files-to-references over an installed app the release loads', () => {
  beforeEach(() => install({ loads: true }));

  it('reads its records with the rest, and --apply records a run that covers them', async () => {
    const dry = await run('--json');
    expect(dry.payload.backfill.scannedObjects).toEqual(expect.arrayContaining(['frh_item', 'fri_doc']));
    expect(dry.payload).toMatchObject({
      incomplete: null,
      installedPackages: { ledger, read: [{ id: INST, version: '2.1.0' }], notRead: [] },
      backfill: { externalUrls: 1, actions: [expect.objectContaining({ object: 'fri_doc', recordId: 'd1', kind: 'external_url_skipped' })] },
    });
    expect(await flagRows()).toEqual([]);

    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload.backfill.scannedObjects).toContain('fri_doc');
    expect(applied.payload.verify.scannedObjects).toContain('fri_doc');
    expect(applied.payload.installedPackages.notRead).toEqual([]);
    expect(await flagRows()).toHaveLength(1);
  }, CASE_TIMEOUT_MS);
});

describe('files-to-references over an installed app whose JSON column holds a local file URL', () => {
  const LOCAL = '/api/v1/storage/files/fri_page_1';
  beforeEach(async () => {
    install({ loads: true });
    // A multi-valued file field is a JSON column: a list holding one URL that already names a file.
    await sql(db, `UPDATE fri_doc SET pages = '${JSON.stringify([LOCAL])}' WHERE id = 'd1'`);
  });

  it('--apply reads it as a list and rewrites the URL to the bare file id', async () => {
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload.backfill.actions).toEqual(expect.arrayContaining([
      expect.objectContaining({ object: 'fri_doc', recordId: 'd1', field: 'pages', kind: 'resolved_local_url', after: 'fri_page_1' }),
    ]));
    expect(await sql(db, "SELECT pages FROM fri_doc WHERE id = 'd1'")).toEqual([{ pages: JSON.stringify(['fri_page_1']) }]);
  }, CASE_TIMEOUT_MS);
});

describe('files-to-references over an installed app the release does not load', () => {
  beforeEach(() => install({ loads: false }));

  it('--apply is refused, names the app and writes nothing', async () => {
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
    expect(await sql(db, "SELECT scan FROM fri_doc WHERE id = 'd1'")).toEqual([{ scan: EXTERNAL }]);
  }, CASE_TIMEOUT_MS);

  it('a dry run reads what loads, names the app and calls the answer incomplete', async () => {
    const dry = await run('--json');
    expect(dry.payload.backfill.scannedObjects).toContain('frh_item');
    expect(dry.payload.backfill.scannedObjects).not.toContain('fri_doc');
    expect(dry.payload.installedPackages.notRead).toEqual([expect.objectContaining({ id: INST })]);
    expect(dry.payload).toMatchObject({ gatePassed: true, incomplete: 'installed_packages_not_read' });
    expect(dry.exitCode).toBe(0);

    const human = await run();
    expect(human.printed).toContain('1 installed package(s) could not be read, so this answer is INCOMPLETE');
    expect(human.printed).toContain(`The installed package ${INST}@2.1.0 was built for another protocol major`);
    expect(human.printed).not.toMatch(/re-run with --apply/i);
    expect(human.printed).toContain('--apply is refused until each installed package named above can be read.');
    expect(await flagRows()).toEqual([]);
  }, CASE_TIMEOUT_MS);
});

describe('files-to-references over an installed app that stops loading between the two boots', () => {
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
    expect(applied.payload.message).toContain('No value was converted, no column was moved and no flag was recorded');
    expect(applied.payload.message).not.toContain('Nothing was written.');
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual([]);
    expect(await sql(db, "SELECT scan FROM fri_doc WHERE id = 'd1'")).toEqual([{ scan: EXTERNAL }]);
  }, CASE_TIMEOUT_MS);
});

describe('files-to-references under a host config that exists and cannot be loaded', () => {
  const config = (): string => join(dir, 'objectstack.config.mjs');
  beforeEach(() => {
    install({ loads: true });
    writeFileSync(config(), "throw new Error('OS_TEST_FILES_TO_REFERENCES_CONFIG is not set');\n");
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

  // The dry run never reaches its closing line here: the storage service's
  // crypto is composed from the host config's plugins (`oneShotCrypto`), and an
  // unreadable config is refused before anything boots. Were the run let
  // through, its closing line would call the answer incomplete as value-shapes'
  // does (`verifiedRunIncomplete`, pinned in that command's suite).
  it('a dry run is refused before it boots, and does not suggest --apply', async () => {
    const dry = await run('--json');
    expect(dry.payload.error).toContain('objectstack.config.mjs could not be read (OS_TEST_FILES_TO_REFERENCES_CONFIG is not set)');
    expect(dry.exitCode).toBe(1);

    const human = await run();
    expect(human.exitCode).toBe(1);
    expect(human.printed).not.toMatch(/re-run with --apply/i);
    expect(await flagRows()).toEqual([]);
  }, CASE_TIMEOUT_MS);
});

describe('files-to-references in a project, over what it does not examine', () => {
  const unreached = `1 object(s) are kept in a datasource that could not be connected here (fri_doc of ${INST} in 'own_ds')`;
  const verified = [{ verified_at: expect.any(String), blocking: 0 }];

  it('a leftover table is named, and the run is recorded', async () => {
    // The app is not installed any more; its table and its row are still there.
    const left = await sql(db, 'SELECT * FROM fri_doc');
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: 'tables_not_declared', undeclaredTables: ['fri_doc'] });
    expect(applied.exitCode).toBe(0);
    expect(await flagRows()).toEqual(verified);
    expect(await sql(db, 'SELECT * FROM fri_doc')).toEqual(left);

    const human = await run('--apply', '--yes');
    expect(human.exitCode).toBe(0);
    expect(human.printed).toContain('But 1 table(s) of this database hold rows and are declared by nothing here (fri_doc). They were NOT examined.');
    expect(human.printed).toContain('media value shapes are now ENFORCED');
    expect(human.printed).not.toContain('Self-check passed — ');
    const dry = await run();
    expect(dry.exitCode).toBe(0);
    expect(dry.printed).toContain('--apply is not refused over this, and records the verified run.');
  }, CASE_TIMEOUT_MS);

  describe.each(['object', 'default'] as const)('an installed app whose datasource cannot be connected (bound by the %s)', (binding) => {
    it('is named and left out, nothing is converted in its place, and no run is a verified one', async () => {
      // An earlier run had verified the flag: this one closes it.
      expect((await run('--apply', '--yes', '--json')).exitCode).toBe(0);
      expect(await flagRows()).toEqual(verified);
      install({ loads: true, manifest: inOwnDatasource(binding, false) });
      const primaryRows = await sql(db, 'SELECT * FROM fri_doc');
      expect(primaryRows).not.toEqual([]);
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({
        gatePassed: false, gateFailures: [expect.stringContaining(unreached)], columnMove: null, columnsMovedAt: null,
        incomplete: 'installed_packages_not_read', objectsOutOfReach: [{ object: 'fri_doc', package: INST, datasource: 'own_ds' }],
      });
      expect(applied.payload.verify.scannedObjects).toContain('frh_item');
      expect(applied.payload.verify.scannedObjects).not.toContain('fri_doc');
      expect(applied.exitCode).toBe(1);
      expect(await flagRows()).toEqual(notVerified);

      const dry = await run();
      expect(dry.exitCode).toBe(1);
      expect(dry.printed).toContain(`Gate not passed: ${unreached}. They were NOT examined, so this is no verified run.`);
      expect(dry.printed).toContain('--apply would do the rest, record NO verified run and end with a failure.');
      // A narrowed run records nothing and ends as it did, and now names the object.
      const narrowed = await run('--object', 'fri_doc', '--apply', '--yes');
      expect(narrowed.exitCode).toBe(0);
      expect(narrowed.printed).toContain(`Not converted or checked: ${unreached}`);
      expect(await sql(db, 'SELECT * FROM fri_doc')).toEqual(primaryRows);
    }, CASE_TIMEOUT_MS);

    it('control: once it connects, the object is checked there and the run is recorded', async () => {
      install({ loads: true, manifest: inOwnDatasource(binding, true) });
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null });
      expect(applied.payload.verify.scannedObjects).toEqual(expect.arrayContaining(['frh_item', 'fri_doc']));
      expect(applied.exitCode).toBe(0);
      expect(await flagRows()).toEqual(verified);
    }, CASE_TIMEOUT_MS);
  });

  // Not an installed app's: the engine has no driver for the datasource the package names as its default.
  it('the project\'s own object in a datasource that cannot be connected is named too', async () => {
    const compiled = readFileSync(process.env.OS_ARTIFACT_PATH!, 'utf8');
    try {
      writeFileSync(process.env.OS_ARTIFACT_PATH!, JSON.stringify(artifact({ ...inOwnDatasource('default', false), ...hostManifest, defaultDatasource: 'own_ds' })));
      await sql(db, 'DELETE FROM fri_doc');
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({ gatePassed: false, objectsOutOfReach: [{ object: 'frh_item', datasource: 'own_ds' }] });
      expect(applied.exitCode).toBe(1);
      expect(await flagRows()).toEqual(notVerified);
    } finally {
      writeFileSync(process.env.OS_ARTIFACT_PATH!, compiled);
    }
  }, CASE_TIMEOUT_MS);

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
      await sql(db, 'DELETE FROM fri_doc');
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
    const CHECKED = { scan: { name: 'scan', label: 'Scan', type: 'image' } };
    it.each([
      ['up, with a field the command checks', () => inMode('external', true, CHECKED)],
      ['up, only text', () => inMode('external', true, {})],
      ['down', () => inMode('external', false, CHECKED)],
      ['declared validate-only', () => inMode('validate-only', true, CHECKED)],
      ['whose object has no external block', () => inMode('external', true, CHECKED, false)],
    ])('an external datasource %s: its object is named, the run passes and the record does not claim it', async (_case, manifest) => {
      await verifiedBefore();
      install({ loads: true, manifest: manifest() });
      const externalObjects = [{ object: 'fri_doc', package: INST, datasource: 'own_ds' }];
      for (const args of [[], ['--apply', '--yes']]) {
        const ran = await run(...args, '--json');
        expect(ran.payload).toMatchObject({ gatePassed: true, incomplete: null, externalObjects });
        expect(ran.payload).not.toHaveProperty('objectsOutOfReach');
        expect(ran.exitCode).toBe(0);
      }
      expect(await flagRows()).toEqual(verified);
      expect(JSON.parse((await sql(db, `SELECT details FROM sys_migration WHERE id = '${FLAG}'`))[0].details)).toMatchObject({ external_objects: ['fri_doc'] });
    }, CASE_TIMEOUT_MS);

    // External is what the datasource declares: neither the object's block nor being down makes it so.
    it.each([['no schemaMode', undefined], ['a mistyped schemaMode', 'externel']])('a datasource with %s that is down closes the gate, whatever the object says', async (_case, mode) => {
      await verifiedBefore();
      install({ loads: true, manifest: inMode(mode, false, CHECKED) });
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({ gatePassed: false, incomplete: 'installed_packages_not_read', objectsOutOfReach: [{ object: 'fri_doc' }] });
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
    await sql(db, 'DELETE FROM fri_doc');
    const store = async (type: string, name: string, body: object) => sql(db, 'INSERT INTO sys_metadata (id, name, type, state, metadata) '
      + `VALUES ('${type}_${name}', '${name}', '${type}', 'active', '${JSON.stringify(body)}')`);
    await store('datasource', 'made_ds', { name: 'made_ds', label: 'Made', driver: 'sqlite', origin: 'runtime', ...(schemaMode ? { schemaMode, external: {} } : {}), config: { filename: join('.objectstack', 'data', `made-${cases}.db`) } });
    await store('object', 'studio_far', { name: 'studio_far', label: 'Far', datasource: 'made_ds', fields: { scan: { name: 'scan', label: 'Scan', type: 'image' } }, ...(block ? { external: { remoteName: 'far' } } : {}) });
    const applied = await run('--apply', '--yes', '--json');
    const named = [{ object: 'studio_far', datasource: 'made_ds' }];
    expect(applied.payload).toMatchObject(passes
      ? { gatePassed: true, incomplete: null, externalObjects: named }
      : { gatePassed: false, incomplete: 'installed_packages_not_read', objectsOutOfReach: named });
    expect(applied.payload).not.toHaveProperty(passes ? 'objectsOutOfReach' : 'externalObjects');
    expect(applied.exitCode).toBe(passes ? 0 : 1);
    expect(await flagRows()).toEqual(passes ? [{ verified_at: expect.any(String), blocking: 0 }] : notVerified);
    const [{ details }] = await sql(db, `SELECT details FROM sys_migration WHERE id = '${FLAG}'`);
    expect(JSON.parse(details).external_objects).toEqual(passes ? ['studio_far'] : undefined);
  }, CASE_TIMEOUT_MS);

  // The server connects such a datasource at its start; no `os migrate` boot does.
  it('an object in a datasource made in Setup closes the gate, and the answer says why', async () => {
    await sql(db, 'DELETE FROM fri_doc');
    const store = async (type: string, name: string, body: object) => sql(db, 'INSERT INTO sys_metadata (id, name, type, state, metadata) '
      + `VALUES ('${type}_${name}', '${name}', '${type}', 'active', '${JSON.stringify(body)}')`);
    await store('datasource', 'made_ds', { name: 'made_ds', label: 'Made', driver: 'sqlite', origin: 'runtime', config: { filename: join('.objectstack', 'data', `made-${cases}.db`) } });
    await store('object', 'studio_far', { name: 'studio_far', label: 'Far', datasource: 'made_ds', fields: { scan: { name: 'scan', label: 'Scan', type: 'image' } } });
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

describe('files-to-references in a directory with neither a config nor a compiled artifact', () => {
  let artifactPath: string | undefined;
  beforeEach(() => {
    install({ loads: true });
    const empty = join(dir, 'empty');
    mkdirSync(empty, { recursive: true });
    artifactPath = process.env.OS_ARTIFACT_PATH;
    process.env.OS_ARTIFACT_PATH = join(empty, 'dist', 'objectstack.json');
    process.chdir(empty);
  });
  afterEach(() => { process.env.OS_ARTIFACT_PATH = artifactPath; });
  /** An object made in Studio, as `sys_metadata` holds one. */
  const makeStudioObject = () => {
    const studio = JSON.stringify({ name: 'studio_note', label: 'Note', fields: { title: { name: 'title', label: 'Title', type: 'text' } } });
    return sql(db, "INSERT INTO sys_metadata (id, name, type, scope, metadata, state, version) "
      + `VALUES ('md1', 'studio_note', 'object', 'environment', '${studio}', 'active', 1)`);
  };

  // [#47951] Another system owns an external datasource: its object is left out and named, and the flag is recorded.
  it.each([
    ['the installed apps alone', 'object', false], ['the installed apps alone', 'default', false],
    ['beside an object made in Studio', 'object', true], ['beside an object made in Studio', 'default', true],
  ] as const)('%s, an external object (bound by the %s) is named, and --apply records the flag', async (_case, binding, studio) => {
    const verified = [{ verified_at: expect.any(String), blocking: 0 }];
    if (studio) await makeStudioObject();
    await sql(db, 'DELETE FROM frh_item');
    await sql(db, 'DELETE FROM fri_doc');
    const app = inOwnDatasource(binding, true);
    install({ loads: true, manifest: {
      ...app, datasources: app.datasources.map((ds) => ({ ...ds, schemaMode: 'external', external: {} })),
      objects: app.objects.map((object) => ({ ...object, external: { remoteName: 'remote_rows' } })),
    } });
    const said = `Not examined, by design: 1 object(s) are kept in an external datasource, which this command never connects (fri_doc of ${INST} in 'own_ds'). With a file field: fri_doc. `
      + 'A file of this platform that only such a row names, by an id the other system wrote or in an older form (a URL or inline metadata), is not counted as in use: its bytes can be deleted once the last record of this platform lets it go. Before --apply, keep a copy of such a file. Where this server is allowed to write to that object, you can write the value again as the id of a stored file instead.';
    const dry = await run();
    expect(dry.exitCode).toBe(0);
    expect(dry.printed.split(said)).toHaveLength(2);
    expect(dry.printed).not.toMatch(/INCOMPLETE|reachable from where this runs/);
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null, externalObjects: [{ object: 'fri_doc', package: INST, datasource: 'own_ds' }] });
    expect(applied.payload).not.toHaveProperty('objectsOutOfReach');
    expect(applied.exitCode).toBe(0);
    expect(await flagRows()).toEqual(verified);
    expect((await run('--apply', '--yes')).printed.split(said)).toHaveLength(2);
  }, CASE_TIMEOUT_MS);

  // Neither the object's block nor being down makes a datasource external: only what it declares does.
  it.each([['no schemaMode', undefined], ['a mistyped schemaMode', 'externel']])('beside an object made in Studio, an external block on a datasource with %s that is down closes the gate', async (_case, mode) => {
    await makeStudioObject();
    await sql(db, 'DELETE FROM frh_item');
    await sql(db, 'DELETE FROM fri_doc');
    const app = inOwnDatasource('object', false);
    install({ loads: true, manifest: {
      ...app, datasources: app.datasources.map((ds) => ({ ...ds, ...(mode ? { schemaMode: mode } : {}) })),
      objects: app.objects.map((object) => ({ ...object, external: { remoteName: 'remote_rows' } })),
    } });
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ gatePassed: false, incomplete: 'installed_packages_not_read', objectsOutOfReach: [{ object: 'fri_doc' }] });
    expect(applied.payload).not.toHaveProperty('externalObjects');
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual(notVerified);
  }, CASE_TIMEOUT_MS);

  it('--apply is refused before it converts or moves anything, over a table that nothing here declares', async () => {
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ error: 'tables_not_declared', installedPackages: { read: [{ id: INST }], notRead: [] } });
    expect(applied.payload.message).toContain('Nothing was written.');
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual([]);
  }, CASE_TIMEOUT_MS);

  // Each package of an install record registers under an id of its own: its
  // objects are the app's, not made in Studio.
  it('--apply is refused over that table with an install record that carries two packages too', async () => {
    const module = {
      id: 'com.example.frmodule', name: 'frmodule', version: '2.1.0', type: 'module', namespace: 'frm',
      objects: [{ name: 'frm_thing', label: 'Thing', fields: { photo: { name: 'photo', label: 'Photo', type: 'image' } } }],
    };
    install({ loads: true, manifest: { manifest: { id: INST, name: 'fri', version: '2.1.0', type: 'app' }, packages: [{ manifest: instManifest }, { manifest: module }] } });
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ error: 'tables_not_declared', message: expect.stringContaining('(frh_item)') });
    expect(await flagRows()).toEqual([]);
  }, CASE_TIMEOUT_MS);

  // This --apply is not refused, as before the installed apps were composed. What
  // it did not examine may be in use, so it records no verified run.
  it('with an object made in Studio, an app that does not load and a table that nothing declares are named, and no verified run is recorded', async () => {
    install({ loads: false });
    await makeStudioObject();
    await sql(db, 'DELETE FROM fri_doc');
    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({
      gatePassed: false, columnsMovedAt: null, incomplete: 'installed_packages_not_read', undeclaredTables: ['frh_item'],
      gateFailures: [expect.stringContaining('1 table(s) of this database hold rows and are declared by nothing here (frh_item)')],
      installedPackages: { read: [], notRead: [expect.objectContaining({ id: INST, reason: 'incompatible_protocol' })] },
    });
    expect(applied.exitCode).toBe(1);
    expect(await flagRows()).toEqual(notVerified);

    const human = await run('--apply', '--yes');
    expect(human.exitCode).toBe(1);
    expect(human.printed).toContain(`Gate not passed: 1 installed package(s) could not be read (${INST}@2.1.0), and `
      + '1 table(s) of this database hold rows and are declared by nothing here (frh_item). They were NOT examined');

    const dry = await run();
    expect(dry.exitCode).toBe(1);
    expect(dry.printed).toContain('--apply would do the rest, record NO verified run and end with a failure.');
  }, CASE_TIMEOUT_MS);

  // The engine fails on such an object, and this command would skip it in silence.
  // The primary holds rows under its name, which are not the object's.
  describe.each(['object', 'default'] as const)('an app whose own datasource cannot be connected (bound by the %s)', (binding) => {
    const unreached = `1 object(s) of the installed apps are kept in a datasource that could not be connected here (fri_doc of ${INST} in 'own_ds')`;
    const outOfReach = [{ object: 'fri_doc', package: INST, datasource: 'own_ds' }];
    let primaryRows: unknown;
    beforeEach(async () => {
      install({ loads: true, manifest: inOwnDatasource(binding, false) });
      await sql(db, 'DELETE FROM frh_item');
      primaryRows = await sql(db, 'SELECT * FROM fri_doc');
      expect(primaryRows).not.toEqual([]);
    });

    it('--apply is refused and names the object, a dry run is incomplete, and --object says it was not converted', async () => {
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({ error: 'installed_packages_not_read', installedPackages: { read: [{ id: INST }], notRead: [] } });
      expect(applied.payload.message).toContain(`Refused: ${unreached}`);
      expect(applied.payload.message).toContain('Nothing was written.');
      expect(applied.exitCode).toBe(1);

      const checked = await run('--json');
      expect(checked.payload).toMatchObject({ gatePassed: true, incomplete: 'installed_packages_not_read', objectsOutOfReach: outOfReach, backfill: { scannedRecords: 0 } });

      const narrowed = await run('--object', 'fri_doc', '--apply', '--yes');
      expect(narrowed.exitCode).toBe(0);
      expect(narrowed.printed).toContain(`Not converted or checked: ${unreached}`);
      expect(narrowed.printed).not.toContain('Self-check passed over the named object(s)');
      expect(await flagRows()).toEqual([]);
      expect(await sql(db, 'SELECT * FROM fri_doc')).toEqual(primaryRows);
    }, CASE_TIMEOUT_MS);

    it('with an object made in Studio, --apply names the object, converts nothing in its place and records no verified run', async () => {
      await makeStudioObject();
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({ gatePassed: false, incomplete: 'installed_packages_not_read', objectsOutOfReach: outOfReach });
      expect(applied.exitCode).toBe(1);
      expect(await flagRows()).toEqual(notVerified);
      const human = await run('--apply', '--yes');
      expect(human.printed).toContain(`Gate not passed: ${unreached.replace(' of the installed apps', '')}. They were NOT examined`);
      expect(await sql(db, 'SELECT * FROM fri_doc')).toEqual(primaryRows);
    }, CASE_TIMEOUT_MS);

    it('control: once it connects, --apply checks the object there and records the flag', async () => {
      install({ loads: true, manifest: inOwnDatasource(binding, true) });
      const applied = await run('--apply', '--yes', '--json');
      expect(applied.payload).toMatchObject({ gatePassed: true, incomplete: null });
      expect(applied.payload).not.toHaveProperty('objectsOutOfReach');
      expect(applied.payload.verify.scannedObjects).toContain('fri_doc');
      expect(applied.exitCode).toBe(0);
    }, CASE_TIMEOUT_MS);
  });
});
