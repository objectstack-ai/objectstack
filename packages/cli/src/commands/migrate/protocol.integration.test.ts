// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate protocol --to 19` against a real SQLite database: the
 * protocol-19 switch (ADR-0159 D7, card ⑤b #37112) — a preview by default,
 * and with `--apply` the ceremony, the census again, and the switch marker.
 *
 * ## The fixture
 *
 * A compiled artifact (`dist/objectstack.json`) whose package ships an object
 * and a linked public form in an old shape (`formViews.contact`), over a
 * database an older release left behind with, bound to no package:
 *
 *  - a `viewKind: 'form'` row of the package's form that switches it off
 *    (moves into the package's pair as a declared override);
 *  - a `viewKind: 'form'` row whose form content cannot be read (holds the
 *    upgrade).
 *
 * The command runs in-process through oclif, as the binary runs it. The
 * preview writes nothing; `--apply` over a held deployment writes nothing
 * either (no row, no pair, no marker); `--apply` over a deployment that can
 * switch moves the row and records the verified `sys_migration` marker.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { isExitSignal } from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import MigrateProtocol from './protocol.js';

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
// The switch's marker writer loads during collection, not in a case's clocked window.
import '@objectstack/platform-objects/system';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(HERE, '..', '..', '..');
const CASE_TIMEOUT_MS = 180_000;

const PKG = 'com.example.m37111';
const PAIR = `${PKG}.custom`;
const OBJECT = 'm37111_inquiry';
const FORM = `${OBJECT}.contact`;
const BROKEN = `${OBJECT}.broken`;
const CREATE = `${OBJECT}.create`;
const SLUG = 'contact-m37111';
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
  views: [{ object: OBJECT, list: { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } }, formViews: { contact: formBody(true) } }],
};

interface SeedRow { type: string; name: string; state: string; body: Record<string, unknown>; packageId?: string }
const SEED: SeedRow[] = [
  { type: 'view', name: FORM, state: 'active', body: { name: FORM, object: OBJECT, viewKind: 'form', label: 'Switched off', config: formBody(false) } },
  // An internal record form (a record-form slot, no public link, nothing opens it): the switch removes it.
  { type: 'view', name: CREATE, state: 'active', body: { name: CREATE, object: OBJECT, viewKind: 'form', label: 'New inquiry', config: { type: 'simple', sections: [{ fields: ['name'] }] } } },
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
    const markers = await k('sys_migration').select('id', 'verified_at').catch(() => []);
    return JSON.stringify([
      rows.map((r: any) => `${r.type}/${r.name}@${r.package_id ?? '-'}/${r.state} ${r.metadata}`).sort(),
      packages.map((r: any) => String(r.id)).sort(),
      markers.map((r: any) => `${r.id}:${r.verified_at ? 'verified' : 'unverified'}`).sort(),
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
      await MigrateProtocol.run(argv, { root: CLI_ROOT });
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
  dir = mkdtempSync(join(tmpdir(), 'os-37112-'));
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

/** The switch marker, read on a connection of our own. */
async function switchMarker(dbFile: string): Promise<any> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: dbFile }, useNullAsDefault: true });
  try {
    const k = (driver as any).knex;
    const rows = await k('sys_migration').where({ id: 'adr-0159-form-type-switch' }).select('*').catch(() => []);
    return rows[0];
  } finally {
    await driver.disconnect();
  }
}

describe('os migrate protocol --to 19', () => {
  it('previews by default: lists the move, says it can switch, writes nothing, exits 0', async () => {
    const db = caseDb(templateDb);
    const before = await storeSnapshot(db);
    const { payload, exitCode } = await runJson(['--to', '19', '--database-url', `file:${db}`, '--json']);
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toBeUndefined();
    expect(exitCode).toBe(0);
    expect(payload).toMatchObject({ to: 19, apply: false, canSwitch: true, holds: [] });
    expect(payload.forms.find((f: any) => f.form === FORM)).toMatchObject({ outcome: 'move', destination: { kind: 'pair_override', pair: PAIR } });
    expect(await storeSnapshot(db)).toBe(before);
    expect(await switchMarker(db)).toBeUndefined();
  }, CASE_TIMEOUT_MS);

  it('⛔ a held deployment: the preview and --apply both exit 1 with the holds in the census\'s words, and --apply writes nothing (no row, no pair, no marker)', async () => {
    const db = caseDb(brokenTemplateDb);
    const before = await storeSnapshot(db);
    const preview = await runJson(['--to', '19', '--database-url', `file:${db}`, '--json']);
    expect(preview.exitCode).toBe(1);
    expect(preview.payload.canSwitch).toBe(false);
    const applied = await runJson(['--to', '19', '--apply', '--yes', '--database-url', `file:${db}`, '--json']);
    expect(applied.payload.error, JSON.stringify(applied.payload).slice(0, 600)).toBeUndefined();
    expect(applied.exitCode).toBe(1);
    expect(applied.payload).toMatchObject({ switched: false, canSwitch: false });
    expect(applied.payload.holds).toEqual([expect.objectContaining({
      cause: 'unreadable',
      row: expect.objectContaining({ name: BROKEN }),
      action: expect.stringContaining('Save the view again'),
    })]);
    expect(applied.payload.refusal).toContain('before the upgrade');
    expect(applied.payload.refusal).toContain('Nothing was written');
    expect(await storeSnapshot(db)).toBe(before);
    expect(await switchMarker(db)).toBeUndefined();
  }, CASE_TIMEOUT_MS);

  it('--apply on a deployment that can switch moves the row, checks again, and records the verified switch marker', async () => {
    const db = caseDb(templateDb);
    const { payload, exitCode } = await runJson(['--to', '19', '--apply', '--yes', '--database-url', `file:${db}`, '--json']);
    expect(payload.error, JSON.stringify(payload).slice(0, 600)).toBeUndefined();
    expect(exitCode).toBe(0);
    expect(payload).toMatchObject({ switched: true, canSwitch: true });
    expect(payload.counts).toMatchObject({ move: 0, remove: 0, hold: 0 });
    expect(payload.ceremony.written.map((w: { form: string }) => w.form)).toContain(FORM);
    // The run that removes a form is the only place its body can be read again: it reports it whole.
    expect(payload.ceremony.removed).toEqual([expect.objectContaining({
      form: CREATE,
      object: OBJECT,
      objectHasFieldGroups: false,
      body: expect.objectContaining({ sections: [{ fields: ['name'] }] }),
    })]);
    const marker = await switchMarker(db);
    expect(marker?.verified_at).toBeTruthy();
    expect(marker?.blocking).toBe(0);
    expect(JSON.parse(marker.details).ceremony.removed[0].form).toBe(CREATE);
    // A second run finds nothing to move, and re-verifies.
    const again = await runJson(['--to', '19', '--apply', '--yes', '--database-url', `file:${db}`, '--json']);
    expect(again.exitCode).toBe(0);
    expect(again.payload.ceremony.written).toEqual([]);
    expect(again.payload.ceremony.removed).toEqual([]);
  }, CASE_TIMEOUT_MS);

  it('refuses a major it does not switch to', async () => {
    const db = caseDb(emptyDb);
    const { exitCode } = await runJson(['--to', '18', '--database-url', `file:${db}`, '--json']);
    expect(exitCode).not.toBe(0);
  }, CASE_TIMEOUT_MS);
});
