// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D7; ruling records 7303149461 and 7308112533] The protocol-19 boot
 * refusal and its birth half on a REAL kernel: the guard's throw must stop
 * `bootstrap()`, and "created from empty" must be the driver's own
 * observation, which no hand-called plugin can show.
 *
 * The composition is `os serve`'s data spine: a driver, ObjectQL, the platform
 * objects, plus the guard. Each case prepares the store before the boot, the
 * way an earlier release or the switch command left it:
 *
 *  1. a database an earlier release created (its tables there, no switch
 *     record) is refused, naming the command, and the kernel never runs;
 *  2. the same database with the switch recorded boots;
 *  3. a database created from empty boots, the guard writing the birth marker
 *     (`details.birth`), and boots again on that marker;
 *  4. a store with any table already there is not born here: refused;
 *  5. a record that is not verified is refused;
 *  6. a refused boot loads no seed: `AppPlugin`, `use()`d ahead of the guard
 *     (the hostile slot), starts only after it judged;
 *  7. the birth half alone (what every CLI data and schema boot composes)
 *     writes the marker on a store it created and never refuses;
 *  8. beside the organization-ownership guard: a database that owes both acts
 *     hears of the older one first, and a fresh store carries both markers;
 *  9. the guard is not limited to a store that names a SQL dialect: one that
 *     names none boots when born here and is refused when it holds rows;
 * 10. a composition that stores metadata and registers no ledger is refused;
 * 11. a plugin that takes the guard's name replaces it on the kernel, which is
 *     why the host refuses that composition before it starts;
 * 12. a database the previous major left (the ownership act done, the switch
 *     not) is refused before the schema sync: every table and index is as it
 *     was, also where the stack has a second store or declares a datasource,
 *     and the store judged is the one a `datasourceMapping` routes the ledger to;
 * 13. the early read reports nothing on a database whose ledger table is not
 *     there yet, and a read that fails on one that is there is still reported.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { OBJECTQL_DRIVERS_READY_HOOK, ObjectQLPlugin } from '@objectstack/objectql';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import {
  FORM_TYPE_SWITCH_MIGRATION_ID,
  ORGANIZATION_OWNERSHIP_MIGRATION_ID,
  ORGANIZATION_OWNERSHIP_SHAPE_GENERATION,
} from '@objectstack/spec/system';
import { createIdentityObjectsPlugin } from '@objectstack/plugin-auth';
// The real plugin chain loads `@objectstack/metadata` lazily (AppPlugin); paid
// here, at collection, so no case's clocked window pays the first load.
import '@objectstack/metadata';
import { AppPlugin } from './app-plugin.js';
import { contributeCodeDatasourceNames } from './code-datasource-names.js';
import { DriverPlugin } from './driver-plugin.js';
import {
  assertFormTypeSwitchGuardNotReplaced,
  FORM_TYPE_SWITCH_BOOT_GUARD_PLUGIN_NAME,
  FORM_TYPE_SWITCH_BOOT_REFUSAL_CODE,
  FORM_TYPE_SWITCH_PROTOCOL_MAJOR,
  FormTypeSwitchBirthMarkerPlugin,
  FormTypeSwitchBootGuardPlugin,
  formTypeSwitchRefusalBeforeWrites,
  formTypeSwitchRefusalMessage,
  isFormTypeSwitchBootRefusal,
  type FormTypeSwitchBootRefusal,
} from './form-type-switch-boot-guard.js';
import {
  isOrganizationOwnershipBootRefusal,
  OrganizationOwnershipBootGuardPlugin,
} from './organization-ownership-boot-guard.js';

const dirs: string[] = [];
const kernels: ObjectKernel[] = [];
/** The second store's driver name, which a mapping rule names as its datasource. */
const SECOND_STORE = 'com.test.second-store';
const MARKER = FORM_TYPE_SWITCH_MIGRATION_ID;
const COMMAND = `os migrate protocol --to ${FORM_TYPE_SWITCH_PROTOCOL_MAJOR}`;

/**
 * The refusal a failed boot carries. The guard refuses from its `start()`, and
 * the kernel reports a failed `start()` as its own error with the plugin's as
 * the `cause`: the shape a host that composes the guard reads.
 */
function refusalIn(error: unknown): FormTypeSwitchBootRefusal | undefined {
  for (let e = error, depth = 0; !!e && typeof e === 'object' && depth < 8; e = (e as { cause?: unknown }).cause, depth++) {
    if (isFormTypeSwitchBootRefusal(e)) return e;
  }
  return undefined;
}

function databaseFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'os-form-switch-guard-'));
  dirs.push(dir);
  return join(dir, 'data.db');
}

/**
 * The same file store behind a driver that names no SQL dialect, the way a
 * document or key-value driver presents itself: no `dialectName`, no knex
 * `client`. Every call still lands on the real driver, so the schema sync
 * counts the guard reads are the store's own. The organization-ownership guard
 * is inert on such a driver by design; this one is not.
 */
function dialectLess(file: string): unknown {
  const real = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
  return new Proxy(real, {
    get(target, key) {
      if (key === 'dialectName') return undefined;
      if (key === 'config') return {};
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
    has(target, key) {
      return key !== 'dialectName' && Reflect.has(target, key);
    },
  });
}

function sql<T = Record<string, unknown>>(file: string, statement: string): T[] {
  const db = new DatabaseSync(file);
  try {
    return db.prepare(statement).all() as T[];
  } finally {
    db.close();
  }
}

interface MarkerRow { verified_at: string | null; applied_at: string | null; blocking: number; details: string | null }
const markerRows = (file: string): MarkerRow[] =>
  sql<MarkerRow>(file, `SELECT verified_at, applied_at, blocking, details FROM sys_migration WHERE id = '${MARKER}'`);

/** The switch's record as `os migrate protocol --to 19 --apply` writes it; `verifiedAt: null` is a run that did not verify. */
function recordSwitch(file: string, verifiedAt: string | null): void {
  const db = new DatabaseSync(file);
  try {
    db.prepare('INSERT INTO sys_migration (id, last_run_at, verified_at, applied_at, blocking, details) VALUES (?, ?, ?, ?, ?, ?)')
      .run(MARKER, '2026-12-01T00:00:00.000Z', verifiedAt, '2026-12-01T00:00:00.000Z', 0, JSON.stringify({ protocol: 19 }));
  } finally {
    db.close();
  }
}

/** An app whose inline seed writes two rows. */
const seededApp = () => new AppPlugin({
  id: 'com.test.switch_seed',
  name: 'switch_seed',
  version: '1.0.0',
  type: 'app',
  objects: [{ name: 'switch_event', label: 'Event', fields: { subject: { name: 'subject', type: 'text', label: 'Subject' } } }],
  data: [{ object: 'switch_event', mode: 'upsert', externalId: 'subject', records: [{ subject: 'one' }, { subject: 'two' }] }],
});

interface BootOptions {
  /** What judges the store: `os serve`'s guard, the CLI boots' birth half, or nothing (an earlier release). */
  guard?: 'serve' | 'birth' | 'none';
  /**
   * The seeding app and the identity objects its seed rows are stamped with,
   * `use()`d first, so only the app's declared ordering holds its seed back.
   */
  seed?: boolean;
  /** The organization-ownership guard too, `use()`d after this one, so only the declared ordering judges it first. */
  ownership?: boolean;
  /** Leave the platform objects out: a composition with no `sys_migration` ledger. */
  noLedger?: boolean;
  /** Plugins `use()`d last, as a stack's own `plugins` are. */
  late?: unknown[];
  driver?: unknown;
  /** A second store's file, registered as its own driver: a store a `datasourceMapping` rule could route the ledger to. */
  secondDriver?: string;
}

async function boot(file: string | null, opts: BootOptions = {}): Promise<{ kernel: ObjectKernel; error: unknown }> {
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  kernels.push(kernel);
  if (opts.seed) {
    await kernel.use(seededApp());
    await kernel.use(createIdentityObjectsPlugin() as never);
  }
  await kernel.use(new DriverPlugin((opts.driver ?? new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: file as string },
    useNullAsDefault: true,
  })) as never));
  await kernel.use(new ObjectQLPlugin());
  const guard = opts.guard ?? 'serve';
  if (guard === 'serve') await kernel.use(new FormTypeSwitchBootGuardPlugin());
  if (guard === 'birth') await kernel.use(new FormTypeSwitchBirthMarkerPlugin());
  if (opts.ownership) await kernel.use(new OrganizationOwnershipBootGuardPlugin());
  if (!opts.noLedger) await kernel.use(new PlatformObjectsPlugin() as never);
  for (const plugin of opts.late ?? []) await kernel.use(plugin as never);
  if (opts.secondDriver) {
    const second = new SqlDriver({ client: 'better-sqlite3', connection: { filename: opts.secondDriver }, useNullAsDefault: true });
    // Its own name, so it registers as its own `driver.*` service beside the first.
    Object.defineProperty(second, 'name', { value: SECOND_STORE });
    await kernel.use(new DriverPlugin(second as never));
  }
  try {
    await kernel.bootstrap();
    return { kernel, error: null };
  } catch (error) {
    return { kernel, error };
  }
}

/**
 * A database an earlier release created: this composition booted over it with
 * no guard and no birth half, so every table is there and no switch record is.
 */
async function earlierReleaseDatabase(): Promise<string> {
  const file = databaseFile();
  const { kernel, error } = await boot(file, { guard: 'none' });
  expect(error).toBeNull();
  await kernel.shutdown();
  expect(markerRows(file)).toEqual([]);
  return file;
}

/** Every table and index of the file, with its DDL: what a refused boot must leave as it found it. */
const schemaOf = (file: string) => sql(file, 'SELECT type, name, sql FROM sqlite_master ORDER BY type, name');

/** The table a later release adds: dropped from the earlier database, so a schema sync would create it. */
const ADDED_TABLE = 'sys_migration_journal';

/**
 * A database the previous major left behind: every table but one this release
 * adds, the organization-ownership act done (its row verified at this
 * release's shape generation, as 18 wrote it), and no switch record, or one
 * that did not verify.
 */
async function previousMajorDatabase(switchVerifiedAt?: string | null): Promise<string> {
  const file = await earlierReleaseDatabase();
  const db = new DatabaseSync(file);
  try {
    db.exec(`DROP TABLE ${ADDED_TABLE}`);
    db.prepare('INSERT INTO sys_migration (id, last_run_at, verified_at, applied_at, blocking, details) VALUES (?, ?, ?, ?, ?, ?)')
      .run(ORGANIZATION_OWNERSHIP_MIGRATION_ID, '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z', null, 0,
        JSON.stringify({ birth: { shapeGeneration: ORGANIZATION_OWNERSHIP_SHAPE_GENERATION } }));
  } finally {
    db.close();
  }
  if (switchVerifiedAt !== undefined) recordSwitch(file, switchVerifiedAt);
  return file;
}

afterEach(async () => {
  for (const kernel of kernels.splice(0)) {
    if (kernel.getState() === 'running') await kernel.shutdown();
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('the protocol-19 boot refusal on a real kernel (ADR-0159 D7)', () => {
  it('a database an earlier release created stops the boot with the refusal, naming the command, before the kernel runs', async () => {
    const file = await earlierReleaseDatabase();
    const { kernel, error } = await boot(file);
    const refusal = refusalIn(error);
    expect(refusal?.name, String(error)).toBe('FormTypeSwitchBootRefusal');
    // The registered machine code, by value: what a host discriminates the refusal by.
    expect(refusal?.code).toBe('FORM_TYPE_SWITCH_REQUIRED');
    expect(FORM_TYPE_SWITCH_BOOT_REFUSAL_CODE).toBe('FORM_TYPE_SWITCH_REQUIRED');
    expect(refusal?.reason).toBe('absent');
    expect(refusal?.message).toContain(`'${COMMAND}'`);
    expect(refusal?.message).toContain(`'${COMMAND} --apply --yes'`);
    // Refused in `start()`: the kernel's start-failure error carries it as its cause.
    expect((error as Error).cause).toBe(refusal);
    expect(kernel.getState()).not.toBe('running');
    // A refusal records nothing: the store is still one the command has not run on.
    expect(markerRows(file)).toEqual([]);
  });

  it('the same database, its switch recorded and verified, boots', async () => {
    const file = await earlierReleaseDatabase();
    recordSwitch(file, '2026-12-01T00:00:01.000Z');
    const { kernel, error } = await boot(file);
    expect(error).toBeNull();
    expect(kernel.getState()).toBe('running');
  });

  it('a record that is not verified is refused', async () => {
    const file = await earlierReleaseDatabase();
    recordSwitch(file, null);
    const { kernel, error } = await boot(file);
    expect(refusalIn(error)?.reason, String(error)).toBe('unverified');
    expect(kernel.getState()).not.toBe('running');
  });

  it('a database created from empty boots, the guard writing the birth marker; the next boot reads it and boots', async () => {
    const file = databaseFile();
    const { kernel, error } = await boot(file);
    expect(error).toBeNull();
    expect(kernel.getState()).toBe('running');
    const [row, ...rest] = markerRows(file);
    expect(rest).toEqual([]);
    expect(row?.verified_at).toBeTruthy();
    expect(row?.applied_at).toBeNull();
    expect(Number(row?.blocking)).toBe(0);
    const details = JSON.parse(String(row!.details)) as { birth?: Record<string, unknown> };
    expect(details.birth).toMatchObject({ protocol: FORM_TYPE_SWITCH_PROTOCOL_MAJOR, createdAt: row!.verified_at });
    expect(typeof details.birth?.platformVersion).toBe('string');
    await kernel.shutdown();
    // The same store, found this time: the marker carries it, and is not written again.
    expect((await boot(file)).error).toBeNull();
    expect(markerRows(file)).toEqual([row]);
  });

  it('a store with one table already there was not created from empty: refused, and no birth marker is written', async () => {
    const file = databaseFile();
    const db = new DatabaseSync(file);
    // Any table of the composition that an earlier boot left: here the journal's.
    db.exec('CREATE TABLE sys_migration_journal (id TEXT PRIMARY KEY)');
    db.close();
    const { kernel, error } = await boot(file);
    expect(refusalIn(error)?.reason, String(error)).toBe('absent');
    expect(kernel.getState()).not.toBe('running');
    expect(markerRows(file)).toEqual([]);
  });
});

describe('a database the previous major left is refused before the boot writes anything', () => {
  it('no switch record: refused before the schema sync, and every table and index is as it was', async () => {
    const file = await previousMajorDatabase();
    const before = schemaOf(file);
    const { kernel, error } = await boot(file, { ownership: true });
    const refusal = refusalIn(error);
    expect(refusal?.code, String(error)).toBe(FORM_TYPE_SWITCH_BOOT_REFUSAL_CODE);
    expect(refusal?.reason).toBe('absent');
    expect(refusal?.message).toContain(`'${COMMAND} --apply --yes'`);
    expect(kernel.getState()).not.toBe('running');
    expect(schemaOf(file)).toEqual(before);
    expect(markerRows(file)).toEqual([]);
  });

  it('a switch record that did not verify: refused the same way, nothing written', async () => {
    const file = await previousMajorDatabase(null);
    const before = schemaOf(file);
    const { error } = await boot(file, { ownership: true });
    expect(refusalIn(error)?.reason, String(error)).toBe('unverified');
    expect(schemaOf(file)).toEqual(before);
  });

  it('control: the same database with the switch verified boots, and the schema sync adds the table', async () => {
    const file = await previousMajorDatabase('2026-12-01T00:00:01.000Z');
    const { kernel, error } = await boot(file, { ownership: true });
    expect(error).toBeNull();
    expect(kernel.getState()).toBe('running');
    expect(sql(file, `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${ADDED_TABLE}'`)).toHaveLength(1);
  });

  it('a second registered store: refused before the schema sync all the same', async () => {
    const file = await previousMajorDatabase();
    const before = schemaOf(file);
    const { error } = await boot(file, { ownership: true, secondDriver: databaseFile() });
    expect(refusalIn(error)?.reason, String(error)).toBe('absent');
    expect(schemaOf(file)).toEqual(before);
  });

  it('a datasource declared in code: refused before the schema sync all the same', async () => {
    const file = await previousMajorDatabase();
    const before = schemaOf(file);
    const declares = { name: 'com.test.declares-archive', version: '1.0.0', init: async (ctx: never) => contributeCodeDatasourceNames(ctx, ['archive']), start: async () => {} };
    const { error } = await boot(file, { ownership: true, late: [declares] });
    expect(refusalIn(error)?.reason, String(error)).toBe('absent');
    expect(schemaOf(file)).toEqual(before);
  });

  /** Routes every platform object to the second store, at the moment and through the door `AppPlugin` uses. */
  const mapsToSecondStore = {
    name: 'com.test.maps-to-second-store',
    version: '1.0.0',
    init: async (ctx: { hook: (name: string, handler: (engine: { setDatasourceMapping: (rules: unknown[]) => void }) => void) => void }) =>
      ctx.hook(OBJECTQL_DRIVERS_READY_HOOK, (engine) => engine.setDatasourceMapping([{ objectPattern: 'sys_*', datasource: SECOND_STORE }])),
    start: async () => {},
  };

  it('a mapping routes the ledger to the second store: that store is judged, and refused as it was', async () => {
    const [file, second] = [await previousMajorDatabase('2026-12-01T00:00:01.000Z'), await previousMajorDatabase()];
    const before = [schemaOf(file), schemaOf(second)];
    const { error } = await boot(file, { ownership: true, secondDriver: second, late: [mapsToSecondStore] });
    expect(refusalIn(error)?.reason, String(error)).toBe('absent');
    expect([schemaOf(file), schemaOf(second)]).toEqual(before);
  });

  it('control: the second store is switched and the default one is not: the boot is served', async () => {
    const [file, second] = [await previousMajorDatabase(), await previousMajorDatabase('2026-12-01T00:00:01.000Z')];
    const { kernel, error } = await boot(file, { ownership: true, secondDriver: second, late: [mapsToSecondStore] });
    expect(error).toBeNull();
    expect(kernel.getState()).toBe('running');
  });
});

describe('the early ledger read is quiet on a new database and loud on a failing one', () => {
  /** What the SQL driver reported of refused reads of the ledger while this file booted. */
  async function reportedReads(file: string): Promise<{ lines: string[]; error: unknown }> {
    const lines: string[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(' ')); });
    try {
      const { error } = await boot(file, { ownership: true });
      return { lines: lines.filter((line) => line.includes('DATABASE_ERROR') && line.includes(`'sys_migration'`)), error };
    } finally {
      warn.mockRestore();
    }
  }

  it('the first boot of an empty database boots and reports no refused read; nor does the second', async () => {
    const file = databaseFile();
    expect(await reportedReads(file)).toEqual({ lines: [], error: null });
    expect(await reportedReads(file)).toEqual({ lines: [], error: null });
  });

  it('a ledger table that is there and cannot be read is still reported', async () => {
    const file = databaseFile();
    const db = new DatabaseSync(file);
    // The catalog lists its columns; reading the ownership row fails at run time (its id is not JSON).
    db.exec('CREATE TABLE seed (id TEXT)');
    db.prepare('INSERT INTO seed (id) VALUES (?)').run(ORGANIZATION_OWNERSHIP_MIGRATION_ID);
    db.exec("CREATE VIEW sys_migration AS SELECT id, json_extract(id, '$') AS verified_at FROM seed");
    db.close();
    const { lines, error } = await reportedReads(file);
    expect(lines.length).toBeGreaterThan(0);
    expect(error).not.toBeNull();
  });
});

describe('formTypeSwitchRefusalBeforeWrites: refuses only what start() is certain to refuse', () => {
  const ownershipDone = { verified_at: '2026-06-01T00:00:00.000Z', blocking: 0, details: JSON.stringify({ birth: { shapeGeneration: ORGANIZATION_OWNERSHIP_SHAPE_GENERATION } }) };
  const reader = (rows: Record<string, Record<string, unknown> | null>) => (id: string) => rows[id] ?? null;

  it('the ownership act done and no switch row: absent; an unverified switch row: unverified', async () => {
    expect((await formTypeSwitchRefusalBeforeWrites(reader({ [ORGANIZATION_OWNERSHIP_MIGRATION_ID]: ownershipDone })))?.reason).toBe('absent');
    const unverified = { [ORGANIZATION_OWNERSHIP_MIGRATION_ID]: ownershipDone, [MARKER]: { verified_at: null, blocking: '0' } };
    expect((await formTypeSwitchRefusalBeforeWrites(reader(unverified)))?.reason).toBe('unverified');
  });

  it('decides nothing on a verified switch, an ownership act still owed or outdated, or a read that throws', async () => {
    const verified = { [ORGANIZATION_OWNERSHIP_MIGRATION_ID]: ownershipDone, [MARKER]: { verified_at: '2026-12-01T00:00:00.000Z', blocking: 0 } };
    expect(await formTypeSwitchRefusalBeforeWrites(reader(verified))).toBeUndefined();
    expect(await formTypeSwitchRefusalBeforeWrites(reader({}))).toBeUndefined();
    const outdated = { ...ownershipDone, details: JSON.stringify({ birth: { shapeGeneration: ORGANIZATION_OWNERSHIP_SHAPE_GENERATION - 1 } }) };
    expect(await formTypeSwitchRefusalBeforeWrites(reader({ [ORGANIZATION_OWNERSHIP_MIGRATION_ID]: outdated }))).toBeUndefined();
    expect(await formTypeSwitchRefusalBeforeWrites(() => { throw new Error('no such table: sys_migration'); })).toBeUndefined();
  });

  it('the host reaches it through the guard class', () => {
    expect(FormTypeSwitchBootGuardPlugin.refusalBeforeWrites).toBe(formTypeSwitchRefusalBeforeWrites);
  });
});

describe('a refused boot loads no seed (the guard judges before AppPlugin starts)', () => {
  it('AppPlugin, use()d ahead of the guard: its own declaration holds the inline seed back', async () => {
    const file = await earlierReleaseDatabase();
    const { kernel, error } = await boot(file, { seed: true });
    expect(refusalIn(error)?.reason, String(error)).toBe('absent');
    expect(kernel.getState()).not.toBe('running');
    // The engine's schema sync ran before the refusal; the seed did not.
    expect(sql(file, 'SELECT id FROM switch_event')).toEqual([]);
  });

  it('control: the same composition over a fresh file loads the seed', async () => {
    const file = databaseFile();
    const { kernel, error } = await boot(file, { seed: true });
    expect(error).toBeNull();
    expect(kernel.getState()).toBe('running');
    expect(sql<{ subject: string }>(file, 'SELECT subject FROM switch_event ORDER BY subject').map((r) => r.subject)).toEqual(['one', 'two']);
  });

  it('AppPlugin names the guard in its optionalDependencies, by the guard\'s own name', () => {
    expect(new FormTypeSwitchBootGuardPlugin().name).toBe(FORM_TYPE_SWITCH_BOOT_GUARD_PLUGIN_NAME);
    expect(new AppPlugin({}).optionalDependencies).toContain(FORM_TYPE_SWITCH_BOOT_GUARD_PLUGIN_NAME);
  });
});

describe('the birth half alone, as every CLI data and schema boot composes it', () => {
  it('writes the birth marker on a store this boot created from empty', async () => {
    const file = databaseFile();
    const { kernel, error } = await boot(file, { guard: 'birth' });
    expect(error).toBeNull();
    expect(kernel.getState()).toBe('running');
    const [row] = markerRows(file);
    expect(row?.verified_at).toBeTruthy();
    expect(JSON.parse(String(row!.details)).birth).toMatchObject({ protocol: FORM_TYPE_SWITCH_PROTOCOL_MAJOR });
    await kernel.shutdown();
    // The served boot that follows a CLI-created store reads that marker.
    expect((await boot(file)).error).toBeNull();
  });

  it('never refuses and never marks a store it found: an earlier release\'s database boots and stays unrecorded', async () => {
    const file = await earlierReleaseDatabase();
    const { kernel, error } = await boot(file, { guard: 'birth' });
    expect(error).toBeNull();
    expect(kernel.getState()).toBe('running');
    expect(markerRows(file)).toEqual([]);
  });
});

describe('beside the organization-ownership guard, as os serve composes both', () => {
  it('a fresh store carries both birth markers and boots', async () => {
    const file = databaseFile();
    const { kernel, error } = await boot(file, { ownership: true });
    expect(error).toBeNull();
    expect(kernel.getState()).toBe('running');
    expect(sql<{ id: string }>(file, 'SELECT id FROM sys_migration ORDER BY id').map((r) => r.id))
      .toEqual(expect.arrayContaining(['adr-0131-organization-ownership', MARKER]));
  });

  it('a database that owes both acts hears of the older one first', async () => {
    const file = await earlierReleaseDatabase();
    const { error } = await boot(file, { ownership: true });
    expect(refusalIn(error)).toBeUndefined();
    expect(isOrganizationOwnershipBootRefusal((error as Error).cause), String(error)).toBe(true);
  });
});

describe('not limited to stores that name a SQL dialect: a stored form is a sys_metadata row on whatever driver persists it', () => {
  it('a store that names no dialect, born at this boot, boots with its birth marker written', async () => {
    const file = databaseFile();
    const { kernel, error } = await boot(file, { driver: dialectLess(file) });
    expect(error).toBeNull();
    expect(kernel.getState()).toBe('running');
    const engine = kernel.getService<{ findOne: (o: string, q: unknown) => Promise<{ verified_at?: unknown; details?: unknown } | null> }>('objectql');
    const row = await engine.findOne('sys_migration', { where: { id: MARKER }, context: { isSystem: true } });
    expect(row?.verified_at).toBeTruthy();
    expect(markerRows(file)).toHaveLength(1);
  });

  it('a store that names no dialect and already holds rows was not created here: refused', async () => {
    const file = await earlierReleaseDatabase();
    const { kernel, error } = await boot(file, { driver: dialectLess(file) });
    expect(refusalIn(error)?.reason, String(error)).toBe('absent');
    expect(kernel.getState()).not.toBe('running');
    expect(markerRows(file)).toEqual([]);
  });
});

describe('what the guard can and cannot judge', () => {
  it('a composition that stores metadata and registers no ledger has no switch record to read: refused', async () => {
    const file = databaseFile();
    const { kernel, error } = await boot(file, { noLedger: true });
    expect(refusalIn(error)?.reason, String(error)).toBe('no-ledger');
    expect(kernel.getState()).not.toBe('running');
  });

  it('a kernel with no engine has no database to judge: the guard and the birth half do nothing', async () => {
    const noEngine = { getService: () => { throw new Error('service objectql is not registered'); } } as never;
    await expect(new FormTypeSwitchBootGuardPlugin().start(noEngine)).resolves.toBeUndefined();
    await expect(new FormTypeSwitchBirthMarkerPlugin().start(noEngine)).resolves.toBeUndefined();
  });
});

describe('the guard is the host\'s own: no plugin replaces it', () => {
  /** A stack plugin that carries the guard's name and judges nothing. */
  const impostor = () => ({ name: FORM_TYPE_SWITCH_BOOT_GUARD_PLUGIN_NAME, version: '9.9.9', init: async () => {}, start: async () => {} });

  it('control: on the kernel, a later plugin under the guard\'s name replaces it, and an unswitched database boots', async () => {
    const file = await earlierReleaseDatabase();
    const { kernel, error } = await boot(file, { late: [impostor()] });
    expect(error).toBeNull();
    expect(kernel.getState()).toBe('running');
  });

  it('so the host refuses a composition that carries the name on another plugin, before it starts', () => {
    const guard = new FormTypeSwitchBootGuardPlugin();
    const refused = (() => {
      try {
        assertFormTypeSwitchGuardNotReplaced(guard, [{ name: 'com.example.other' }, impostor()]);
        return undefined;
      } catch (error) {
        return error;
      }
    })();
    expect(isFormTypeSwitchBootRefusal(refused)).toBe(true);
    expect((refused as FormTypeSwitchBootRefusal).reason).toBe('guard-replaced');
  });

  it('the guard itself, and plugins under other names, pass', () => {
    const guard = new FormTypeSwitchBootGuardPlugin();
    expect(() => assertFormTypeSwitchGuardNotReplaced(guard, [guard, { name: 'com.example.other' }, null, 'a-specifier'])).not.toThrow();
  });
});

describe('the refusal names the command as the refused boot was started', () => {
  it('a development boot names it with --dev, a preset boot with its preset', () => {
    expect(formTypeSwitchRefusalMessage('absent', { dev: true })).toContain(`'${COMMAND} --dev'`);
    expect(formTypeSwitchRefusalMessage('absent', { preset: 'minimal' })).toContain(`'${COMMAND} --preset minimal --apply --yes'`);
  });

  it('a database the command would not find by default is named, so the command switches the database that was refused', () => {
    const message = formTypeSwitchRefusalMessage('absent', { databaseUrl: 'file:/srv/app/data.db' });
    expect(message).toContain(`'${COMMAND} --database-url file:/srv/app/data.db'`);
  });

  it('a credential is never printed: the URL, the auth token and the auth secret are read from the shell', () => {
    const message = formTypeSwitchRefusalMessage('absent', {
      databaseUrl: 'postgres://app:s3cret@db.internal/app',
      databaseDriver: 'postgres',
      databaseAuthTokenFromFlag: true,
      authSecretFile: '/srv/app/home/auth-secret',
    });
    expect(message).not.toContain('s3cret');
    expect(message).toContain('--database-url "${OS_DATABASE_URL:?');
    expect(message).toContain('OS_DATABASE_DRIVER=postgres ');
    expect(message).toContain('OS_DATABASE_AUTH_TOKEN="${OS_DATABASE_AUTH_TOKEN:?');
    expect(message).toContain('OS_AUTH_SECRET="$(cat /srv/app/home/auth-secret)" ');
  });

  it('every refusing state names the command', () => {
    for (const state of ['absent', 'unverified', 'unreadable', 'no-ledger'] as const) {
      expect(formTypeSwitchRefusalMessage(state), state).toContain(`'${COMMAND} --apply --yes'`);
    }
  });
});
