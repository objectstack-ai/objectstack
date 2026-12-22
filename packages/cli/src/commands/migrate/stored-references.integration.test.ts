// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D10, child S4] `os migrate stored-references` and its `bind`
 * against a real SQLite database: the report of the stored references the
 * one D3 rule refuses, and the reviewed bind of one row.
 *
 * ## The fixture
 *
 * A compiled artifact of three packages:
 *
 *  - A (`m31693a`) declares an object, the sharing rules `m31693_share` and
 *    `m31693_only_a`, and the picklist `m31693_tone`; its object's `hue` field
 *    names the picklist `m31693_hue`;
 *  - B (`m31693b`, depends on A) declares the sharing rule `m31693_share` and
 *    the picklist `m31693_tone` too;
 *  - C (`m31693c`) declares the picklist `m31693_hue`, which A does not depend on.
 *
 * A and B also each declare the agent `m31693_helper`, the skill
 * `m31693_triage`, the object-less action `m31693_digest`, the email
 * template `m31693_notice` and the tool `m31693_lookup`: two namespaces'
 * holders of one agent, one skill, one object-less action, one email template
 * and one tool name, which the one-holder rule no longer calls a clash
 * (#31701, #31697, #31699, #31985; ADR-0150 D2/D9), so the sealed-clash
 * section never lists them; nor the picklist `m31693_tone` they both declare
 * (#31700); nor, since the connector narrowed last (#31699 PR 3), the
 * connector `m31693_link` both declare. Two holders of different namespaces
 * are no clash for any covered type now, so the section is empty.
 *
 * Over a database an older release left: two managed `sys_sharing_rule` rows
 * naming `m31693_share` (two holders: ambiguous) and `m31693_only_a` (one
 * holder: the CONTROL a boot binds, never reported), and an audience-binding
 * suggestion package A wrote naming `m31693_env_set`, a permission set only the
 * environment holds (D3 (a)). Every package column is null.
 *
 * ## What each case measures
 *
 * The report names every refused row with every candidate, the picklist field
 * the rule refuses (R17) and the sealed clash; two runs print the same bytes
 * and the database does not move. The bind writes exactly the chosen package
 * into exactly one row and leaves a `sys_audit_log` row; the report then drops
 * that row; a second bind writes 0. A refused row (environment-only), a package
 * that is not a candidate, and a candidate set that changed since the report
 * (stale) are refused, writing nothing. CONTROL: a database of one package
 * reports nothing and binds nothing.
 *
 * [#32095] The same database as the release before D8 left it, with no
 * package column yet: the report reads each such table as nothing bound yet
 * and lists the same rows, exits 0, says so once, and adds no column; the row
 * it lists binds there. Only a column the boot measured missing is read that
 * way: a refused read is still thrown.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IDataEngine } from '@objectstack/spec/contracts';
import { SqlDriver } from '@objectstack/driver-sql';
import { isExitSignal } from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateStoredReferences from './stored-references/index.js';
import MigrateStoredReferencesBind from './stored-references/bind.js';
import {
  bindStoredPackageReference,
  collectStoredPackageReferences,
  STORED_PACKAGE_REFERENCES,
  type StoredReferenceEngine,
  type StoredReferenceRegistry,
} from '../../utils/stored-package-references.js';

// [#10126] Pay the first transform of these dist-resolved workspace deps at
// MODULE LOAD: the commands reach them through dynamic `import()`s inside
// `run()`, which vitest clocks (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-audit';
import '@objectstack/service-datasource';
import '@objectstack/driver-turso';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/cloud-connection';
import '@objectstack/spec/migrations';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(HERE, '..', '..', '..');
const CASE_TIMEOUT_MS = 180_000;

const A = 'com.example.m31693a';
const B = 'com.example.m31693b';
const C = 'com.example.m31693c';
const ORG = 'org_m31693';
const rule = (name: string) => ({
  type: 'criteria', name, label: name, object: 'm31693a_task', condition: "record.title == 'x'",
  accessLevel: 'read', sharedWith: { type: 'user', value: 'u1' }, active: true,
});
const list = (name: string) => ({ name, label: name, options: [{ label: 'One', value: 'one' }] });
/** The connector A and B both declare, in their own namespaces: no clash since #31699 PR 3 (it was the sealed clash). */
const link = (tag: string) => ({ name: 'm31693_link', label: `${tag} link`, type: 'api', description: `${tag} link`, enabled: false });
/** The agent, the skill (#31701), the object-less action (#31697), the email template (#31699) and the tool (#31985) A and B both declare, in their own namespaces. */
const ai = (tag: string) => ({
  agents: [{ name: 'm31693_helper', label: `${tag} helper`, role: `${tag} role`, instructions: `${tag} helper instructions` }],
  skills: [{ name: 'm31693_triage', label: `${tag} triage`, description: `${tag} triage`, instructions: `${tag} triage instructions`, tools: [] }],
  actions: [{ name: 'm31693_digest', label: `${tag} digest`, type: 'script', body: { language: 'js', source: `return '${tag}';`, capabilities: [] } }],
  emailTemplates: [{ name: 'm31693_notice', label: `${tag} notice`, locale: 'en-US', subject: `${tag} notice`, bodyHtml: `<p>${tag}</p>`, active: true }],
  tools: [{ name: 'm31693_lookup', label: `${tag} lookup`, description: `${tag} lookup`, parameters: { type: 'object', properties: {} }, binding: { type: 'flow', name: 'm31693_flow' }, effect: 'read' }],
});
const pkgA = {
  manifest: {
    id: A, name: 'm31693a', version: '1.0.0', type: 'app', namespace: 'm31693a',
    objects: [{
      name: 'm31693a_task', label: 'Task', sharingModel: 'private',
      fields: {
        title: { name: 'title', label: 'Title', type: 'text' },
        hue: { name: 'hue', label: 'Hue', type: 'select', picklist: 'm31693_hue' },
      },
    }],
    sharingRules: [rule('m31693_share'), rule('m31693_only_a')],
    picklists: [list('m31693_tone')],
    connectors: [link('a')],
    ...ai('a'),
  },
};
const pkgB = {
  manifest: {
    id: B, name: 'm31693b', version: '1.0.0', type: 'app', namespace: 'm31693b', dependencies: { [A]: '^1.0.0' },
    sharingRules: [rule('m31693_share')],
    picklists: [list('m31693_tone')],
    connectors: [link('b')],
    ...ai('b'),
  },
};
const pkgC = { manifest: { id: C, name: 'm31693c', version: '1.0.0', type: 'app', namespace: 'm31693c', picklists: [list('m31693_hue')] } };
const artifact = (...packages: unknown[]) => ({
  manifest: { id: 'com.example.m31693', name: 'm31693', version: '1.0.0', type: 'app' }, packages,
});
const FULL = artifact(pkgA, pkgB, pkgC);
/** CONTROL: package A alone, its field's list declared by itself. */
const CONTROL = artifact({
  manifest: { ...pkgA.manifest, picklists: [list('m31693_tone'), list('m31693_hue')] },
});
/** Stale: B no longer declares `m31693_share`, so A is its one holder. */
const WITHOUT_B_RULE = artifact(pkgA, { manifest: { ...pkgB.manifest, sharingRules: [] } }, pkgC);

let dir: string;
let templateDb: string;
let controlDb: string;
const savedCwd = process.cwd();
const ENV_KEYS = ['OS_ARTIFACT_PATH', 'OS_DATABASE_URL', 'DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME', 'NODE_ENV',
  'OS_AUTH_SECRET', 'AUTH_SECRET', 'BETTER_AUTH_SECRET', 'OS_ENVIRONMENT_ID'] as const;
const savedEnv: Record<string, string | undefined> = {};
const writeArtifact = (body: unknown): void => writeFileSync(process.env.OS_ARTIFACT_PATH!, JSON.stringify(body));

let caseSeq = 0;
function caseDb(template = templateDb): string {
  caseSeq += 1;
  const file = join(dir, 'cases', `${caseSeq}.db`);
  mkdirSync(dirname(file), { recursive: true });
  copyFileSync(template, file);
  return file;
}

/** Rows of `table`, read on a connection of our own. */
async function rowsOf(dbFile: string, table: string): Promise<Array<Record<string, unknown>>> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: dbFile }, useNullAsDefault: true });
  try {
    return await (driver as any).knex(table).select('*').orderBy('id');
  } finally {
    await driver.disconnect();
  }
}

/**
 * The ids of the rows the seed writes, and so the `--id` every bind below
 * passes: fixed, never minted. A minted id is a 16-character nanoid, whose
 * alphabet carries `-`, and oclif reads a flag VALUE whose first two
 * characters spell one of the command's short flags as that flag: the bind
 * declares `-y` (`--yes`), so an id minted as `-y…` (1 in 4096) is refused
 * at parse, `Flag --id expects a value`, exit 2, before the command writes a
 * byte, in either spelling, `--id X` or `--id=X`. With minted ids that was a
 * case going red at random in about one run in a thousand, in milliseconds,
 * on an empty stdout.
 */
const SEEDED_IDS = {
  m31693_share: 'm31693_share_row',
  m31693_only_a: 'm31693_only_a_row',
  suggestion: 'm31693_suggestion_row',
} as const;

/** A database the served platform provisioned, with the rows an older release left (module doc). */
async function seedDatabase(file: string): Promise<void> {
  const stack = await bootSchemaStack({
    jsonOutput: true, databaseUrl: `file:${file}`, projectRoot: dir,
    composeHostStack: true, composeServedPlatform: true, composeAuthGatedSecurity: true,
  });
  try {
    const ql: IDataEngine = stack.kernel.getService('objectql');
    const ctx = { context: { isSystem: true, tenantId: ORG } };
    for (const name of ['m31693_share', 'm31693_only_a'] as const) {
      await ql.insert('sys_sharing_rule', {
        id: SEEDED_IDS[name], name, label: name, object_name: 'm31693a_task', criteria_json: '{}', recipient_type: 'user', recipient_id: 'u1',
        access_level: 'read', active: false, managed_by: 'package', organization_id: ORG,
      }, ctx);
    }
    await ql.insert('sys_audience_binding_suggestion', {
      id: SEEDED_IDS.suggestion,
      package_id: A, permission_set_name: 'm31693_env_set', anchor: 'everyone', status: 'pending', organization_id: ORG,
    }, ctx);
  } finally {
    await stack.shutdown();
  }
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
  try {
    const now = new Date().toISOString();
    await (driver as any).knex('sys_metadata').insert({
      id: 'm31693_env_set_row', type: 'permission', name: 'm31693_env_set', package_id: null, state: 'active', version: 1,
      checksum: null, created_at: now, updated_at: now,
      metadata: JSON.stringify({ name: 'm31693_env_set', label: 'Saved in the environment', objects: {} }),
    });
  } finally {
    await driver.disconnect();
  }
}

interface RunResult { payload: any; raw: string; exitCode: number; stderr: string }

/** Run a command through oclif and capture its one JSON document. */
async function run(command: typeof MigrateStoredReferences | typeof MigrateStoredReferencesBind, argv: string[]): Promise<RunResult> {
  const savedExit = process.exitCode;
  const swallow = ((_chunk: unknown, ...rest: unknown[]) => {
    const cb = rest.find((a) => typeof a === 'function') as (() => void) | undefined;
    if (cb) cb();
    return true;
  }) as typeof process.stdout.write;
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(swallow);
  const stderrWrites = vi.spyOn(process.stderr, 'write').mockImplementation(swallow);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  let thrownExit: number | undefined;
  let thrownMessage: string | undefined;
  const started = Date.now();
  try {
    try {
      await command.run(argv, { root: CLI_ROOT });
    } catch (error) {
      if (!isExitSignal(error)) throw error;
      thrownExit = (error as { oclif?: { exit?: number } }).oclif?.exit;
      thrownMessage = (error as Error).message;
    }
    const raw = stdout.mock.calls.map((c) => String(c[0])).join('').trim();
    const stderr = errors.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
    const exitCode = thrownExit ?? (process.exitCode as number | undefined) ?? 0;
    let payload: any;
    try {
      payload = JSON.parse(raw);
    } catch {
      // Loud, never a bare `{ unparsed: '' }`: a run that printed no JSON
      // document says why: its exit code, the exit signal's own message (an
      // oclif parse refusal throws before the command writes a byte), how long
      // it ran, the argv, and the tail of everything it wrote to stderr.
      const stderrTail = [stderr, stderrWrites.mock.calls.map((c) => String(c[0])).join('')].join('\n').trim().slice(-800);
      payload = { unparsed: raw.slice(-400), exitCode, thrown: thrownMessage ?? null, ms: Date.now() - started, argv, stderr: stderrTail };
    }
    return { payload, raw, exitCode, stderr };
  } finally {
    process.exitCode = savedExit;
    vi.restoreAllMocks();
  }
}

const report = (db: string) => run(MigrateStoredReferences, ['--database-url', `file:${db}`, '--json']);
const bind = (db: string, table: string, id: string, pkg: string, yes = true) => {
  // `SEEDED_IDS` says why an id that opens with `-` may never reach the argv.
  if (id.startsWith('-')) throw new Error(`bind(): the row id "${id}" opens with "-", which the bind's flag parser can read as a flag; seed a fixed id`);
  return run(MigrateStoredReferencesBind, ['--table', table, '--id', id, '--package', pkg, ...(yes ? ['--yes'] : []), '--database-url', `file:${db}`, '--json']);
};
const shareRow = async (db: string) => (await rowsOf(db, 'sys_sharing_rule')).find((r) => r.name === 'm31693_share')!;
const suggestionRow = async (db: string) => (await rowsOf(db, 'sys_audience_binding_suggestion')).find((r) => r.permission_set_name === 'm31693_env_set')!;

beforeAll(async () => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.NODE_ENV = 'production';
  process.env.OS_AUTH_SECRET = 'm31693'.repeat(11);
  dir = mkdtempSync(join(tmpdir(), 'os-31693-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  process.env.OS_HOME = join(dir, 'home');
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
  process.chdir(dir);
  try {
    writeArtifact(FULL);
    templateDb = join(dir, 'template.db');
    await seedDatabase(templateDb);
    writeArtifact(CONTROL);
    controlDb = join(dir, 'control.db');
    await seedDatabase(controlDb);
  } finally {
    writeArtifact(FULL);
    process.chdir(savedCwd);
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

// The commands take `process.cwd()` as the project root, as a real invocation does.
beforeEach(() => { process.chdir(dir); writeArtifact(FULL); });
afterEach(() => { process.chdir(savedCwd); });

describe('os migrate stored-references (the report)', () => {
  it('names every refused row with every candidate, the refused picklist field and the sealed clash; never the one-holder row', async () => {
    const db = caseDb();
    const { payload, exitCode } = await report(db);
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toBeUndefined();
    expect(exitCode).toBe(0);
    const share = await shareRow(db);
    const suggestion = await suggestionRow(db);
    expect(payload.stored).toEqual([
      {
        d8: 'R3', table: 'sys_audience_binding_suggestion', id: suggestion.id, column: 'permission_set_name',
        packageColumn: 'permission_set_package', name: 'm31693_env_set', callerPackageId: A, reason: 'environment-only',
        candidates: [{ holder: 'environment', address: '_env/m31693_env_set' }],
      },
      {
        d8: 'R5', table: 'sys_sharing_rule', id: share.id, column: 'name', packageColumn: 'package_id', name: 'm31693_share',
        reason: 'ambiguous',
        candidates: [
          { holder: 'package', packageId: A, address: 'm31693a/m31693_share' },
          { holder: 'package', packageId: B, address: 'm31693b/m31693_share' },
        ],
      },
    ]);
    expect(payload.picklists).toEqual([{
      d8: 'R17', object: 'm31693a_task', field: 'hue', packageId: A, name: 'm31693_hue', reason: 'outside-closure',
      candidates: [{ holder: 'package', packageId: C, address: 'm31693c/m31693_hue' }],
    }]);
    // [#31701, #31697, #31699, #31700, #31985] Never the agent, the skill, the
    // object-less action, the email template, the picklist and the tool A and
    // B hold in two namespaces; [#31699 PR 3] nor the connector (FROM: the
    // one sealed clash, naming both).
    expect(payload.sealedClashes).toEqual([]);
    // The served platform carries no automation or approvals table here: named, not silently skipped.
    expect(payload.tablesNotCarried).toEqual(expect.arrayContaining(['sys_automation_run', 'sys_flow_credential', 'sys_approval_request']));
  }, CASE_TIMEOUT_MS);

  it('two runs over one database print the same bytes, and the database does not move', async () => {
    const db = caseDb();
    const before = [await rowsOf(db, 'sys_sharing_rule'), await rowsOf(db, 'sys_audience_binding_suggestion')];
    const first = await report(db);
    const second = await report(db);
    expect(first.raw.length).toBeGreaterThan(0);
    expect(second.raw).toBe(first.raw);
    expect([await rowsOf(db, 'sys_sharing_rule'), await rowsOf(db, 'sys_audience_binding_suggestion')]).toEqual(before);
  }, CASE_TIMEOUT_MS);

  it('CONTROL: a database of one package reports nothing', async () => {
    writeArtifact(CONTROL);
    const { payload, exitCode } = await report(caseDb(controlDb));
    expect(exitCode).toBe(0);
    expect(payload.stored.filter((f: any) => f.reason !== 'environment-only')).toEqual([]);
    expect(payload.picklists).toEqual([]);
    expect(payload.sealedClashes).toEqual([]);
  }, CASE_TIMEOUT_MS);
});

describe('os migrate stored-references bind', () => {
  it('writes the chosen package into the one row, leaves an audit row, drops it from the report, and a second run writes 0', async () => {
    const db = caseDb();
    const share = await shareRow(db);
    const auditBefore = (await rowsOf(db, 'sys_audit_log')).length;
    const first = await bind(db, 'sys_sharing_rule', String(share.id), B);
    expect(first.payload, JSON.stringify(first.payload).slice(0, 600)).toMatchObject({ outcome: 'bound', written: 1, packageId: B, d8: 'R5' });
    expect(first.exitCode).toBe(0);
    expect((await shareRow(db)).package_id).toBe(B);
    // The one-holder row is not touched by a bind of another row.
    expect((await rowsOf(db, 'sys_sharing_rule')).find((r) => r.name === 'm31693_only_a')!.package_id ?? null).toBeNull();
    const audit = (await rowsOf(db, 'sys_audit_log')).filter((r) => r.object_name === 'sys_sharing_rule' && r.record_id === share.id);
    expect((await rowsOf(db, 'sys_audit_log')).length).toBe(auditBefore + 1);
    expect(audit).toHaveLength(1);
    expect(JSON.parse(String(audit[0].new_value))).toEqual({ package_id: B });
    // Who ran it: the operating-system account, since the command has no signed-in user.
    expect(audit[0]).toMatchObject({ user_id: null, actor: `cli:${userInfo().username}` });

    const after = await report(db);
    expect(after.payload.stored.map((f: any) => f.d8)).toEqual(['R3']);

    const second = await bind(db, 'sys_sharing_rule', String(share.id), B);
    expect(second.payload).toMatchObject({ outcome: 'refused', reason: 'already-bound', written: 0 });
    expect(second.exitCode).toBe(1);
    expect((await rowsOf(db, 'sys_audit_log')).length).toBe(auditBefore + 1);
  }, CASE_TIMEOUT_MS);

  it('a stale report binds nothing: once the candidate set changed, the bind is refused', async () => {
    const db = caseDb();
    const share = await shareRow(db);
    const reviewed = await report(db);
    expect(reviewed.payload.stored.find((f: any) => f.d8 === 'R5').candidates.map((c: any) => c.packageId)).toEqual([A, B]);
    writeArtifact(WITHOUT_B_RULE);
    const { payload, exitCode } = await bind(db, 'sys_sharing_rule', String(share.id), B);
    expect(payload).toMatchObject({ outcome: 'refused', reason: 'resolved', written: 0 });
    expect(exitCode).toBe(1);
    expect((await shareRow(db)).package_id ?? null).toBeNull();
  }, CASE_TIMEOUT_MS);

  it('never binds an environment-only reference, a package that is not a candidate, a report-only table, or without --yes', async () => {
    const db = caseDb();
    const share = await shareRow(db);
    const suggestion = await suggestionRow(db);
    const envOnly = await bind(db, 'sys_audience_binding_suggestion', String(suggestion.id), A);
    expect(envOnly.payload).toMatchObject({ outcome: 'refused', reason: 'environment-only', written: 0 });
    expect(envOnly.exitCode).toBe(1);
    const notCandidate = await bind(db, 'sys_sharing_rule', String(share.id), C);
    expect(notCandidate.payload).toMatchObject({ outcome: 'refused', reason: 'not-a-candidate', written: 0 });
    expect(notCandidate.payload.candidates.map((c: any) => c.packageId)).toEqual([A, B]);
    const reportOnly = await bind(db, 'sys_flow_dispatch', 'schedule:x:2026', A);
    expect(reportOnly.payload).toMatchObject({ outcome: 'refused', reason: 'report-only' });
    const unconfirmed = await bind(db, 'sys_sharing_rule', String(share.id), B, false);
    expect(unconfirmed.payload).toEqual({ error: 'confirmation_required', hint: 'pass --yes' });
    expect(unconfirmed.exitCode).toBe(1);
    expect((await shareRow(db)).package_id ?? null).toBeNull();
    expect((await suggestionRow(db)).permission_set_package ?? null).toBeNull();
  }, CASE_TIMEOUT_MS);

  it('a write that lands between the re-ask and the update wins: the bind writes 0 rows and names the stored value', async () => {
    const db = caseDb();
    const share = await shareRow(db);
    const stack = await bootSchemaStack({
      jsonOutput: true, databaseUrl: `file:${db}`, projectRoot: dir,
      composeHostStack: true, composeServedPlatform: true, composeAuthGatedSecurity: true,
    });
    try {
      const engine = stack.kernel.getService('objectql') as StoredReferenceEngine & { registry: any };
      // The race, simulated: a concurrent bind of A lands after this run's re-ask
      // (which still saw null, A and B both candidates) and before its own write.
      const racing: StoredReferenceEngine = {
        find: (object, options) => engine.find(object, options),
        update: async (object, data, options) => {
          await engine.update(object, { id: share.id, package_id: A }, { context: { isSystem: true, positions: [], permissions: [] } });
          return engine.update(object, data, options);
        },
      };
      const outcome = await bindStoredPackageReference(racing, engine.registry, { table: 'sys_sharing_rule', id: String(share.id), packageId: B });
      expect(outcome).toMatchObject({ outcome: 'refused', reason: 'already-bound' });
      expect((outcome as { message: string }).message).toContain(`"${A}"`);
    } finally {
      await stack.shutdown();
    }
    expect((await shareRow(db)).package_id).toBe(A);
  }, CASE_TIMEOUT_MS);

  it('the confirmation names the item and the package, comes only after every check, and a no writes nothing', async () => {
    const db = caseDb();
    const share = await shareRow(db);
    const stack = await bootSchemaStack({
      jsonOutput: true, databaseUrl: `file:${db}`, projectRoot: dir,
      composeHostStack: true, composeServedPlatform: true, composeAuthGatedSecurity: true,
    });
    try {
      const engine = stack.kernel.getService('objectql') as StoredReferenceEngine & { registry: any };
      const asked: Array<Record<string, unknown>> = [];
      const no = async (what: object) => { asked.push({ ...what }); return false; };
      const request = { table: 'sys_sharing_rule', id: String(share.id) };
      const stranger = await bindStoredPackageReference(engine, engine.registry, { ...request, packageId: 'com.example.stranger', confirm: no });
      expect(stranger).toMatchObject({ outcome: 'refused', reason: 'not-a-candidate' });
      expect(asked).toEqual([]);
      expect(await bindStoredPackageReference(engine, engine.registry, { ...request, packageId: B, confirm: no })).toEqual({ outcome: 'declined' });
      expect(asked).toEqual([{ ...request, type: expect.any(String), name: expect.stringMatching(/./), packageId: B }]);
    } finally {
      await stack.shutdown();
    }
    expect((await shareRow(db)).package_id ?? null).toBeNull();
  }, CASE_TIMEOUT_MS);

  // [#31699] A table whose unique key carries the package column (R1's grant,
  // R11's connection) refuses a bind that would make the row a second row of
  // one key. The bind says so by name and writes nothing, never a crash.
  // Simulated on R5's row: the update is refused the way the database refuses
  // it (a UNIQUE constraint failure), as the connection table's widened key does.
  it('a bind the database refuses as a unique violation is refused by name (`duplicate`), writing nothing', async () => {
    const db = caseDb();
    const share = await shareRow(db);
    const stack = await bootSchemaStack({
      jsonOutput: true, databaseUrl: `file:${db}`, projectRoot: dir,
      composeHostStack: true, composeServedPlatform: true, composeAuthGatedSecurity: true,
    });
    try {
      const engine = stack.kernel.getService('objectql') as StoredReferenceEngine & { registry: any };
      const refusing: StoredReferenceEngine = {
        find: (object, options) => engine.find(object, options),
        update: async () => {
          throw Object.assign(new Error('UNIQUE constraint failed: sys_sharing_rule.package_id'), { code: 'SQLITE_CONSTRAINT_UNIQUE' });
        },
      };
      const outcome = await bindStoredPackageReference(refusing, engine.registry, { table: 'sys_sharing_rule', id: String(share.id), packageId: B });
      expect(outcome).toMatchObject({ outcome: 'refused', reason: 'duplicate' });
      expect((outcome as { message: string }).message).toContain('would be a second one');
      expect((outcome as { candidates?: Array<{ packageId?: string }> }).candidates?.map((c) => c.packageId)).toEqual([A, B]);

      // CONTROL: any other refused write is still thrown.
      const failing: StoredReferenceEngine = { ...refusing, update: async () => { throw new Error('disk full'); } };
      await expect(bindStoredPackageReference(failing, engine.registry, { table: 'sys_sharing_rule', id: String(share.id), packageId: B }))
        .rejects.toThrow('disk full');
    } finally {
      await stack.shutdown();
    }
    expect((await shareRow(db)).package_id ?? null).toBeNull();
  }, CASE_TIMEOUT_MS);

  // [#43080] The boot leaves a refused flow credential refused, so the bind may not promise that the next boot binds it.
  it('a flow credential whose name one package holds by now is told to be saved again, not to wait for the next boot', async () => {
    const registry = new SchemaRegistry({ multiTenant: false });
    registry.logLevel = 'silent';
    registry.registerObject({ name: 'sys_flow_credential', fields: {} } as never, A);
    registry.registerItem('flow', { name: 'inbound', _packageId: A } as never, 'name' as never, A);
    const update = vi.fn();
    const engine = { find: async () => [{ id: 'c1', flow_name: 'inbound', flow_package: null }], update } as unknown as StoredReferenceEngine;
    const outcome = await bindStoredPackageReference(engine, registry as never, { table: 'sys_flow_credential', id: 'c1', packageId: A });
    expect(outcome).toMatchObject({ outcome: 'refused', reason: 'resolved' });
    expect((outcome as { message: string }).message).toContain('save it again on the flow');
    expect((outcome as { message: string }).message).not.toContain('the next server boot binds it');
    expect(update).not.toHaveBeenCalled();
  });

  it('CONTROL: a database of one package has nothing to bind', async () => {
    writeArtifact(CONTROL);
    const db = caseDb(controlDb);
    const share = await shareRow(db);
    const { payload, exitCode } = await bind(db, 'sys_sharing_rule', String(share.id), A);
    expect(payload, JSON.stringify(payload).slice(0, 1600)).toMatchObject({ outcome: 'refused', reason: 'resolved', written: 0 });
    expect(exitCode).toBe(1);
    expect((await shareRow(db)).package_id ?? null).toBeNull();
  }, CASE_TIMEOUT_MS);
});

describe('os migrate stored-references — a host config under an address-literal namespace (ADR-0150 D5)', () => {
  // The deployment's own `objectstack.config.ts`, a strict `defineStack` under
  // `hooks`: the load warns rather than throws, so the report boots the
  // composition and names the package. (With a throwing `defineStack` the run
  // ended `host_config_unloadable`, exit 1, and named nothing.)
  it('loads the config, exits 0 and names the held package in literalNamespaces', async () => {
    const project = join(dir, 'literal-host');
    mkdirSync(project, { recursive: true });
    const stack = {
      manifest: { id: 'com.example.hooks-host', name: 'hooks_host', version: '1.0.0', type: 'app', namespace: 'hooks' },
      objects: [{ name: 'hooks_task', label: 'Task', fields: { title: { type: 'text', label: 'Title' } } }],
    };
    writeFileSync(
      join(project, 'objectstack.config.ts'),
      `import { defineStack } from '@objectstack/spec';\n\nexport default defineStack(${JSON.stringify(stack, null, 2)});\n`,
    );
    // The config imports `@objectstack/spec` from its own directory; link the
    // workspace package there (`test/helpers/define-stack-fixture.ts` does the
    // same, out of reach of this `src` program's `rootDir`).
    const specRoot = dirname(createRequire(import.meta.url).resolve('@objectstack/spec/package.json'));
    mkdirSync(join(project, 'node_modules', '@objectstack'), { recursive: true });
    symlinkSync(specRoot, join(project, 'node_modules', '@objectstack', 'spec'), 'dir');
    process.chdir(project);
    // No compiled artifact: the boot composes the host config's own stack.
    const artifactPath = process.env.OS_ARTIFACT_PATH;
    process.env.OS_ARTIFACT_PATH = join(project, 'dist', 'objectstack.json');
    let result: RunResult;
    try {
      result = await report(caseDb());
    } finally {
      process.env.OS_ARTIFACT_PATH = artifactPath;
    }
    const { payload, exitCode } = result;
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toBeUndefined();
    expect(exitCode).toBe(0);
    expect(payload.literalNamespaces).toEqual([{
      packageId: 'com.example.hooks-host',
      namespace: 'hooks',
      message: expect.stringContaining("Namespace 'hooks' spells a literal segment of the address grammar"),
    }]);
  }, CASE_TIMEOUT_MS);
});

/** The columns of `table`, read on a connection of our own. */
async function columnsOf(dbFile: string, table: string): Promise<string[]> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: dbFile }, useNullAsDefault: true });
  try {
    return Object.keys(await (driver as any).knex(table).columnInfo());
  } finally {
    await driver.disconnect();
  }
}

/**
 * [#32095] The database as the release before D8 (18.3.0) left it: a copy of
 * the template with every D8 package column dropped, and each index naming one
 * (that release declared neither), in its key or in a partial index's `WHERE`:
 * the template's write boot builds `sys_user_permission_set`'s package-less
 * guard (#32164), whose `WHERE permission_set_package IS NULL` SQLite will not
 * let the column go from under. Returns the file and the `TABLE.COLUMN`s
 * dropped.
 */
async function unbootedDb(): Promise<{ db: string; dropped: string[] }> {
  const db = caseDb();
  const dropped: string[] = [];
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: db }, useNullAsDefault: true });
  try {
    const knex = (driver as any).knex;
    for (const { table, packageColumn } of STORED_PACKAGE_REFERENCES) {
      if (!packageColumn || !(await knex.schema.hasTable(table)) || !(await knex.schema.hasColumn(table, packageColumn))) continue;
      const indexes: Array<{ name: string }> = await knex.raw(
        'SELECT DISTINCT il.name AS name FROM pragma_index_list(?) AS il, pragma_index_info(il.name) AS ii WHERE ii.name = ? ' +
          "UNION SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND instr(sql, ?) > 0",
        [table, packageColumn, table, packageColumn],
      );
      for (const { name } of indexes) await knex.raw('DROP INDEX ??', [name]);
      await knex.raw('ALTER TABLE ?? DROP COLUMN ??', [table, packageColumn]);
      dropped.push(`${table}.${packageColumn}`);
    }
  } finally {
    await driver.disconnect();
  }
  return { db, dropped };
}

describe('os migrate stored-references — a database this release has not booted yet (#32095, ADR-0150 D10)', () => {
  // The D8 tables predate their package columns, and the report's boot is
  // read-only, so it adds none. (Before: exit 1, `INVALID_FILTER` on the first
  // D8 table, `sys_user_permission_set`.)
  it('THE PIN: reads each table as nothing bound yet: exit 0, the rows the backfill will leave null, one notice, no column added', async () => {
    const booted = await report(caseDb());
    const { db, dropped } = await unbootedDb();
    expect(dropped).toEqual(expect.arrayContaining([
      'sys_user_permission_set.permission_set_package', 'sys_audience_binding_suggestion.permission_set_package', 'sys_sharing_rule.package_id',
    ]));
    const before = [await rowsOf(db, 'sys_sharing_rule'), await rowsOf(db, 'sys_audience_binding_suggestion')];

    const { payload, exitCode, stderr } = await report(db);
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toBeUndefined();
    expect(exitCode).toBe(0);
    // The rows the backfill will leave null are the rows it left null on the
    // database whose columns exist: the refused ones, never the one-holder row.
    expect(payload.stored.map((f: any) => [f.d8, f.reason])).toEqual([['R3', 'environment-only'], ['R5', 'ambiguous']]);
    expect(payload.stored).toEqual(booted.payload.stored);
    expect(payload.tablesAbsent).toEqual([]);
    // Said once, naming each table with the column it has not got yet.
    const notice = stderr.split('\n').filter((l) => l.includes('no package column yet'));
    expect(notice).toHaveLength(1);
    for (const column of ['sys_user_permission_set (permission_set_package)', 'sys_audience_binding_suggestion (permission_set_package)', 'sys_sharing_rule (package_id)']) {
      expect(notice[0]).toContain(column);
    }
    // Read-only: no column added, no row moved.
    for (const at of dropped) {
      const [table, column] = at.split('.');
      expect(await columnsOf(db, table!), at).not.toContain(column);
    }
    expect([await rowsOf(db, 'sys_sharing_rule'), await rowsOf(db, 'sys_audience_binding_suggestion')]).toEqual(before);
  }, CASE_TIMEOUT_MS);

  it('the row it lists binds on that database: the bind boots as a write, which adds the columns, and writes that one row', async () => {
    const { db } = await unbootedDb();
    const share = await shareRow(db);
    const { payload, exitCode } = await bind(db, 'sys_sharing_rule', String(share.id), B);
    expect(payload, JSON.stringify(payload).slice(0, 600)).toMatchObject({ outcome: 'bound', written: 1, packageId: B, d8: 'R5' });
    expect(exitCode).toBe(0);
    expect((await shareRow(db)).package_id).toBe(B);
  }, CASE_TIMEOUT_MS);

  it('only a column the boot measured missing is read that way: a refused read is thrown, never read as nothing bound', async () => {
    const refusal = Object.assign(
      new Error("A filter on object 'sys_user_permission_set' names a column the database could not resolve"),
      { code: 'INVALID_FILTER', status: 400 },
    );
    const asked: Array<{ object: string; options: any }> = [];
    const engine: StoredReferenceEngine = {
      find: async (object, options) => { asked.push({ object, options }); throw refusal; },
      update: async () => { throw new Error('the report never writes'); },
    };
    const registry = { getObject: (name: string) => (name === 'sys_user_permission_set' ? { name } : undefined) } as unknown as StoredReferenceRegistry;
    // The boot measured a column missing on ANOTHER table only.
    await expect(collectStoredPackageReferences(engine, registry, {
      packageColumnAbsent: (table, column) => table === 'sys_sharing_rule' && column === 'package_id',
    })).rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.object).toBe('sys_user_permission_set');
    expect(asked[0]!.options.where).toEqual({ permission_set_package: null });
    expect(asked[0]!.options.fields).toContain('permission_set_package');
  });
});
