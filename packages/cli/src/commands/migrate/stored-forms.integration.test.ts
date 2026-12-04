// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate stored-forms` against a real SQLite database: the read-only run
 * of the stored-form ceremony (ADR-0159 D7, card ⑤a).
 *
 * ## The fixture
 *
 * A compiled artifact (`dist/objectstack.json`) whose package ships an object
 * and a linked public form as a `forms:` item named `OBJECT.contact` (the
 * shape a package authors a form in from protocol 19), over a database an
 * older release left behind with, bound to no package:
 *
 *  - a `viewKind: 'form'` row of the package's form that switches it off
 *    (moves into the package's pair as a declared override);
 *  - a `viewKind: 'form'` row whose form content cannot be read (holds the
 *    upgrade).
 *
 * The command runs in-process through oclif, as the binary runs it. The
 * census writes nothing: the stored rows and `sys_packages` read the same
 * after it, and no pair is created.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { isExitSignal } from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateStoredForms from './stored-forms.js';

// [#10126] Pay the first transform of these dist-resolved workspace deps at
// MODULE LOAD: the command reaches them through dynamic `import()`s inside
// `run()`, which vitest clocks (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/rest';
import '@objectstack/plugin-security';
import '@objectstack/service-datasource';
import '@objectstack/driver-turso';
// …and the protocol-gap reading `doctor` reaches through `schema-migrate` (check:test-source-alias).
import '@objectstack/spec/migrations';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(HERE, '..', '..', '..');
const CASE_TIMEOUT_MS = 180_000;

const PKG = 'com.example.m37111';
const PAIR = `${PKG}.custom`;
const OBJECT = 'm37111_inquiry';
const FORM = `${OBJECT}.contact`;
const BROKEN = `${OBJECT}.broken`;
const SLUG = 'contact-m37111';
/** The form body an older release stored under a view row's `config`: the old shape, kept as written. */
const formBody = (enabled: boolean) => ({
  type: 'simple',
  sections: [{ fields: ['name'] }],
  data: { provider: 'object', object: OBJECT },
  sharing: { publicLink: `/forms/${SLUG}`, enabled, allowAnonymous: true },
});
const ARTIFACT = {
  manifest: { id: PKG, name: 'm37111', version: '2.3.0', type: 'app', namespace: 'm37111' },
  objects: [{
    name: OBJECT,
    label: 'Inquiry',
    sharingModel: 'private',
    fields: { name: { name: 'name', label: 'Name', type: 'text' } },
  }],
  views: [{ object: OBJECT, list: { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } } }],
  // The package's form as authored at protocol 19: a `forms:` item, bound by
  // `object`. The old-shape data this command reads is the stored rows below.
  forms: [{
    name: FORM,
    object: OBJECT,
    type: 'simple',
    sections: [{ fields: ['name'] }],
    sharing: { publicLink: `/forms/${SLUG}`, enabled: true, allowAnonymous: true },
  }],
};

interface SeedRow { type: string; name: string; state: string; body: Record<string, unknown>; packageId?: string }
const SEED: SeedRow[] = [
  { type: 'view', name: FORM, state: 'active', body: { name: FORM, object: OBJECT, viewKind: 'form', label: 'Switched off', config: formBody(false) } },
];
const BROKEN_SEED: SeedRow = {
  type: 'view', name: BROKEN, state: 'active',
  body: { name: BROKEN, object: OBJECT, viewKind: 'form', sharing: { publicLink: `/forms/${SLUG}`, enabled: true } },
};

let dir: string;
let emptyDb: string;
let templateDb: string;
let brokenTemplateDb: string;
const savedCwd = process.cwd();
const ENV_KEYS = ['OS_ARTIFACT_PATH', 'OS_DATABASE_URL', 'DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME', 'NODE_ENV',
  'OS_AUTH_SECRET', 'AUTH_SECRET', 'BETTER_AUTH_SECRET', 'OS_ENVIRONMENT_ID'] as const;
const savedEnv: Record<string, string | undefined> = {};

let caseSeq = 0;
function caseDb(template: string): string {
  caseSeq += 1;
  const file = join(dir, 'cases', `${caseSeq}.db`);
  mkdirSync(dirname(file), { recursive: true });
  copyFileSync(template, file);
  return file;
}

/** The rows an older release left, written at the driver the way that release stored them. */
async function insertRows(dbFile: string, rows: readonly SeedRow[]): Promise<void> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: dbFile }, useNullAsDefault: true });
  try {
    const k = (driver as any).knex;
    const now = new Date().toISOString();
    let n = 0;
    for (const row of rows) {
      n += 1;
      await k('sys_metadata').insert({
        id: `seed_${n}`, type: row.type, name: row.name, package_id: row.packageId ?? null, state: row.state,
        version: 1, checksum: null, created_at: now, updated_at: now, metadata: JSON.stringify(row.body),
      });
    }
  } finally {
    await driver.disconnect();
  }
}

/** Every `sys_metadata` row and every `sys_packages` id, read on a connection of our own. */
async function storeSnapshot(dbFile: string): Promise<string> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: dbFile }, useNullAsDefault: true });
  try {
    const k = (driver as any).knex;
    const rows = await k('sys_metadata').select('type', 'name', 'package_id', 'state', 'metadata');
    const packages = await k('sys_packages').select('id').catch(() => []);
    return JSON.stringify([
      rows.map((r: any) => `${r.type}/${r.name}@${r.package_id ?? '-'}/${r.state} ${r.metadata}`).sort(),
      packages.map((r: any) => String(r.id)).sort(),
    ]);
  } finally {
    await driver.disconnect();
  }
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
      await MigrateStoredForms.run(argv, { root: CLI_ROOT });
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

beforeAll(async () => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.NODE_ENV = 'production';
  dir = mkdtempSync(join(tmpdir(), 'os-37111-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  process.env.OS_HOME = join(dir, 'home');
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(ARTIFACT));

  emptyDb = join(dir, 'empty.db');
  const seed = await bootSchemaStack({ jsonOutput: false, databaseUrl: `file:${emptyDb}`, projectRoot: dir, hydrateMetadata: false });
  await seed.shutdown();
  templateDb = join(dir, 'template.db');
  copyFileSync(emptyDb, templateDb);
  await insertRows(templateDb, SEED);
  brokenTemplateDb = join(dir, 'broken-template.db');
  copyFileSync(emptyDb, brokenTemplateDb);
  await insertRows(brokenTemplateDb, [...SEED, BROKEN_SEED]);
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

describe('os migrate stored-forms', () => {
  it('on a database with no stored form lists nothing, says the upgrade can switch, and exits 0', async () => {
    const db = caseDb(emptyDb);
    const { payload, exitCode } = await runJson(['--database-url', `file:${db}`, '--json']);
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toBeUndefined();
    expect(exitCode).toBe(0);
    expect(payload.canSwitch).toBe(true);
    expect(payload.forms).toEqual([]);
    expect(payload.holds).toEqual([]);
  }, CASE_TIMEOUT_MS);

  it('lists the package-less switch-off row as moving into the pair as a declared override, and writes nothing', async () => {
    const db = caseDb(templateDb);
    const before = await storeSnapshot(db);
    const { payload, exitCode } = await runJson(['--database-url', `file:${db}`, '--json']);
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toBeUndefined();
    expect(exitCode).toBe(0);
    const plan = payload.forms.find((f: any) => f.form === FORM);
    expect(plan).toMatchObject({
      address: { kind: 'base', packageId: PKG },
      outcome: 'move',
      destination: { kind: 'pair_override', base: PKG, pair: PAIR, basedOn: '2.3.0' },
      served: { type: 'view', name: FORM, withdraws: SLUG },
    });
    expect(payload.canSwitch).toBe(true);
    expect(await storeSnapshot(db)).toBe(before);
  }, CASE_TIMEOUT_MS);

  it('a body the projection cannot read holds the upgrade: canSwitch false, the row named with its action, still exit 0', async () => {
    const db = caseDb(brokenTemplateDb);
    const before = await storeSnapshot(db);
    const { payload, exitCode } = await runJson(['--database-url', `file:${db}`, '--json']);
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toBeUndefined();
    expect(exitCode).toBe(0);
    expect(payload.canSwitch).toBe(false);
    expect(payload.holds).toEqual([expect.objectContaining({
      cause: 'unreadable',
      row: expect.objectContaining({ name: BROKEN }),
      // A `viewKind: 'form'` item with no `config`: the remedy that clears it is delete and re-create (#39393 K4).
      action: expect.stringContaining(`DELETE /api/v1/meta/view/${BROKEN}`),
    })]);
    expect(await storeSnapshot(db)).toBe(before);
  }, CASE_TIMEOUT_MS);
});
