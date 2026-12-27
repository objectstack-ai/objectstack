// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A PLAIN boot (schema DDL neither held back nor skipped) of a composition that
 * reads the apps installed on the deployment binds each installed app's objects
 * to their driver, DDL-free, as the boot that holds its DDL back does.
 *
 * An installed app's objects are registered on `kernel:ready`, after the plain
 * boot's schema sync. Unbound, the driver knows none of their field types, so a
 * JSON column reads back as the stored text (`'{"lat":1,"lng":2}'`, `'[]'`)
 * instead of the value. The binding is the driver's DDL-free registration, so
 * the plain boot still creates nothing for them: a table the installed app
 * declares and the database lacks stays absent.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqlDriver } from '@objectstack/driver-sql';
import { bootSchemaStack } from './schema-migrate.js';

// Pay the first transform of these dist-resolved workspace deps at MODULE LOAD:
// the boot reaches them through dynamic `import()`s, which vitest clocks
// (`scripts/check-test-source-alias.mjs`).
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
import '@objectstack/spec/migrations';

const CASE_TIMEOUT_MS = 180_000;
const HOST = 'com.example.pbh';
const INST = 'com.example.pbi';
const ORG = 'org_pb';

const text = (name: string) => ({ [name]: { name, label: name, type: 'text' } });
const hostManifest = {
  id: HOST, name: 'pbh', version: '1.0.0', type: 'app', namespace: 'pbh',
  objects: [{ name: 'pbh_site', label: 'Site', fields: text('title') }],
};
const PLACE = {
  name: 'pbi_place', label: 'Place',
  fields: { ...text('title'), spot: { name: 'spot', label: 'Spot', type: 'location' }, tags: { name: 'tags', label: 'Tags', type: 'json' } },
};
const LATE = { name: 'pbi_late', label: 'Late', fields: text('title') };
const instManifest = { id: INST, name: 'pbi', version: '1.0.0', type: 'app', namespace: 'pbi', objects: [PLACE] };
const artifact = (...manifests: unknown[]) => ({
  manifest: { id: 'com.example.pbbundle', name: 'pbbundle', version: '1.0.0', type: 'app' },
  packages: manifests.map((manifest) => ({ manifest })),
});

let dir: string;
let seeded: string;
let db: string;
let ledger: string;
let cases = 0;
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
const tables = async (): Promise<string[]> =>
  (await sql(db, "SELECT name FROM sqlite_master WHERE type = 'table'")).map((r: { name: string }) => r.name);

function install(objects: unknown[]): void {
  mkdirSync(ledger, { recursive: true });
  writeFileSync(join(ledger, `${INST}.json`), JSON.stringify({
    packageId: INST, versionId: '1.0.0', manifestId: INST, version: '1.0.0',
    manifest: { ...instManifest, objects },
    installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin', withSampleData: false,
  }));
}

/** The boot `os migrate stored-references bind` takes: plain, over the host and the installed apps. */
const plainBoot = () => bootSchemaStack({
  jsonOutput: false, databaseUrl: `file:${db}`, projectRoot: dir,
  composeHostStack: true, composeServedPlatform: true, composeAuthGatedSecurity: true, composeInstalledPackages: true,
});

beforeAll(async () => {
  for (const key of ENV_KEYS) { savedEnv[key] = process.env[key]; delete process.env[key]; }
  dir = mkdtempSync(join(tmpdir(), 'os-plain-boot-installed-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  process.env.NODE_ENV = 'production';
  process.env.OS_AUTH_SECRET = 'plain-boot-installed-'.padEnd(40, 'x');
  process.env.OS_HOME = join(dir, 'home');
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
  ledger = join(dir, 'home', 'installed-packages');

  // What the served deployment left: both apps' tables, then a row of the installed one.
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(artifact(hostManifest, instManifest)));
  seeded = join(dir, 'seeded.db');
  const seed = await bootSchemaStack({ jsonOutput: false, databaseUrl: `file:${seeded}`, projectRoot: dir, composeHostStack: true, hydrateMetadata: false });
  await seed.shutdown();
  // The host app alone is compiled: the other one is installed.
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(artifact(hostManifest)));
  await sql(seeded, `INSERT INTO pbi_place (id, title, spot, tags, organization_id) VALUES ('p1', 'Dock', '${JSON.stringify({ lat: 1, lng: 2 })}', '[]', '${ORG}')`);
}, CASE_TIMEOUT_MS);

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
});

beforeEach(() => {
  db = join(dir, `case-${cases += 1}.db`);
  copyFileSync(seeded, db);
});
afterEach(() => {
  rmSync(ledger, { recursive: true, force: true });
});

describe('a plain boot over an installed app', () => {
  it('reads its JSON columns as JSON', async () => {
    install([PLACE]);
    const stack = await plainBoot();
    try {
      expect(stack.schemaSync).toBe('performed');
      const engine = stack.kernel.getService('objectql') as { find(object: string, query: unknown): Promise<any[]> };
      const [row] = await engine.find('pbi_place', { where: { id: 'p1' }, context: { isSystem: true, positions: [], permissions: [] } });
      expect(row).toMatchObject({ spot: { lat: 1, lng: 2 }, tags: [] });
      expect((stack.driver as any).managedObjectFields.has('pbi_place')).toBe(true);
    } finally {
      await stack.shutdown();
    }
  }, CASE_TIMEOUT_MS);

  it('creates no table it declares and the database lacks', async () => {
    install([PLACE, LATE]);
    const stack = await plainBoot();
    await stack.shutdown();
    expect(await tables()).not.toContain('pbi_late');
  }, CASE_TIMEOUT_MS);
});
