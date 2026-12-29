// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate owning-companies` on a real SQLite file, over the deployment's own
 * app and one INSTALLED on it, whose metadata is in the install ledger and not in
 * the compiled artifact.
 *
 * - The app loads: its table is walked; the dry run counts what `--apply` writes,
 *   the column alone, and the history has no entry of it.
 * - The app does not load: the dry run goes on over what loads and calls itself
 *   incomplete; `--apply` is refused, because a record made from one of that
 *   app's would get its owner's company for good.
 * - The host config exists and cannot be loaded, or no business units are
 *   composed: refused in both modes.
 * - A plugin `os plugin install` installed is not composed: the answer names it
 *   and calls itself incomplete, and `--apply` still writes, but says so before
 *   the prompt and the first write.
 * - A company source points to an object that is not loaded: it is passed over,
 *   and the answer names the lookup, whatever left the object out.
 * - A database that the new release has not booted on yet has no column: the dry
 *   run reads its records as empty.
 * - A record whose number its company already has (`unique: 'company'`) stays
 *   empty and is listed, before and after.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { recordPluginInstallation, setInstalledPluginDisabled } from '@objectstack/runtime';
import { isExitSignal } from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateOwningCompanies from './owning-companies.js';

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

/** What the person at the prompt does: `question` answers it. Null leaves `node:readline` as it is. */
const terminal = vi.hoisted(() => ({ question: null as null | ((asked: string) => string) }));
vi.mock('node:readline', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:readline')>();
  return {
    ...actual,
    createInterface: ((...args: Parameters<typeof actual.createInterface>) => {
      const { question } = terminal;
      if (question === null) return actual.createInterface(...args);
      return { question: (asked: string, done: (answer: string) => void) => done(question(asked)), close: () => {} };
    }) as typeof actual.createInterface,
  };
});

const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CASE_TIMEOUT_MS = 180_000;
const INST = 'com.example.ocbi';
const ORG = 'org_ocb';
/** When the old records were last changed. */
const OLD = '2025-02-02T03:04:05.678Z';

const text = (name: string) => ({ name, label: name, type: 'text' });
const lookup = (name: string, reference: string) => ({ name, label: name, type: 'lookup', reference });
const hostManifest = {
  id: 'com.example.ocbh', name: 'ocbh', version: '1.0.0', type: 'app', namespace: 'ocbh',
  objects: [
    { name: 'ocbh_invoice', label: 'Invoice', owningCompany: { inheritFrom: ['order'] }, fields: {
      title: text('title'), account: { ...lookup('account', 'ocbh_account'), type: 'master_detail' }, order: lookup('order', 'ocbh_order') } },
    { name: 'ocbh_order', label: 'Order', owningCompany: { inheritFrom: ['contract'] }, fields: {
      title: text('title'), account: { ...lookup('account', 'ocbh_account'), type: 'master_detail' }, contract: lookup('contract', 'ocbh_contract') } },
    { name: 'ocbh_contract', label: 'Contract', owningCompany: { inheritFrom: ['order'] }, fields: {
      title: text('title'), order: lookup('order', 'ocbh_order') } },
    { name: 'ocbh_account', label: 'Account', fields: { title: text('title') } },
    // Its first source is an object of the installed app: not there where that app does not load.
    { name: 'ocbh_parcel', label: 'Parcel', owningCompany: { inheritFrom: ['visit', 'order'] }, fields: {
      title: text('title'), visit: lookup('visit', 'ocbi_visit'), order: lookup('order', 'ocbh_order') } },
  ],
};
const instManifest = {
  id: INST, name: 'ocbi', version: '2.1.0', type: 'app', namespace: 'ocbi',
  objects: [{ name: 'ocbi_visit', label: 'Visit', fields: { title: text('title'), number: { ...text('number'), unique: 'company' } } }],
};
const artifact = (...manifests: unknown[]) => ({
  manifest: { id: 'com.example.snlbundle', name: 'snlbundle', version: '1.0.0', type: 'app' },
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
  return runHeard(() => {}, ...argv);
}

/** {@link run}, with `heard` called at each console line, at the moment it is printed. */
async function runHeard(heard: (line: string, method: 'log' | 'warn' | 'error') => void, ...argv: string[]): Promise<{ payload: any; exitCode: number; printed: string }> {
  const swallow = ((_chunk: unknown, ...rest: unknown[]) => {
    const cb = rest.find((a) => typeof a === 'function') as (() => void) | undefined;
    if (cb) cb();
    return true;
  }) as typeof process.stdout.write;
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(swallow);
  vi.spyOn(process.stderr, 'write').mockImplementation(swallow);
  const spies = (['log', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation((...parts) => heard(parts.map(String).join(' '), m)));
  let exitCode = 0;
  try {
    try {
      await MigrateOwningCompanies.run([...argv, '--database-url', `file:${db}`], { root: CLI_ROOT });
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
  dir = mkdtempSync(join(tmpdir(), 'os-owning-companies-installed-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  process.env.NODE_ENV = 'production';
  process.env.OS_AUTH_SECRET = 'owning-companies-installed-'.padEnd(40, 'x');
  process.env.OS_HOME = join(dir, 'home');
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
  ledger = join(dir, 'home', 'installed-packages');

  // What the served deployment left: both apps' tables, then rows over them.
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(artifact(hostManifest, instManifest)));
  seeded = join(dir, 'seeded.db');
  const seed = await bootSchemaStack({ jsonOutput: false, databaseUrl: `file:${seeded}`, projectRoot: dir, composeHostStack: true, composeServedPlatform: true, hydrateMetadata: false });
  await seed.shutdown();
  // The host app alone is compiled: the other one is installed.
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(artifact(hostManifest)));

  const insert = (table: string, row: Record<string, string | null>): Promise<unknown> => sql(seeded,
    `INSERT INTO ${table} (${Object.keys(row).map((k) => `"${k}"`).join(', ')}) VALUES (${Object.values(row).map((v) => (v === null ? 'NULL' : `'${v}'`)).join(', ')})`);
  await insert('sys_organization', { id: ORG, name: 'Group', slug: 'group' });
  for (const [id, kind, parent] of [['group', 'company', null], ['east', 'company', 'group'], ['south', 'company', 'group'], ['finance', 'department', 'group']] as const) {
    await insert('sys_business_unit', { id, name: id.toUpperCase(), kind, parent_business_unit_id: parent, organization_id: ORG });
  }
  for (const [id, unit] of [['zhang', 'east'], ['chen', 'south'], ['head', 'finance']] as const) {
    await insert('sys_user', { id, name: id, email: `${id}@example.com`, primary_business_unit_id: unit });
  }
  const old = (table: string, id: string, owner: string, more: Record<string, string> = {}) => insert(table, {
    id, title: id, owner_id: owner, organization_id: ORG, created_at: OLD, updated_at: OLD, updated_by: 'head', ...more });
  await old('ocbh_account', 'acc', 'zhang');
  await old('ocbh_account', 'top', 'head');
  await old('ocbh_order', 'ord', 'chen', { account: 'acc' });
  await old('ocbh_contract', 'con', 'zhang', { order: 'ord' });
  await old('ocbh_invoice', 'inv', 'zhang', { account: 'acc', order: 'ord' });
  await old('ocbi_visit', 'vis', 'chen', { number: 'V-001' });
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

/** Every old record's company, and the two columns that say who changed it last and when. */
const stored = async () => Object.fromEntries((await Promise.all(['ocbh_account', 'ocbh_order', 'ocbh_contract', 'ocbh_invoice', 'ocbi_visit']
  .map((table) => sql(db, `SELECT id, owning_company_id, updated_at, updated_by FROM ${table}`)))).flat()
  .map((row) => [row.id, [row.owning_company_id, row.updated_at, row.updated_by]]));
const FILLED = {
  acc: ['east', OLD, 'head'], top: [null, OLD, 'head'], ord: ['south', OLD, 'head'], con: ['south', OLD, 'head'], inv: ['south', OLD, 'head'], vis: ['south', OLD, 'head'],
};
const EMPTY = Object.fromEntries(Object.keys(FILLED).map((id) => [id, [null, OLD, 'head']]));
/** Per object: how many records get which company, and how many none. */
const counts = (payload: any) => payload.report.organizations.flatMap((o: any) => o.objects)
  .map((o: any) => [o.object, Object.fromEntries(o.companies.map((c: any) => [c.companyName, c.records])), o.undecided]);
const COUNTS = [
  ['ocbh_account', { EAST: 1 }, 1], ['ocbh_contract', { SOUTH: 1 }, 0], ['ocbh_order', { SOUTH: 1 }, 0], ['ocbh_invoice', { SOUTH: 1 }, 0],
  ['ocbi_visit', { SOUTH: 1 }, 0],
];
const TODAY = 'Old records are filled from today\'s owners';

describe('owning-companies over an installed app the release loads', () => {
  beforeEach(() => install({ loads: true }));

  it('the dry run counts what --apply writes: the column, and nothing else', async () => {
    const dry = await run('--json');
    expect(dry.payload).toMatchObject({
      incomplete: null, apply: false,
      installedPackages: { ledger, read: [{ id: INST, version: '2.1.0' }], notRead: [] },
      report: { applied: false, empty: 6, decided: 5, undecided: 1, written: 0, notes: [expect.stringContaining(TODAY), expect.stringContaining('--apply can still be refused')] },
    });
    expect(counts(dry.payload)).toEqual(COUNTS);
    expect(dry.exitCode).toBe(0);
    expect(await stored()).toEqual(EMPTY);

    const applied = await run('--apply', '--yes', '--json');
    expect(applied.payload).toMatchObject({ incomplete: null, report: { applied: true, written: 5, undecided: 1, failures: [] } });
    expect(counts(applied.payload)).toEqual(COUNTS);
    expect(applied.exitCode).toBe(0);
    expect(await stored()).toEqual(FILLED);
    expect(await sql(db, 'SELECT * FROM sys_audit_log')).toEqual([]);

    const again = await run('--apply', '--yes', '--json');
    expect(again.payload.report).toMatchObject({ empty: 1, written: 0, undecided: 1 });
  }, CASE_TIMEOUT_MS);

  it('says that today\'s owners decide, before and after', async () => {
    const dry = await run();
    expect(dry.printed).toContain(TODAY);
    expect(dry.printed).toContain('would go to SOUTH (south): 1');
    expect(dry.printed).toContain('Dry run only: 5 record(s) would get a company. Re-run with --apply.');
    const applied = await run('--apply', '--yes');
    expect(applied.printed).toContain(TODAY);
    expect(applied.printed).toContain('Wrote the company of 5 record(s)');
  }, CASE_TIMEOUT_MS);

  it('with no unit of kind Company there is nothing to do, and it says so', async () => {
    await sql(db, "UPDATE sys_business_unit SET kind = 'department'");
    const human = await run('--apply', '--yes');
    expect(human.exitCode).toBe(0);
    expect(human.printed).toContain('No organization has a business unit of kind Company');
    expect(await stored()).toEqual(EMPTY);
  }, CASE_TIMEOUT_MS);

  it('[#44085] a record whose number its company already has stays empty and is listed; the run is no failure', async () => {
    await sql(db, `INSERT INTO ocbi_visit (id, title, number, owner_id, organization_id, owning_company_id) VALUES ('held', 'held', 'V-001', 'chen', '${ORG}', 'south')`);
    const duplicates = [{ object: 'ocbi_visit', recordId: 'vis', companyId: 'south', companyName: 'SOUTH' }];
    for (const mode of [[], ['--apply', '--yes']]) {
      const { payload, exitCode } = await run(...mode, '--json');
      expect(payload.report).toMatchObject({ empty: 6, decided: 4, undecided: 1, duplicates, failures: [] });
      expect(exitCode).toBe(0);
    }
    expect(await stored()).toMatchObject({ ...FILLED, vis: [null, OLD, 'head'] });

    // Nothing else is left to write, and that is not "nothing to fill".
    const again = await run();
    expect(again.printed).toContain('  • ocbi_visit vis: SOUTH (south)');
    expect(again.printed).toContain('Nothing to write: 1 record(s) hold a number their company already uses, and 1 have no company that can be decided.');
    // The database is what refuses it: a write past the command does not pass either.
    await expect(sql(db, "UPDATE ocbi_visit SET owning_company_id = 'south' WHERE id = 'vis'")).rejects.toThrow(/UNIQUE/);
  }, CASE_TIMEOUT_MS);

  it('a database without the column yet: the dry run reads its records as empty, and --apply adds it', async () => {
    for (const table of ['ocbh_account', 'ocbh_order', 'ocbh_contract', 'ocbh_invoice', 'ocbi_visit']) {
      // The index of a number that is unique inside a company holds the column.
      for (const { name } of await sql(db, `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = '${table}' AND sql LIKE '%owning_company_id%'`)) {
        await sql(db, `DROP INDEX "${name}"`);
      }
      await sql(db, `ALTER TABLE ${table} DROP COLUMN owning_company_id`);
    }
    expect(counts((await run('--json')).payload)).toEqual(COUNTS);
    expect((await run('--apply', '--yes', '--json')).payload.report).toMatchObject({ written: 5, failures: [] });
    expect(await stored()).toEqual(FILLED);
  }, CASE_TIMEOUT_MS);
});

describe('owning-companies on a project with no database yet', () => {
  it('is empty work, and makes no file', async () => {
    db = join(dir, 'absent.db');
    const dry = await run('--json');
    expect(dry.payload.report).toMatchObject({ organizations: [], empty: 0 });
    expect(dry.exitCode).toBe(0);
    expect(existsSync(db)).toBe(false);
  }, CASE_TIMEOUT_MS);
});

describe('owning-companies over an installed app the release does not load', () => {
  beforeEach(() => install({ loads: false }));

  it('goes on over what loads in a dry run and calls it incomplete; --apply is refused and writes nothing', async () => {
    const dry = await run('--json');
    expect(dry.payload).toMatchObject({ incomplete: 'installed_packages_not_read', report: { empty: 5, decided: 4 } });
    expect(dry.exitCode).toBe(0);

    const human = await run();
    expect(human.exitCode).toBe(0);
    expect(human.printed).toContain(`The installed package ${INST}@2.1.0 was built for another protocol major`);
    expect(human.printed).toContain('--apply is refused until');
    expect(human.printed).not.toMatch(/nothing to/i);

    const refused = await run('--apply', '--yes', '--json');
    expect(refused.payload).toMatchObject({ error: 'installed_packages_not_read', message: expect.stringContaining(INST) });
    expect(refused.exitCode).toBe(1);
    expect(await stored()).toEqual(EMPTY);
  }, CASE_TIMEOUT_MS);
});

describe('[#47057] owning-companies where a company source points to an object that is not loaded', () => {
  const PASSED_OVER = 'ocbh_parcel.visit (ocbi_visit)';
  const parcels = async () => Object.fromEntries((await sql(db, 'SELECT id, owning_company_id FROM ocbh_parcel')).map((row) => [row.id, row.owning_company_id]));
  const PARCELS = { by_order: 'south', by_owner: 'east', by_none: null };
  /** Without the visits, which no run reaches here. */
  const WALKED = [['ocbh_account', { EAST: 1 }, 1], ['ocbh_contract', { SOUTH: 1 }, 0], ['ocbh_order', { SOUTH: 1 }, 0],
    ['ocbh_invoice', { SOUTH: 1 }, 0], ['ocbh_parcel', { EAST: 1, SOUTH: 1 }, 1]];
  beforeEach(async () => {
    for (const [id, owner, order] of [['by_order', "'zhang'", "'ord'"], ['by_owner', "'zhang'", 'NULL'], ['by_none', 'NULL', 'NULL']]) {
      await sql(db, `INSERT INTO ocbh_parcel (id, title, owner_id, organization_id, visit, "order") VALUES ('${id}', '${id}', ${owner}, '${ORG}', 'vis', ${order})`);
    }
  });

  it('and nothing else left it out: both runs end normally, take the next source or the owner, and name the lookup', async () => {
    const dry = await run('--json');
    expect(dry.exitCode).toBe(0);
    expect(counts(dry.payload)).toEqual(WALKED);
    expect(dry.payload.report.notes.at(-1)).toContain(PASSED_OVER);
    expect(await stored()).toEqual(EMPTY);
    expect((await run()).printed).toContain(PASSED_OVER);

    const applied = await run('--apply', '--yes');
    expect(applied.exitCode).toBe(0);
    expect(applied.printed).toContain(PASSED_OVER);
    expect(await stored()).toEqual({ ...FILLED, vis: EMPTY.vis });
    expect(await parcels()).toEqual(PARCELS);
  }, CASE_TIMEOUT_MS);

  it('and its app could not be read: the dry run goes on, --apply is refused as before', async () => {
    install({ loads: false });
    const dry = await run('--json');
    expect(dry.payload).toMatchObject({ incomplete: 'installed_packages_not_read' });
    expect(counts(dry.payload)).toEqual(WALKED);
    expect(dry.exitCode).toBe(0);
    const refused = await run('--apply', '--yes', '--json');
    expect(refused.payload).toMatchObject({ error: 'installed_packages_not_read' });
    expect(refused.exitCode).toBe(1);
    expect(await parcels()).toEqual({ by_order: null, by_owner: null, by_none: null });
  }, CASE_TIMEOUT_MS);

  it('with the object loaded, its records decide and nothing is named', async () => {
    install({ loads: true });
    const applied = await run('--apply', '--yes');
    expect(applied.exitCode).toBe(0);
    expect(applied.printed).not.toContain(PASSED_OVER);
    expect(await parcels()).toEqual({ by_order: 'south', by_owner: 'south', by_none: 'south' });
  }, CASE_TIMEOUT_MS);
});

describe('owning-companies beside plugins that `os plugin install` installed', () => {
  const ENV = 'env_local';
  const record = (id: string, status: 'installed' | 'uninstall-pending' = 'installed') => recordPluginInstallation(ENV, {
    id, version: '1.0.0', versionId: `${id}@1.0.0`, runtime: 'node', status, grantedPermissions: null, dir: join(dir, id),
    artifact: { file: 'x.osplugin', sha256: '0'.repeat(64) }, signatureFile: null, signature: null, trustUnsigned: true,
    installedAt: '2026-01-01T00:00:00.000Z',
  });
  const LEFT_OUT = 'com.example.ledger@1.0.0';
  beforeEach(() => {
    install({ loads: true });
    record('com.example.ledger');
    // The server loads neither of these two.
    record('com.example.off');
    setInstalledPluginDisabled(ENV, 'com.example.off', true);
    record('com.example.going', 'uninstall-pending');
  });
  afterEach(() => rmSync(join(dir, 'home', 'plugin-installations'), { recursive: true, force: true }));

  it('names the one the server loads and this run does not, and writes and exits as without it', async () => {
    const dry = await run('--json');
    expect(dry.payload).toMatchObject({
      incomplete: 'installed_plugins_not_composed',
      installedPlugins: { file: expect.stringContaining('plugin-installations'), leftOut: [{ id: 'com.example.ledger', version: '1.0.0' }], unread: null },
    });
    expect(counts(dry.payload)).toEqual(COUNTS);
    expect(dry.exitCode).toBe(0);

    const human = await run('--apply', '--yes');
    expect(human.exitCode).toBe(0);
    expect(human.printed).toContain(LEFT_OUT);
    expect(human.printed).toContain('INCOMPLETE');
    expect(human.printed).not.toMatch(/com\.example\.(off|going)/);
    expect(await stored()).toEqual(FILLED);
  }, CASE_TIMEOUT_MS);

  describe('--apply', () => {
    let steps: Array<{ step: string; written: boolean }>;
    /** Whether the database file differs from the one the case began with; a write-ahead log beside it counts. */
    const written = () => existsSync(`${db}-wal`) || !readFileSync(db).equals(readFileSync(seeded));
    const hear = (line: string, method: string): void => {
      for (const step of ['left out of this command', LEFT_OUT, 'Booting data stack', 'Aborted']) {
        if (line.includes(step)) steps.push({ step: `${method}: ${step}`, written: written() });
      }
    };
    const isTTY = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    const answering = (answer: string): void => {
      Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
      terminal.question = (asked) => {
        steps.push({ step: `prompt: ${/\[y\/N\]/.test(asked)}`, written: written() });
        return answer;
      };
    };
    const WARNED = [{ step: 'log: left out of this command', written: false }, { step: `log: ${LEFT_OUT}`, written: false }];
    beforeEach(() => { steps = []; });
    afterEach(() => {
      terminal.question = null;
      if (isTTY) Object.defineProperty(process.stdin, 'isTTY', isTTY);
      else delete (process.stdin as { isTTY?: boolean }).isTTY;
    });

    it('names it, then asks, then writes; who declines has written nothing', async () => {
      answering('n');
      const declined = await runHeard(hear, '--apply');
      expect(declined.exitCode).toBe(0);
      expect(steps).toEqual([...WARNED, { step: 'prompt: true', written: false }, { step: 'log: Aborted', written: false }]);
      expect(await stored()).toEqual(EMPTY);

      steps = [];
      answering('y');
      const accepted = await runHeard(hear, '--apply');
      expect(accepted.exitCode).toBe(0);
      // The answer at the end names it once more.
      expect(steps).toEqual([...WARNED, { step: 'prompt: true', written: false }, { step: 'log: Booting data stack', written: false },
        ...WARNED.map(({ step }) => ({ step, written: true }))]);
      expect(await stored()).toEqual(FILLED);
    }, CASE_TIMEOUT_MS);

    it('under --json says it on stderr before it writes, and stdout stays one document', async () => {
      const { payload, exitCode } = await runHeard(hear, '--apply', '--yes', '--json');
      expect(steps).toEqual(WARNED.map(({ step, ...rest }) => ({ step: step.replace('log', 'error'), ...rest })));
      expect(payload).toMatchObject({ incomplete: 'installed_plugins_not_composed', report: { applied: true, written: 5 } });
      expect(exitCode).toBe(0);
    }, CASE_TIMEOUT_MS);
  });

  it('never answers "nothing to fill" while one is left out', async () => {
    for (const table of ['ocbh_account', 'ocbh_order', 'ocbh_contract', 'ocbh_invoice', 'ocbi_visit']) await sql(db, `DELETE FROM ${table}`);
    const human = await run();
    expect(human.printed).toContain(LEFT_OUT);
    expect(human.printed).not.toMatch(/nothing to/i);
    expect(human.exitCode).toBe(0);
  }, CASE_TIMEOUT_MS);

  it('says so when the installations file cannot be read', async () => {
    const { payload } = await run('--json');
    writeFileSync(payload.installedPlugins.file, 'not json');
    const broken = await run('--json');
    expect(broken.payload).toMatchObject({ incomplete: 'installed_plugins_not_composed', installedPlugins: { leftOut: [], unread: expect.any(String) } });
    expect(broken.exitCode).toBe(0);
  }, CASE_TIMEOUT_MS);
});

describe('owning-companies under a host config that exists and cannot be loaded', () => {
  const config = (): string => join(dir, 'objectstack.config.mjs');
  beforeEach(() => {
    install({ loads: true });
    writeFileSync(config(), "throw new Error('OS_TEST_OWNING_COMPANIES_CONFIG is not set');\n");
  });
  afterEach(() => rmSync(config(), { force: true }));

  it('has no answer, and refuses both modes', async () => {
    for (const mode of [[], ['--apply', '--yes']]) {
      const refused = await run(...mode, '--json');
      expect(refused.payload).toMatchObject({ error: 'host_config_unloadable', message: expect.stringContaining(config()) });
      expect(refused.exitCode).toBe(1);
    }
    expect(await stored()).toEqual(EMPTY);
  }, CASE_TIMEOUT_MS);
});

describe('owning-companies in a composition without business units', () => {
  it('says how to run it, instead of "nothing to fill"', async () => {
    const secret = process.env.OS_AUTH_SECRET;
    delete process.env.OS_AUTH_SECRET;
    try {
      const refused = await run('--json');
      expect(refused.payload).toMatchObject({ error: 'business_units_not_composed', message: expect.stringContaining('auth secret') });
      expect(refused.exitCode).toBe(1);
    } finally {
      process.env.OS_AUTH_SECRET = secret;
    }
  }, CASE_TIMEOUT_MS);
});
