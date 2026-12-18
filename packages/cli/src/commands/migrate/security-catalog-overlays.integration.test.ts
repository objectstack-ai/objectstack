// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate security-catalog-overlays` against a real SQLite database: the
 * offline step that lists, and with `--apply` deletes, the environment-wide
 * rows a v18 cold boot refuses (maintainer ruling A′ on #22371, record
 * 6073500921, item 1, as amended by ruling letter B, record 6074838935).
 *
 * ## The fixture
 *
 * A compiled artifact (`dist/objectstack.json`, the shape a deployed app boots
 * from) whose package declares two positions, one permission set and one
 * capability, over a
 * database an older release left behind with:
 *
 *  - LISTED: a `permission` row and a `position` row over the package's names,
 *    one bound to no package and one bound to the package itself, a
 *    legacy-plural `positions` row over the package's other position, and
 *    (#35157) a `capability` row over the capability the package declares;
 *  - LISTED ONLY WITH AUTH ON: a legacy-plural `permissions` row over
 *    `member_default`, a set the platform security plugin declares — and that
 *    plugin is composed only behind `os serve`'s auth gate;
 *  - CONTROLS, never listed: an environment-wide row whose name no package
 *    holds, an organization-scoped row and a draft row over a held name.
 *
 * ## What each case measures
 *
 * The command runs in-process through oclif, as the binary runs it. Its list is
 * compared with THE COLD BOOT'S OWN REFUSAL over the same database and
 * configuration: the same composition booted with `sys_metadata` hydration on,
 * which is what the engine's check judges — once with `OS_AUTH_SECRET` set and
 * once without, because the security plugin's names join only behind the gate
 * (measured on #22371: 3 names against 2). After `--apply` the same cold boot
 * comes up, and the step lists nothing.
 *
 * `os serve`'s `--preset` and `--dev` move that gate, and the step takes them
 * with `serve`'s meaning: `--preset minimal` with a secret set composes no
 * security plugin (no `auth` tier), and `--dev` with no secret composes it (the
 * development fallback). Each is compared with the cold boot of the same
 * composition — the same flags — so the list stays that boot's refusal.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { NAMESPACE_CONFLICT_CODE } from '@objectstack/objectql';
import { SECURITY_PLUGIN_ID } from '@objectstack/plugin-security';
import { isExitSignal } from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateSecurityCatalogOverlays from './security-catalog-overlays.js';
import { ObjectQL } from '@objectstack/objectql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/metadata-core';
import { PackageServicePlugin } from '@objectstack/service-package';
import { getMetadataCreateSeed } from '@objectstack/spec/kernel';
import { deleteSecurityCatalogOverlayRows, listSecurityCatalogOverlayRows } from '../../utils/security-catalog-overlays.js';

// [#10126] Pay the first transform of these dist-resolved workspace deps at
// MODULE LOAD: the command reaches them through dynamic `import()`s inside
// `run()`, which vitest clocks (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/rest';
import '@objectstack/service-datasource';
import '@objectstack/driver-turso';
import '@objectstack/cloud-connection';
import '@objectstack/spec/migrations';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(HERE, '..', '..', '..');
const CASE_TIMEOUT_MS = 180_000;

const PKG = 'com.example.m22371';
const ARTIFACT = {
  manifest: { id: PKG, name: 'm22371', version: '1.0.0', type: 'app' },
  positions: [{ name: 'm22371_lead', label: 'Lead' }, { name: 'm22371_old_lead', label: 'Old lead' }],
  permissions: [{ name: 'm22371_rep', label: 'Rep', objects: {} }],
  capabilities: [{ name: 'm22371.approve', label: 'Approve' }],
};

interface SeedRow { type: string; name: string; organization_id: string | null; package_id: string | null; state: string }
const SEED: SeedRow[] = [
  { type: 'permission', name: 'm22371_rep', organization_id: null, package_id: null, state: 'active' },
  { type: 'position', name: 'm22371_lead', organization_id: null, package_id: PKG, state: 'active' },
  { type: 'positions', name: 'm22371_old_lead', organization_id: null, package_id: null, state: 'active' },
  { type: 'permissions', name: 'member_default', organization_id: null, package_id: null, state: 'active' },
  { type: 'capability', name: 'm22371.approve', organization_id: null, package_id: null, state: 'active' },
  // Controls.
  { type: 'permission', name: 'm22371_free', organization_id: null, package_id: null, state: 'active' },
  { type: 'permission', name: 'm22371_rep', organization_id: 'org_m22371', package_id: null, state: 'active' },
  { type: 'permission', name: 'm22371_rep', organization_id: null, package_id: null, state: 'draft' },
];
const bodyOf = (row: SeedRow) =>
  (row.type.startsWith('permission') ? { name: row.name, label: 'Saved in the environment', objects: {} } : { name: row.name, label: 'Saved in the environment' });

/** The listed rows, as the command reports them: `type/name@binding heldBy`. */
const LISTED_AUTH_OFF = [
  `position/m22371_lead@${PKG} ${PKG}`,
  `positions/m22371_old_lead@- ${PKG}`,
  `permission/m22371_rep@- ${PKG}`,
  `capability/m22371.approve@- ${PKG}`,
];
// Positions, then permission sets, then capabilities (the step's order).
const LISTED_AUTH_ON = [
  ...LISTED_AUTH_OFF.slice(0, 3),
  `permissions/member_default@- ${SECURITY_PLUGIN_ID}`,
  ...LISTED_AUTH_OFF.slice(3),
];

const CONTROLS = [
  'permission/m22371_free/env/active',
  'permission/m22371_rep/org_m22371/active',
  'permission/m22371_rep/env/draft',
];

let dir: string;
let templateDb: string;
const savedCwd = process.cwd();
const ENV_KEYS = ['OS_ARTIFACT_PATH', 'OS_DATABASE_URL', 'DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME', 'NODE_ENV',
  'OS_AUTH_SECRET', 'AUTH_SECRET', 'BETTER_AUTH_SECRET', 'OS_ENVIRONMENT_ID'] as const;
const savedEnv: Record<string, string | undefined> = {};

function setAuth(on: boolean): void {
  if (on) process.env.OS_AUTH_SECRET = 'm22371-secret-'.padEnd(40, 'x');
  else delete process.env.OS_AUTH_SECRET;
}

/** A fresh copy of the template database for one case. */
let caseSeq = 0;
function caseDb(): string {
  caseSeq += 1;
  const file = join(dir, 'cases', `${caseSeq}.db`);
  mkdirSync(dirname(file), { recursive: true });
  copyFileSync(templateDb, file);
  return file;
}

/** Every `sys_metadata` row, `type/name/org/state`, read on a connection of our own. */
async function storedRows(dbFile: string): Promise<string[]> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: dbFile }, useNullAsDefault: true });
  try {
    const rows = await (driver as any).knex('sys_metadata').select('type', 'name', 'organization_id', 'state');
    return rows.map((r: any) => `${r.type}/${r.name}/${r.organization_id ?? 'env'}/${r.state}`).sort();
  } finally {
    await driver.disconnect();
  }
}

/** The history and audit rows the deletions wrote. */
async function trail(dbFile: string): Promise<{ history: string[]; audit: string[] }> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: dbFile }, useNullAsDefault: true });
  try {
    const k = (driver as any).knex;
    // [ADR-0131 D7] The history table carries no organization column: every
    // tombstone is the environment's.
    const history = await k('sys_metadata_history').select('type', 'name', 'operation_type', 'recorded_by');
    const audit = await k('sys_metadata_audit').select('type', 'name', 'operation', 'outcome', 'actor');
    return {
      history: history.filter((r: any) => r.operation_type === 'delete')
        .map((r: any) => `${r.type}/${r.name} ${r.operation_type} by ${r.recorded_by}`).sort(),
      audit: audit.filter((r: any) => r.operation === 'delete')
        .map((r: any) => `${r.type}/${r.name} ${r.operation} ${r.outcome} by ${r.actor}`).sort(),
    };
  } finally {
    await driver.disconnect();
  }
}

/**
 * THE COLD BOOT: the step's own composition — `os serve`'s, by the shared rules
 * — booted with hydration ON, which is what the engine's check judges. Answers
 * its refusal's `conflicts[]` as `catalogType/name holder` lines, or `[]` when
 * the boot came up.
 */
async function coldBootConflicts(
  dbFile: string,
  serveFlags?: { dev?: boolean; preset?: string },
): Promise<string[]> {
  let stack;
  try {
    stack = await bootSchemaStack({
      jsonOutput: false,
      databaseUrl: `file:${dbFile}`,
      projectRoot: dir,
      composeHostStack: true,
      composeAuthGatedSecurity: true,
      ...(serveFlags ? { serveFlags } : {}),
      deferSchemaDdl: true,
      readOnlyProbe: true,
    });
  } catch (e) {
    const refusal = ((e as { cause?: unknown }).cause ?? e) as { code?: string; status?: number; conflicts?: any[] };
    expect(refusal.code, String(e)).toBe(NAMESPACE_CONFLICT_CODE);
    expect(refusal.status).toBe(422);
    return (refusal.conflicts ?? []).map((c) => `${c.catalogType}/${c.name} ${c.incomingPackageId}`).sort();
  }
  await stack.shutdown();
  return [];
}

interface RunResult { payload: any; exitCode: number }

/** Run the command through oclif and capture its one JSON document. */
async function runJson(argv: string[]): Promise<RunResult> {
  const savedExit = process.exitCode;
  const swallow = ((_chunk: unknown, ...rest: unknown[]) => {
    const cb = rest.find((a) => typeof a === 'function') as (() => void) | undefined;
    if (cb) cb();
    return true;
  }) as typeof process.stdout.write;
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(swallow);
  vi.spyOn(process.stderr, 'write').mockImplementation(swallow);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let thrownExit: number | undefined;
  try {
    try {
      await MigrateSecurityCatalogOverlays.run(argv, { root: CLI_ROOT });
    } catch (error) {
      if (!isExitSignal(error)) throw error;
      thrownExit = (error as { oclif?: { exit?: number } }).oclif?.exit;
    }
    const out = stdout.mock.calls.map((c) => String(c[0])).join('').trim();
    let payload: any;
    try { payload = JSON.parse(out); } catch { payload = { unparsed: out.slice(-400) }; }
    return { payload, exitCode: thrownExit ?? (process.exitCode as number | undefined) ?? 0 };
  } finally {
    process.exitCode = savedExit;
    vi.restoreAllMocks();
  }
}

const listedOf = (payload: any): string[] =>
  (payload.rows ?? []).map((r: any) => `${r.type}/${r.name}@${r.packageId ?? '-'} ${r.heldBy.join(',')}`);
const asConflicts = (payload: any): string[] =>
  [...new Set((payload.rows ?? []).flatMap((r: any) => r.heldBy.map((p: string) => `${r.catalogType}/${r.name} ${p}`)))]
    .sort() as string[];

beforeAll(async () => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.NODE_ENV = 'production';
  dir = mkdtempSync(join(tmpdir(), 'os-22371-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  process.env.OS_HOME = join(dir, 'home');
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(ARTIFACT));

  // The database an older release left: tables provisioned, then the rows
  // written at the driver the way that release stored them. Seeded on a boot
  // that hydrates nothing — a hydrating one is refused over these rows.
  templateDb = join(dir, 'template.db');
  const seed = await bootSchemaStack({
    jsonOutput: false, databaseUrl: `file:${templateDb}`, projectRoot: dir, hydrateMetadata: false,
  });
  await seed.shutdown();
  // [ADR-0131 D7] The family declares no organization column, so the engine
  // cannot write a legacy organization row. The v17 shape is seeded at the
  // driver: the physical column a 17.x runtime created, outside the declared
  // object, and the rows written into it the way that release stored them.
  {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: templateDb }, useNullAsDefault: true });
    try {
      const k = (driver as any).knex;
      await k.raw('ALTER TABLE sys_metadata ADD COLUMN organization_id TEXT');
      const now = new Date().toISOString();
      let n = 0;
      for (const row of SEED) {
        n += 1;
        await k('sys_metadata').insert({
          id: `seed_${n}`, ...row, version: 1, checksum: null, created_at: now, updated_at: now, metadata: JSON.stringify(bodyOf(row)),
        });
      }
    } finally {
      await driver.disconnect();
    }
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
afterEach(() => { process.chdir(savedCwd); setAuth(false); });

describe('os migrate security-catalog-overlays — the preview lists exactly what the cold boot refuses', () => {
  it.each([
    { auth: false, flags: [], listed: LISTED_AUTH_OFF, securityPlugin: { composed: false, reason: 'no-secret' } },
    { auth: true, flags: [], listed: LISTED_AUTH_ON, securityPlugin: { composed: true } },
    // `serve --preset minimal` has no `auth` tier: with a secret set it composes
    // no security plugin, so its sets are not held and their row is not listed.
    {
      auth: true, flags: ['--preset', 'minimal'], listed: LISTED_AUTH_OFF,
      securityPlugin: { composed: false, reason: 'auth-tier-off' },
    },
    // `serve --dev` with no secret falls back to the development one and
    // composes it (NODE_ENV is `production` throughout this file).
    { auth: false, flags: ['--dev'], listed: LISTED_AUTH_ON, securityPlugin: { composed: true } },
  ])('auth $auth, flags $flags: the held rows are listed, the controls are not, and the list is the cold boot\'s conflicts', async ({ auth, flags, listed, securityPlugin }) => {
    setAuth(auth);
    const db = caseDb();
    const before = await storedRows(db);
    const serveFlags = {
      dev: flags.includes('--dev'),
      ...(flags.includes('--preset') ? { preset: flags[flags.indexOf('--preset') + 1] } : {}),
    };

    // Over the compiled artifact that declares the held names, the cold boot
    // of the same composition — the same flags — refuses; and the step, which
    // hydrates nothing, runs.
    const refused = await coldBootConflicts(db, serveFlags);
    expect(refused.length, 'the cold boot is refused over these rows').toBeGreaterThan(0);

    const { payload, exitCode } = await runJson(['--database-url', `file:${db}`, '--json', ...flags]);
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toBeUndefined();
    expect(payload.apply).toBe(false);
    expect(payload.serveFlags).toEqual({ preset: serveFlags.preset ?? 'default', dev: serveFlags.dev });
    expect(payload.securityPlugin).toEqual(securityPlugin);
    expect(listedOf(payload)).toEqual(listed);
    expect(payload.rows.every((r: any) => r.outcome === 'listed')).toBe(true);
    // The consistency the ruling names: the step's list is the refusal's conflicts.
    expect(asConflicts(payload)).toEqual(refused);
    // Rows listed: the boot would be refused, so the preview exits 1.
    expect(exitCode).toBe(1);
    // A preview writes nothing.
    expect(await storedRows(db)).toEqual(before);
    for (const control of CONTROLS) expect(before).toContain(control);
  }, CASE_TIMEOUT_MS);
});

describe('os migrate security-catalog-overlays --apply — deletes exactly the listed rows, and the cold boot then comes up', () => {
  it('auth on: every listed row deleted through the write path, an audit line for each the protocol\'s door took; the controls stay', async () => {
    setAuth(true);
    const db = caseDb();
    const before = await storedRows(db);

    const { payload, exitCode } = await runJson(['--apply', '--yes', '--database-url', `file:${db}`, '--json']);
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toBeUndefined();
    expect(exitCode).toBe(0);
    expect(listedOf(payload)).toEqual(LISTED_AUTH_ON);
    expect(payload.deleted).toBe(LISTED_AUTH_ON.length);
    expect(payload.failed).toBe(0);
    // One outcome per row, naming the write path it took.
    expect(payload.rows.map((r: any) => `${r.type}/${r.name} ${r.outcome} ${r.door}`)).toEqual([
      'position/m22371_lead deleted protocol.deleteMetaItem',
      'positions/m22371_old_lead deleted sys-metadata-repository',
      // [#42026] A row bound to no package, of a name one package holds: the
      // door's delete naming no package takes it, with its audit row.
      'permission/m22371_rep deleted protocol.deleteMetaItem',
      'permissions/member_default deleted sys-metadata-repository',
      // [#35157] The protocol's door refuses a capability row over a managed
      // package's capability (its type takes no overlay), so it takes the
      // repository beneath, as a legacy plural does.
      'capability/m22371.approve deleted sys-metadata-repository',
    ]);

    // Exactly the listed rows are gone; every control is still stored.
    const after = await storedRows(db);
    expect(before.filter((r) => !after.includes(r)).sort()).toEqual([
      'capability/m22371.approve/env/active',
      'permission/m22371_rep/env/active',
      'permissions/member_default/env/active',
      'position/m22371_lead/env/active',
      'positions/m22371_old_lead/env/active',
    ]);
    for (const control of CONTROLS) expect(after).toContain(control);

    // The engine's trail: a history tombstone per row, and the ADR-0010 audit
    // row for each one the protocol's door deleted (every canonical row here).
    const { history, audit } = await trail(db);
    expect(history).toEqual([
      'capability/m22371.approve delete by os migrate security-catalog-overlays',
      'permission/m22371_rep delete by os migrate security-catalog-overlays',
      'permissions/member_default delete by os migrate security-catalog-overlays',
      'position/m22371_lead delete by os migrate security-catalog-overlays',
      'positions/m22371_old_lead delete by os migrate security-catalog-overlays',
    ]);
    expect(audit).toEqual([
      'permission/m22371_rep delete allowed by os migrate security-catalog-overlays',
      'position/m22371_lead delete allowed by os migrate security-catalog-overlays',
    ]);

    // The cold boot of the same database and configuration that was refused now
    // comes up, and a second preview lists nothing (exit 0). [ADR-0131 D7] The
    // legacy organization control stays stored and is never hydrated: the boot
    // leaves it out off the physical column, as the step does.
    expect(await coldBootConflicts(db)).toEqual([]);
    const again = await runJson(['--database-url', `file:${db}`, '--json']);
    expect(again.payload.listed).toBe(0);
    expect(again.exitCode).toBe(0);
  }, CASE_TIMEOUT_MS * 2);

  it('auth off: the security plugin\'s set is left alone — the boot without it never refused that row', async () => {
    const db = caseDb();
    const { payload, exitCode } = await runJson(['--apply', '--yes', '--database-url', `file:${db}`, '--json']);
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toBeUndefined();
    expect(exitCode).toBe(0);
    expect(payload.deleted).toBe(LISTED_AUTH_OFF.length);
    expect(await storedRows(db)).toContain('permissions/member_default/env/active');
    expect(await storedRows(db)).toContain('permission/m22371_rep/org_m22371/active');
    expect(await coldBootConflicts(db)).toEqual([]);
  }, CASE_TIMEOUT_MS * 2);
});

/**
 * [#42026] Another namespace's package's OWN permission set of a held name.
 * Package `crm` (namespace `crm`) ships the permission set X in code; package
 * `hr` (namespace `hr`) keeps its own stored set X, bound to `hr` — saved
 * through the metadata door or laid by the store — and, in some cells, the
 * environment keeps a package-unbound fork of X, or crm a stored set X of its
 * own. The cold boot (hydration on, the engine's catalog check) never refuses
 * hr's own set (ADR-0150 D2: a slot of a package of another namespace holds
 * nothing against the declarer) and refuses the fork and crm's stored set.
 * The step, booted as it boots (no hydration, on a kernel with an environment
 * or without one), must list exactly the boot's refusal and leave hr's own
 * set stored.
 *
 * How each listed row is deleted (contract review S1 and S2, ruling record
 * 6074838935: the engine's audited write path): crm's stored set through the
 * protocol's door naming crm, with its `sys_metadata_audit` row. The fork,
 * bound to no package, has no address of its own at that door: once crm's
 * set is done, the rows of X are read again, and while a row bound to any
 * package (hr's own set, enabled or disabled) is still stored, the delete
 * naming no package would address that row, so it is never sent. The fork
 * then takes the repository beneath, with its history tombstone and no audit
 * row, and its outcome says why (`reason`). With no bound row stored, the
 * fork goes through the door naming no package, audited. The cells where hr
 * or crm is disabled in the deployment's durable record (seeded into the
 * registry before any package is installed, as the app plugin seeds it at
 * boot) are the ones where that door would not refuse, and would remove hr's
 * set (contract review S2). Any refusal of the door (a name only disabled
 * packages hold) is the row's `failed` outcome.
 */
describe('os migrate security-catalog-overlays — another namespace\'s own permission set is never listed nor deleted (#42026)', () => {
  const CRM = 'com.qa.crm';
  const HR = 'com.qa.hr';
  const X = 'qa_shared_x';
  const Y = 'qa_lead_y';
  const ACTOR = 'os migrate security-catalog-overlays';
  const quiet = { debug() {}, info() {}, warn() {}, error() {} };
  const permissionBody = (label: string) => ({ ...((getMetadataCreateSeed('permission') as object | undefined) ?? {}), objects: {}, name: X, label });

  /**
   * One process over `dbDir`: the engine, the package service (which brings the
   * installed packages back from `sys_packages`) and the protocol, with crm's
   * set X and position Y registered in code. `hydrate` is the cold boot's
   * `sys_metadata` load.
   */
  async function boot(
    dbDir: string,
    environmentId: string | undefined,
    opts: { hydrate?: boolean; installed?: boolean; disabled?: readonly string[] } = {},
  ) {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dbDir, 'data.sqlite') }, useNullAsDefault: true });
    const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject] as any[];
    await driver.initObjects(objects);
    const engine = new ObjectQL();
    engine.registerDriver(driver as any, true);
    await engine.init();
    // The deployment's durable disable-state, seeded before any package is
    // installed, as the app plugin seeds it at boot (`setInitialDisabledPackageIds`).
    if (opts.disabled?.length) (engine.registry as any).setInitialDisabledPackageIds(opts.disabled);
    for (const o of objects) engine.registry.registerObject(o, 'com.objectstack.platform');
    const services = new Map<string, unknown>([['objectql', engine]]);
    const ctx: any = {
      logger: quiet,
      getService: (name: string) => services.get(name),
      registerService: (name: string, service: unknown) => { services.set(name, service); },
    };
    const plugin = new PackageServicePlugin();
    await plugin.init(ctx);
    await plugin.start(ctx);
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => services as any, environmentId, 'package-author');
    services.set('protocol', protocol);
    const install = (id: string, namespace: string) =>
      protocol.installPackage({ manifest: { id, name: namespace, version: '1.0.0', type: 'app', namespace } } as any);
    if (opts.installed !== true) await install(CRM, 'crm');
    engine.registry.registerItem('permission' as any, permissionBody('Shipped by crm') as any, 'name' as any, CRM);
    engine.registry.registerItem('position' as any, { name: Y, label: 'Lead, shipped by crm' } as any, 'name' as any, CRM);
    if (opts.installed !== true) await install(HR, 'hr');
    if (opts.hydrate) await (protocol as any).loadMetaFromDb();
    return {
      engine,
      protocol,
      kernel: { getService: (n: string) => (n === 'objectql' ? engine : n === 'protocol' ? protocol : undefined) },
      destroy: () => engine.destroy(),
    };
  }

  const layRow = (engine: any, packageId: string | null, label: string, type: 'permission' | 'position' = 'permission') => engine.insert('sys_metadata', {
    type,
    name: type === 'permission' ? X : Y,
    package_id: packageId,
    metadata: JSON.stringify(type === 'permission' ? permissionBody(label) : { name: Y, label }),
    state: 'active',
    version: 1,
  }, { context: { isSystem: true } });

  async function rowsOf(engine: any): Promise<string[]> {
    const rows = (await engine.find('sys_metadata', { where: { name: { $in: [X, Y] } } }, { context: { isSystem: true } })) as any[];
    return rows.map((r) => `${r.type}/${r.name}@${r.package_id ?? '-'}:${r.state}`).sort();
  }

  /** The delete rows of the engine's trail over `dbDir`: history tombstones and audit rows, `type/name@binding by actor`. */
  async function deleteTrail(dbDir: string): Promise<{ history: string[]; audit: string[] }> {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dbDir, 'data.sqlite') }, useNullAsDefault: true });
    try {
      const k = (driver as any).knex;
      const history = await k('sys_metadata_history').select('type', 'name', 'operation_type', 'recorded_by');
      const audit = await k('sys_metadata_audit').select('type', 'name', 'operation', 'outcome', 'actor');
      return {
        history: history.filter((r: any) => r.operation_type === 'delete').map((r: any) => `${r.type}/${r.name} by ${r.recorded_by}`).sort(),
        audit: audit.filter((r: any) => r.operation === 'delete').map((r: any) => `${r.type}/${r.name} ${r.outcome} by ${r.actor}`).sort(),
      };
    } finally {
      await driver.disconnect();
    }
  }

  /** THE COLD BOOT over `dbDir`: hydration on, the engine's catalog check, the conflicts over X and Y as `type/name holder`. */
  async function coldBootConflicts(dbDir: string, disabled?: readonly string[]): Promise<string[]> {
    const p = await boot(dbDir, undefined, { hydrate: true, installed: true, ...(disabled ? { disabled } : {}) });
    try {
      return (p.engine.registry as any)['environmentHeldSecurityCatalogConflicts']()
        .filter((c: any) => c.name === X || c.name === Y)
        .map((c: any) => `${c.catalogType}/${c.name} ${c.incomingPackageId}`).sort();
    } finally {
      await p.destroy();
    }
  }

  type HrRow = 'door' | 'store' | 'none';
  interface Cell {
    readonly environmentId: string | undefined;
    readonly hr: HrRow;
    readonly fork: boolean;
    /** crm's own stored set X, bound to crm (the declarer's own slot). */
    readonly crm?: boolean;
    /** The package the deployment's durable record holds disabled (contract review S2). */
    readonly disabled?: 'hr' | 'crm';
  }
  const CELLS: Array<[string, Cell]> = [
    ['S1 environment kernel, hr\'s own set saved through the door', { environmentId: 'env_qa', hr: 'door', fork: false }],
    ['S2 environment kernel, hr\'s own set laid by the store', { environmentId: 'env_qa', hr: 'store', fork: false }],
    ['S3 kernel with no environment, hr\'s own set laid by the store', { environmentId: undefined, hr: 'store', fork: false }],
    ['S4 kernel with no environment, hr\'s own set saved through the door', { environmentId: undefined, hr: 'door', fork: false }],
    ['S5 environment kernel, hr\'s own set (door) + a package-unbound fork', { environmentId: 'env_qa', hr: 'door', fork: true }],
    ['S5n kernel with no environment, hr\'s own set (store) + a package-unbound fork', { environmentId: undefined, hr: 'store', fork: true }],
    ['S8 kernel with no environment, hr\'s own set (door) + a package-unbound fork', { environmentId: undefined, hr: 'door', fork: true }],
    ['S6 CONTROL environment kernel, the package-unbound fork alone', { environmentId: 'env_qa', hr: 'none', fork: true }],
    ['S6n CONTROL kernel with no environment, the package-unbound fork alone', { environmentId: undefined, hr: 'none', fork: true }],
    ['S9 environment kernel, crm\'s own stored set + a package-unbound fork', { environmentId: 'env_qa', hr: 'none', fork: true, crm: true }],
    ['S9n kernel with no environment, crm\'s own stored set + a package-unbound fork', { environmentId: undefined, hr: 'none', fork: true, crm: true }],
    ['S10 environment kernel, crm\'s own stored set + hr\'s own set (store) + a package-unbound fork', { environmentId: 'env_qa', hr: 'store', fork: true, crm: true }],
    // [contract review S2] The door would not refuse the fork's delete naming
    // no package here: it would address hr's set and remove it.
    ['S11 environment kernel, hr\'s own set (store) + a package-unbound fork, hr disabled', { environmentId: 'env_qa', hr: 'store', fork: true, disabled: 'hr' }],
    ['S11n kernel with no environment, hr\'s own set (store) + a package-unbound fork, hr disabled', { environmentId: undefined, hr: 'store', fork: true, disabled: 'hr' }],
    ['S12 environment kernel, hr\'s own set (store) + a package-unbound fork, crm disabled', { environmentId: 'env_qa', hr: 'store', fork: true, disabled: 'crm' }],
    ['S12n kernel with no environment, hr\'s own set (store) + a package-unbound fork, crm disabled', { environmentId: undefined, hr: 'store', fork: true, disabled: 'crm' }],
  ];

  it.each(CELLS)('%s: the step lists the cold boot\'s refusal, deletes each row at an address naming it, keeps hr\'s set', async (_label, cell) => {
    const { environmentId, hr, fork, crm = false } = cell;
    const disabled = cell.disabled === undefined ? undefined : [cell.disabled === 'hr' ? HR : CRM];
    const dbDir = mkdtempSync(join(dir, 'db-42026-'));
    // The database: crm and hr installed, hr's own set, crm's stored set and the fork stored.
    {
      const p = await boot(dbDir, environmentId, disabled ? { disabled } : {});
      try {
        if (hr === 'door') {
          await (p.protocol as any).saveMetaItem({ type: 'permission', name: X, item: permissionBody('hr own'), packageId: HR });
        } else if (hr === 'store') {
          await layRow(p.engine, HR, 'hr own');
        }
        if (crm) await layRow(p.engine, CRM, 'crm stored');
        if (fork) await layRow(p.engine, null, 'env fork');
      } finally {
        await p.destroy();
      }
    }
    const hrRow = `permission/${X}@${HR}:active`;
    const expectedRows = [
      ...(fork ? [`permission/${X}@-:active`] : []),
      ...(crm ? [`permission/${X}@${CRM}:active`] : []),
      ...(hr !== 'none' ? [hrRow] : []),
    ].sort();
    const refused = await coldBootConflicts(dbDir, disabled);
    // The boot's own verdict: the fork and crm's stored set are refused against crm, hr's own set never.
    expect(refused).toEqual(fork || crm ? [`permission/${X} ${CRM}`] : []);

    // The fork beside a row of X bound to a package that is still stored once
    // crm's set is gone (hr's own set, enabled or disabled): the delete naming
    // no package would not address it, so it takes the repository.
    const forkBeneath = fork && hr !== 'none';

    // The step, booted as it boots: no hydration.
    const p = await boot(dbDir, environmentId, { installed: true, ...(disabled ? { disabled } : {}) });
    try {
      expect(await rowsOf(p.engine)).toEqual(expectedRows);
      const listed = await listSecurityCatalogOverlayRows(p.kernel);
      // hr's own set is never listed; the fork and crm's stored set are, held by crm.
      expect(listed.map((r) => `${r.storedType}/${r.name}@${r.packageId ?? '-'} ${r.heldBy.join(',')}`).sort())
        .toEqual([...(fork ? [`permission/${X}@- ${CRM}`] : []), ...(crm ? [`permission/${X}@${CRM} ${CRM}`] : [])].sort());
      // The list is the cold boot's refusal, and nothing more.
      expect([...new Set(listed.flatMap((r) => r.heldBy.map((h) => `${r.catalogType}/${r.name} ${h}`)))].sort()).toEqual(refused);

      if (forkBeneath && !crm && disabled === undefined) {
        // The door's own answer for a delete naming no package, measured
        // here (the step never sends it): refused `409` naming both
        // packages, removing no row. Where hr or crm is disabled it is not
        // refused, and would remove hr's set (contract review S2), so it is
        // not asked there.
        const refusal = await p.protocol.deleteMetaItem({ type: 'permission', name: X, state: 'active', actor: ACTOR } as any)
          .then(() => undefined, (e: any) => e);
        expect([refusal?.status, refusal?.code], String(refusal)).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(String(refusal?.message)).toContain(CRM);
        expect(String(refusal?.message)).toContain(HR);
        expect(await rowsOf(p.engine)).toEqual(expectedRows);
      }

      const outcomes = await deleteSecurityCatalogOverlayRows(p.kernel, listed);
      // hr's own set stays stored, and nothing else does.
      expect(await rowsOf(p.engine)).toEqual(hr !== 'none' ? [hrRow] : []);
      // crm's stored set goes through the door naming crm; the fork through
      // the door naming no package, but beside hr's stored set, where it
      // takes the repository and says why.
      expect(outcomes.map((o) => (o.outcome === 'deleted'
        ? `${o.row.packageId ?? '-'} deleted ${o.door}${o.reason !== undefined ? ' with a reason' : ''}`
        : `${o.row.packageId ?? '-'} failed ${o.error}`)).sort())
        .toEqual([
          ...(fork ? [`- deleted ${forkBeneath ? 'sys-metadata-repository with a reason' : 'protocol.deleteMetaItem'}`] : []),
          ...(crm ? [`${CRM} deleted protocol.deleteMetaItem`] : []),
        ].sort());
      for (const o of outcomes) {
        if (o.outcome !== 'deleted' || o.reason === undefined) continue;
        // The reason names the package whose row is still stored, and only it.
        expect(o.reason).toContain(`bound to ${HR} is still stored`);
        expect(o.reason).not.toContain(CRM);
      }
    } finally {
      await p.destroy();
    }
    // The trail: a history tombstone for every deleted row, an audit row for
    // each the door took, none for a fork that took the repository.
    const deleted = (fork ? 1 : 0) + (crm ? 1 : 0);
    const { history, audit } = await deleteTrail(dbDir);
    expect(history).toEqual(Array.from({ length: deleted }, () => `permission/${X} by ${ACTOR}`));
    expect(audit).toEqual(Array.from({ length: deleted - (forkBeneath ? 1 : 0) }, () => `permission/${X} allowed by ${ACTOR}`));
    // …and the cold boot that refused comes up.
    expect(await coldBootConflicts(dbDir, disabled)).toEqual([]);
  }, CASE_TIMEOUT_MS);

  it.each([
    ['environment kernel', 'env_qa'],
    ['kernel with no environment', undefined],
  ])('the fork alone, crm disabled after listing (%s): no bound row is stored, so the door is asked; it refuses, and the row is kept as failed', async (_label, environmentId) => {
    const dbDir = mkdtempSync(join(dir, 'db-42026-off-'));
    {
      const p = await boot(dbDir, environmentId);
      try {
        await layRow(p.engine, null, 'env fork');
      } finally {
        await p.destroy();
      }
    }
    const p = await boot(dbDir, environmentId, { installed: true });
    try {
      const listed = await listSecurityCatalogOverlayRows(p.kernel);
      expect(listed.map((r) => `${r.storedType}/${r.name}@${r.packageId ?? '-'} ${r.heldBy.join(',')}`)).toEqual([`permission/${X}@- ${CRM}`]);
      (p.engine.registry as any).disablePackage(CRM);
      // The door's own answer, measured: a name only a disabled package
      // holds is refused `409`, removing no row. No row of X is bound to a
      // package, so the step asks that door for the fork, and keeps its answer.
      const refusal = await p.protocol.deleteMetaItem({ type: 'permission', name: X, state: 'active', actor: ACTOR } as any)
        .then(() => undefined, (e: any) => e);
      expect([refusal?.status, refusal?.code], String(refusal)).toEqual([409, 'RESOURCE_CONFLICT']);
      expect(await rowsOf(p.engine)).toEqual([`permission/${X}@-:active`]);
      const outcomes = await deleteSecurityCatalogOverlayRows(p.kernel, listed);
      expect(outcomes.map((o) => o.outcome)).toEqual(['failed']);
      // …kept as the row's `failed` outcome, carrying that refusal.
      expect((outcomes[0] as { error: string }).error).toBe(String(refusal.message));
      expect(await rowsOf(p.engine)).toEqual([`permission/${X}@-:active`]);
    } finally {
      await p.destroy();
    }
    expect(await deleteTrail(dbDir)).toEqual({ history: [], audit: [] });
  }, CASE_TIMEOUT_MS);

  it.each([
    ['environment kernel', 'env_qa'],
    ['kernel with no environment', undefined],
  ])('a package-unbound position row (%s): listed, deleted through the door naming no package, with its audit row', async (_label, environmentId) => {
    const dbDir = mkdtempSync(join(dir, 'db-42026-pos-'));
    {
      const p = await boot(dbDir, environmentId);
      try {
        await layRow(p.engine, null, 'env lead', 'position');
      } finally {
        await p.destroy();
      }
    }
    expect(await coldBootConflicts(dbDir)).toEqual([`position/${Y} ${CRM}`]);
    const p = await boot(dbDir, environmentId, { installed: true });
    try {
      const listed = await listSecurityCatalogOverlayRows(p.kernel);
      expect(listed.map((r) => `${r.storedType}/${r.name}@${r.packageId ?? '-'} ${r.heldBy.join(',')}`)).toEqual([`position/${Y}@- ${CRM}`]);
      const outcomes = await deleteSecurityCatalogOverlayRows(p.kernel, listed);
      expect(outcomes.map((o) => (o.outcome === 'deleted' ? `${o.row.storedType} deleted ${o.door}` : `${o.row.storedType} failed ${o.error}`)))
        .toEqual(['position deleted protocol.deleteMetaItem']);
      expect(await rowsOf(p.engine)).toEqual([]);
    } finally {
      await p.destroy();
    }
    expect(await deleteTrail(dbDir)).toEqual({ history: [`position/${Y} by ${ACTOR}`], audit: [`position/${Y} allowed by ${ACTOR}`] });
    expect(await coldBootConflicts(dbDir)).toEqual([]);
  }, CASE_TIMEOUT_MS);
});
