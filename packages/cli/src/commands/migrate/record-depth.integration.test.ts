// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate record-depth` against a real SQLite database: the list of the
 * people whose record reach changes, in both directions, composed as `os serve`
 * composes the deployment, and the database left exactly as it was.
 *
 * The comparison itself is pinned where it lives
 * (`packages/plugins/plugin-security/src/record-reach-report.test.ts`). These
 * cases hold what the command adds: the boot that reaches the positions and
 * permission sets a compiled app ships, the two printed forms, the refusals,
 * and the exit status.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { isExitSignal } from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateRecordDepth from './record-depth.js';

// [#10126] Pay the first transform of these dist-resolved workspace deps at
// MODULE LOAD: the command reaches them through dynamic `import()`s inside
// `run()`, which vitest clocks (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/service-datasource';
import '@objectstack/driver-turso';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/cloud-connection';
import '@objectstack/spec/migrations';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(HERE, '..', '..', '..');
const CASE_TIMEOUT_MS = 180_000;
const ORG = 'org_rdc';

const crud = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const ARTIFACT = {
  manifest: { id: 'com.example.rdc', name: 'rdc', version: '1.0.0', type: 'app', namespace: 'rdc' },
  objects: [{
    name: 'rdc_deal', label: 'Deal', sharingModel: 'private',
    fields: { title: { name: 'title', label: 'Title', type: 'text' } },
  }],
  permissions: [
    { name: 'rdc_lead', label: 'Lead', objects: { rdc_deal: { ...crud, readScope: 'unit_and_below', writeScope: 'unit_and_below' } } },
    { name: 'rdc_view', label: 'Viewer', objects: { rdc_deal: { allowRead: true, readScope: 'unit' } } },
  ],
  positions: [
    { name: 'rdc_lead', label: 'Lead', permissionSets: ['rdc_lead'] },
    { name: 'rdc_viewer', label: 'Viewer', permissionSets: ['rdc_view'] },
  ],
};

let dir: string;
let db: string;
const savedCwd = process.cwd();
const ENV_KEYS = ['OS_ARTIFACT_PATH', 'OS_DATABASE_URL', 'DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME', 'NODE_ENV',
  'OS_AUTH_SECRET', 'AUTH_SECRET', 'BETTER_AUTH_SECRET', 'OS_ENVIRONMENT_ID'] as const;
const savedEnv: Record<string, string | undefined> = {};

const open = (file: string): SqlDriver =>
  new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });

/** Every table's rows and the schema, digested on a connection of our own. */
async function digest(file: string): Promise<string> {
  const driver = open(file);
  try {
    const k = (driver as any).knex;
    const schema = await k('sqlite_master').select('type', 'name', 'sql').orderBy(['type', 'name']);
    const hash = createHash('sha256').update(JSON.stringify(schema));
    for (const table of schema.filter((row: any) => row.type === 'table')) {
      hash.update(JSON.stringify([table.name, await k.raw(`SELECT * FROM "${table.name}"`)]));
    }
    return hash.digest('hex');
  } finally {
    await driver.disconnect();
  }
}

async function run(argv: string[]): Promise<{ payload: any; exitCode: number; printed: string }> {
  const savedExit = process.exitCode;
  const swallow = ((_chunk: unknown, ...rest: unknown[]) => {
    const cb = rest.find((a) => typeof a === 'function') as (() => void) | undefined;
    if (cb) cb();
    return true;
  }) as typeof process.stdout.write;
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(swallow);
  vi.spyOn(process.stderr, 'write').mockImplementation(swallow);
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let thrownExit: number | undefined;
  try {
    try {
      await MigrateRecordDepth.run(argv, { root: CLI_ROOT });
    } catch (error) {
      if (!isExitSignal(error)) throw error;
      thrownExit = (error as { oclif?: { exit?: number } }).oclif?.exit;
    }
    const out = stdout.mock.calls.map((c) => String(c[0])).join('').trim();
    let payload: any;
    try { payload = JSON.parse(out); } catch { payload = { unparsed: out.slice(-400) }; }
    const printed = log.mock.calls.map((c) => c.map(String).join(' ')).join('\n').replace(/\u001b\[[0-9;]*m/g, '');
    return { payload, exitCode: thrownExit ?? (process.exitCode as number | undefined) ?? 0, printed };
  } finally {
    process.exitCode = savedExit;
    vi.restoreAllMocks();
  }
}

beforeAll(async () => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.NODE_ENV = 'production';
  process.env.OS_AUTH_SECRET = 'record-depth-'.padEnd(40, 'x');
  dir = mkdtempSync(join(tmpdir(), 'os-record-depth-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  process.env.OS_HOME = join(dir, 'home');
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(ARTIFACT));

  // The database a served deployment holds: its tables, then the people.
  db = join(dir, 'app.db');
  const seed = await bootSchemaStack({
    jsonOutput: false, databaseUrl: `file:${db}`, projectRoot: dir, composeHostStack: true, composeServedPlatform: true,
    composeAuthGatedSecurity: true, hydrateMetadata: false,
  });
  await seed.shutdown();
  const driver = open(db);
  try {
    const insert = async (table: string, rows: Array<Record<string, unknown>>) => { await (driver as any).knex(table).insert(rows); };
    await insert('sys_organization', [{ id: ORG, name: 'Example Org', slug: 'default' }]);
    await insert('sys_user', [{ id: 'u_pat', name: 'Pat', email: 'pat@example.test' }, { id: 'u_lee', name: 'Lee', email: 'lee@example.test' }]);
    await insert('sys_member', ['u_pat', 'u_lee'].map((id) => ({ id: `m_${id}`, user_id: id, organization_id: ORG, role: 'member' })));
    await insert('sys_business_unit', [['bu_east', 'East'], ['bu_west', 'West'], ['bu_home', 'Home']]
      .map(([id, name]) => ({ id, name, organization_id: ORG })));
    await insert('sys_business_unit_member', [{ id: 'bm_lee', user_id: 'u_lee', business_unit_id: 'bu_home', organization_id: ORG }]);
    const post = (user_id: string, position: string, business_unit_id: string | null) =>
      ({ id: `${user_id}_${position}`, user_id, position, business_unit_id, organization_id: ORG });
    await insert('sys_user_position', [
      post('u_pat', 'rdc_lead', 'bu_east'), post('u_pat', 'rdc_viewer', 'bu_west'),
      post('u_lee', 'rdc_lead', null), post('u_lee', 'rdc_viewer', 'bu_west'),
    ]);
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

// The command takes `process.cwd()` as the project root, as a real invocation does.
beforeEach(() => { process.chdir(dir); });
afterEach(() => { process.chdir(savedCwd); });

const summary = (payload: any) => payload.people.map((p: any) => [p.name, p.organization, ...p.changes.map((c: any) =>
  `${c.access} ${c.objects} +${c.gained.map((u: any) => u.name)} -${c.lost.map((u: any) => u.name)} ${c.repairs.map((r: any) => `${r.kind}:${r.position}`)}`)]);

describe('os migrate record-depth', () => {
  it('lists each person whose reach changes, in both directions, and writes nothing', async () => {
    const before = await digest(db);
    const { payload, exitCode } = await run(['--database-url', `file:${db}`, '--json']);
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toBeUndefined();
    expect(exitCode).toBe(0);
    expect(payload).toMatchObject({ checked: 2, changed: 2 });
    expect(summary(payload)).toEqual([
      ['Lee', 'Example Org',
        'read rdc_deal +Home - give_assignment_its_unit:rdc_lead',
        'write rdc_deal +Home -West give_assignment_its_unit:rdc_lead'],
      ['Pat', 'Example Org',
        'write rdc_deal + -West assign_position_in_unit:rdc_lead'],
    ]);
    expect(payload.notCovered.length).toBeGreaterThan(0);
    expect(await digest(db)).toBe(before);
  }, CASE_TIMEOUT_MS);

  it('prints the units, the repair and what it does not cover', async () => {
    const { printed, exitCode } = await run(['--database-url', `file:${db}`]);
    expect(exitCode).toBe(0);
    for (const line of ['Pat <pat@example.test> (Example Org)', 'write rdc_deal', 'reach before: East, West', 'reach after:  East',
      "Assign position 'rdc_lead' in 'West' as well", 'Not covered by this list:', 'Nothing was written']) expect(printed).toContain(line);
  }, CASE_TIMEOUT_MS);

  it('refuses, rather than naming nobody, when the composition carries no security plugin', async () => {
    const secret = process.env.OS_AUTH_SECRET;
    delete process.env.OS_AUTH_SECRET;
    try {
      const { payload, exitCode } = await run(['--database-url', `file:${db}`, '--json']);
      expect(payload).toMatchObject({ error: 'security_plugin_not_composed' });
      expect(exitCode).toBe(1);
    } finally {
      process.env.OS_AUTH_SECRET = secret;
    }
  }, CASE_TIMEOUT_MS);

  it('answers an empty list, and creates no file, for a database that is not there', async () => {
    const absent = join(dir, 'absent.db');
    const { payload, exitCode } = await run(['--database-url', `file:${absent}`, '--json']);
    expect(payload).toMatchObject({ checked: 0, changed: 0, people: [] });
    expect(exitCode).toBe(0);
    expect(() => readFileSync(absent)).toThrow(/ENOENT/);
  }, CASE_TIMEOUT_MS);
});
