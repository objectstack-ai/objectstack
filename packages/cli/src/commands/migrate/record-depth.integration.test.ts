// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate record-depth` against a real SQLite database: the list of the
 * people whose record reach changes, what they gain apart from what they lose,
 * the people who own records and have a membership outside its dates, and the
 * assignments without a unit it names, composed as `os serve`
 * composes the deployment, and the database left exactly as it was.
 *
 * The comparison itself is pinned where it lives
 * (`packages/plugins/plugin-security/src/record-reach-report.test.ts`). These
 * cases hold what the command adds: the boot that reaches the positions and
 * permission sets a compiled app ships, the two printed forms, the refusals,
 * and the exit status. The packages installed on the deployment (#44895) are
 * read from its install ledger: the same app gives the same list from there,
 * and one the boot cannot load is named instead of passed over.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    { name: 'rdc_claim', label: 'Claim', objects: { rdc_deal: { allowRead: true, readScope: 'own', writeScope: 'org' } } },
  ],
  positions: [
    { name: 'rdc_lead', label: 'Lead', permissionSets: ['rdc_lead'] },
    { name: 'rdc_viewer', label: 'Viewer', permissionSets: ['rdc_view'] },
    { name: 'rdc_claimant', label: 'Claimant', permissionSets: ['rdc_claim'] },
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
    await insert('sys_user', [['u_pat', 'Pat'], ['u_lee', 'Lee'], ['u_kim', 'Kim'], ['u_uma', 'Uma'], ['u_una', 'Una'], ['u_ola', 'Ola']]
      .map(([id, name]) => ({ id, name, email: `${name!.toLowerCase()}@example.test` })));
    await insert('sys_member', ['u_pat', 'u_lee', 'u_kim', 'u_uma', 'u_una', 'u_ola'].map((id) => ({ id: `m_${id}`, user_id: id, organization_id: ORG, role: 'member' })));
    await insert('sys_business_unit', [['bu_east', 'East'], ['bu_west', 'West'], ['bu_home', 'Home']]
      .map(([id, name]) => ({ id, name, organization_id: ORG })));
    await insert('sys_business_unit', [{ id: 'bu_shut', name: 'Shut', organization_id: ORG, active: false }]);
    await insert('sys_business_unit_member', [['u_lee', 'bu_home'], ['u_uma', 'bu_home'], ['u_uma', 'bu_west']]
      .map(([user_id, business_unit_id]) => ({ id: `bm_${user_id}_${business_unit_id}`, user_id, business_unit_id, organization_id: ORG })));
    // Una's membership of East has ended, and she owns three deals; Ola is in a unit that is switched off.
    await insert('sys_business_unit_member', [
      { id: 'bm_una', user_id: 'u_una', business_unit_id: 'bu_east', organization_id: ORG, effective_from: '2025-01-01T00:00:00.000Z', effective_to: '2026-01-01T00:00:00.000Z' },
      { id: 'bm_ola', user_id: 'u_ola', business_unit_id: 'bu_shut', organization_id: ORG },
    ]);
    await insert('rdc_deal', ['d1', 'd2', 'd3'].map((id) => ({ id, title: id, owner_id: 'u_una', organization_id: ORG })));
    const post = (user_id: string, position: string, business_unit_id: string | null) =>
      ({ id: `${user_id}_${position}`, user_id, position, business_unit_id, organization_id: ORG });
    await insert('sys_user_position', [
      post('u_pat', 'rdc_lead', 'bu_east'), post('u_pat', 'rdc_viewer', 'bu_west'),
      post('u_lee', 'rdc_lead', null), post('u_lee', 'rdc_viewer', 'bu_west'),
      post('u_kim', 'rdc_lead', 'bu_east'), post('u_kim', 'rdc_claimant', 'bu_east'),
      post('u_uma', 'rdc_lead', null),
      post('u_ola', 'rdc_lead', null),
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

const reach = (r: any): string => (r === null ? '' : [...(r.organizationWide ? ['everything'] : []), ...r.units.map((u: any) => u.name), ...(r.reports ? ['reports'] : [])].join('+'));
const summary = (payload: any) => payload.people.map((p: any) => [p.name, p.organization, ...p.changes.map((c: any) =>
  `${c.access} ${c.objects} +${reach(c.gained)} -${reach(c.lost)} ${c.repairs.map((r: any) => `${r.kind}:${r.position}`)}`)]);

describe('os migrate record-depth', () => {
  it('lists each person whose reach changes, gains counted apart from losses, and writes nothing', async () => {
    const before = await digest(db);
    const { payload, exitCode } = await run(['--resolver-before', '--database-url', `file:${db}`, '--json']);
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toBeUndefined();
    expect(exitCode).toBe(0);
    expect(payload).toMatchObject({ before: 'depths', checked: 6, changed: 4, gaining: 1, losing: 4, membershipsOutsideDates: 1, uncountedObjects: [] });
    expect(summary(payload)).toEqual([
      ['Lee', 'Example Org',
        'read rdc_deal +Home - give_assignment_its_unit:rdc_lead',
        'write rdc_deal +Home -West give_assignment_its_unit:rdc_lead'],
      ['Kim', 'Example Org',
        'write rdc_deal + -everything grant_write_with_depth:rdc_claimant'],
      ['Ola', 'Example Org',
        'read rdc_deal + -Shut switch_unit_on:undefined',
        'write rdc_deal + -Shut switch_unit_on:undefined'],
      ['Pat', 'Example Org',
        'write rdc_deal + -West assign_in_second_unit:rdc_lead'],
    ]);
    expect(payload.owners).toEqual([expect.objectContaining({
      name: 'Una', unit: { id: 'bu_east', name: 'East' }, membership: 'ended', effectiveTo: '2026-01-01T00:00:00.000Z', inUnits: [],
      records: 3, recordsByObject: [{ object: 'rdc_deal', records: 3 }],
      noLongerReachedBy: [
        { userId: 'u_kim', name: 'Kim', email: 'kim@example.test', read: ['rdc_deal'], write: ['rdc_deal'] },
        { userId: 'u_pat', name: 'Pat', email: 'pat@example.test', read: ['rdc_deal'], write: ['rdc_deal'] },
      ],
    })]);
    expect(payload.unitlessAssignments).toEqual([expect.objectContaining({
      name: 'Uma', position: 'rdc_lead', memberOf: [{ id: 'bu_home', name: 'Home' }, { id: 'bu_west', name: 'West' }],
    })]);
    expect(payload.mixedDepths).toEqual([expect.objectContaining({ name: 'Pat' })]);
    expect(payload.notCovered.length).toBeGreaterThan(0);
    expect(await digest(db)).toBe(before);
  }, CASE_TIMEOUT_MS);

  it('prints what is gained before what is lost, the assignments without a unit, the posts of different depth, the repair and what it does not cover', async () => {
    const { printed, exitCode } = await run(['--resolver-before', '--database-url', `file:${db}`]);
    expect(exitCode).toBe(0);
    const lines = [
      'Reach gained (1)', 'Lee <lee@example.test> (Example Org)', '+ Home',
      'Reach lost (4)', 'Pat <pat@example.test> (Example Org)', 'write rdc_deal', 'reach before: East, West', 'reach after:  East', '- West', "assign position 'rdc_lead' there as well",
      'People who own records, with a business unit membership outside its dates (1)', 'Una <una@example.test> (Example Org)',
      'East: ended, from 2025-01-01 00:00 UTC to 2026-01-01 00:00 UTC; in today: no unit', 'owns 3 record(s): rdc_deal 3',
      '- no longer reached by Kim: read rdc_deal; write rdc_deal', '- no longer reached by Pat: read rdc_deal; write rdc_deal',
      "If the records are to stay with 'East', hand them over", "correct 'Effective To' or clear it", 'make them a member of it',
      'Assignments without a unit, held by people in several units (1)', 'Uma <uma@example.test> (Example Org)',
      'position rdc_lead, member of Home, West', 'read rdc_deal: unit_and_below',
      'For information: people whose posts bring different depths in different units (1)', 'Pat <pat@example.test> (Example Org)',
      'write rdc_deal: rdc_lead in East unit_and_below; rdc_viewer in West own',
      'Not covered by this list:', 'The reach of 4 changes: 1 gain, 4 lose (6 checked). 1 business unit membership(s) are outside their dates; the person owns records for 1 of them. Nothing was written',
    ];
    let from = 0;
    for (const line of lines) {
      const found = printed.indexOf(line, from);
      expect(found, `${line}\n---\n${printed}`).toBeGreaterThanOrEqual(0);
      from = found;
    }
  }, CASE_TIMEOUT_MS);

  it('without --resolver-before, takes every unit depth as one that begins to apply, and says so', async () => {
    const before = await digest(db);
    const { payload, exitCode } = await run(['--database-url', `file:${db}`, '--json']);
    expect(exitCode).toBe(0);
    // Uma, whose posts reach the same units with a resolver and with these rules, is named here only.
    expect(payload).toMatchObject({ before: 'own_records', checked: 6 });
    expect(summary(payload).find(([name]: string[]) => name === 'Uma')).toEqual(['Uma', 'Example Org',
      'read rdc_deal +Home+West - keep_own_records:rdc_lead,give_assignment_its_unit:rdc_lead',
      'write rdc_deal +Home+West - keep_own_records:rdc_lead,give_assignment_its_unit:rdc_lead']);
    expect(payload.owners).toEqual([expect.objectContaining({
      name: 'Una', records: 3,
      // Kim's organization-wide write depth needed no resolver, and no longer counts; no unit depth reached anybody.
      noLongerReachedBy: [{ userId: 'u_kim', name: 'Kim', email: 'kim@example.test', read: [], write: ['rdc_deal'] }],
    })]);
    expect(await digest(db)).toBe(before);

    const { printed } = await run(['--database-url', `file:${db}`]);
    expect(printed).toContain("Reach before: the person's own records for every unit or manager-chain depth");
    expect(printed).toContain('run this again with --resolver-before');
    expect(printed).toContain("set that depth to 'own' before the upgrade");
  }, CASE_TIMEOUT_MS);

  it('refuses, rather than leaving people out, while a row names no organization', async () => {
    // A database from before 18.0, whose organization columns still take no value.
    const earlier = join(dir, 'earlier.db');
    copyFileSync(db, earlier);
    const driver = open(earlier);
    try {
      const k = (driver as any).knex;
      await k.schema.alterTable('sys_user_position', (t: any) => { t.setNullable('organization_id'); });
      await k('sys_user_position').where({ id: 'u_pat_rdc_lead' }).update({ organization_id: null });
    } finally {
      await driver.disconnect();
    }
    const before = await digest(earlier);
    const { payload, exitCode } = await run(['--database-url', `file:${earlier}`, '--json']);
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toContain('1 row(s) of sys_user_position name no organization');
    expect(payload.error).toContain('os migrate organization-ownership');
    expect(payload.people).toBeUndefined();
    expect(exitCode).toBe(1);
    expect(await digest(earlier)).toBe(before);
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
    expect(payload).toMatchObject({ checked: 0, changed: 0, gaining: 0, losing: 0, people: [], unitlessAssignments: [], mixedDepths: [], membershipsOutsideDates: 0, owners: [], uncountedObjects: [] });
    expect(exitCode).toBe(0);
    expect(() => readFileSync(absent)).toThrow(/ENOENT/);
  }, CASE_TIMEOUT_MS);
});

/**
 * The same app and the same database, the app installed from a file: its
 * record is in the install ledger and the composed artifact is another app.
 */
describe('os migrate record-depth, with packages installed on the deployment (#44895)', () => {
  const HOST = { manifest: { id: 'com.example.host', name: 'host', version: '1.0.0', type: 'app', namespace: 'hst' } };
  let ledger: string;
  let artifact: string;

  const record = (id: string, manifest: unknown) => ({
    packageId: id, versionId: '1.0.0', manifestId: id, version: '1.0.0', manifest,
    installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin', withSampleData: false,
  });
  const install = (id: string, manifest: unknown, into = ledger): void => {
    mkdirSync(into, { recursive: true });
    writeFileSync(join(into, `${id}.json`), JSON.stringify(record(id, manifest)));
  };
  /** Every file of a ledger directory and its bytes. */
  const files = (at: string) => readdirSync(at).sort().map((name) => [name, readFileSync(join(at, name), 'utf8')]);

  beforeEach(() => {
    artifact = readFileSync(process.env.OS_ARTIFACT_PATH!, 'utf8');
    writeFileSync(process.env.OS_ARTIFACT_PATH!, JSON.stringify(HOST));
    ledger = join(dir, 'home', 'installed-packages');
  });
  afterEach(() => {
    writeFileSync(process.env.OS_ARTIFACT_PATH!, artifact);
    rmSync(ledger, { recursive: true, force: true });
    rmSync(join(dir, '.objectstack', 'installed-packages'), { recursive: true, force: true });
  });

  it('gives the list the composed artifact gives, and writes neither the database nor the ledger', async () => {
    const { manifest, ...sections } = ARTIFACT;
    install(manifest.id, { ...manifest, ...sections });
    const [before, ledgerBefore] = [await digest(db), files(ledger)];

    const { payload, exitCode } = await run(['--resolver-before', '--database-url', `file:${db}`, '--json']);
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toBeUndefined();
    expect(exitCode).toBe(0);
    expect(payload.installedPackages).toEqual({ ledger, read: [{ id: 'com.example.rdc', version: '1.0.0' }], notRead: [] });
    expect(payload).toMatchObject({ checked: 6, changed: 4, gaining: 1, losing: 4, membershipsOutsideDates: 1, uncountedObjects: [] });
    expect(payload.people.map((p: any) => p.name)).toEqual(['Lee', 'Kim', 'Ola', 'Pat']);
    expect(payload.owners).toEqual([expect.objectContaining({ name: 'Una', records: 3 })]);

    expect(await digest(db)).toBe(before);
    expect(files(ledger)).toEqual(ledgerBefore);

    const { printed } = await run(['--resolver-before', '--database-url', `file:${db}`]);
    expect(printed).toContain(`Installed packages: 1 read from ${ledger} (com.example.rdc@1.0.0)`);
  }, CASE_TIMEOUT_MS);

  it('names the directory it read when no package is installed there, and says which OS_HOME to run it with', async () => {
    const { printed, exitCode } = await run(['--database-url', `file:${db}`]);
    expect(exitCode).toBe(0);
    expect(printed).toContain(`Installed packages: none found in ${ledger}. If packages are installed on this deployment, run this again with the OS_HOME it runs with`);
    expect(existsSync(ledger)).toBe(false);
  }, CASE_TIMEOUT_MS);

  it('reads the ledger an earlier release kept in the project, and leaves it where it is', async () => {
    const { manifest, ...sections } = ARTIFACT;
    const earlier = join(dir, '.objectstack', 'installed-packages');
    install(manifest.id, { ...manifest, ...sections }, earlier);

    const { payload } = await run(['--resolver-before', '--database-url', `file:${db}`, '--json']);
    expect(payload.installedPackages.read).toEqual([{ id: 'com.example.rdc', version: '1.0.0' }]);
    expect(payload).toMatchObject({ changed: 4 });
    expect(existsSync(ledger)).toBe(false);
  }, CASE_TIMEOUT_MS);

  it('names the installed packages the boot does not load, and does not answer "nobody"', async () => {
    const { manifest, ...sections } = ARTIFACT;
    install(manifest.id, { ...manifest, ...sections, engines: { protocol: '^3' } });
    writeFileSync(join(ledger, 'com.example.torn.json'), '{"manifestId": "com.exa');

    const { payload, exitCode } = await run(['--database-url', `file:${db}`, '--json']);
    expect(exitCode).toBe(0);
    expect(payload.changed).toBe(0);
    expect(payload.installedPackages).toEqual({
      ledger, read: [],
      notRead: [
        expect.objectContaining({ file: 'com.example.torn.json', id: null, reason: 'unreadable_file' }),
        expect.objectContaining({ file: 'com.example.rdc.json', id: 'com.example.rdc', version: '1.0.0', reason: 'incompatible_protocol' }),
      ],
    });
    expect(payload.notCovered.slice(0, 2)).toEqual([expect.stringContaining('com.example.torn.json'), expect.stringContaining('com.example.rdc@1.0.0')]);

    const { printed } = await run(['--database-url', `file:${db}`]);
    expect(printed).not.toContain("Nobody's reach changes");
    expect(printed).toContain('com.example.torn.json');
    expect(printed).toContain('com.example.rdc@1.0.0');
    expect(printed).toContain(`Installed packages: 0 read from ${ledger}`);
    expect(printed).toContain('This list is INCOMPLETE: 2 installed package(s)');
  }, CASE_TIMEOUT_MS);
});
