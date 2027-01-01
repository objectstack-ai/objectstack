// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47324] The boot of a command whose dry run counts what its write mode then
 * writes, on a database whose transport cannot hold schema DDL back (the Turso
 * REMOTE transport). CI has no `sqld`, so the end-to-end run
 * (`../commands/migrate/previewed-commands.remote-face.integration.test.ts`)
 * skips there. Held here, without a remote database:
 *
 *  1. **The posture.** Every command of the list asks for it in both modes. With
 *     it in the write mode alone the dry run was refused and the write ran unseen.
 *     A write mode still asks for no deferral: on any other database it boots plain.
 *  2. **The measurement**, over a real SQLite catalog.
 *  3. **The missing column**: a dry run reads it as the write mode will find it.
 *  4. **What is created**: everything measured missing, and nothing else.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import type { PendingSchemaWork } from '@objectstack/driver-sql';
import {
  journalRefusal, measureUnsyncedSchemaWork, missingSchemaNote, previewedBoot, readMissingColumnsAsAdded, settleMissingSchema,
  syncUnsyncedObjects, type UnsyncedDriver,
} from './previewed-boot.js';

// Paid at module load, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-audit';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/runtime';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/service-storage';
import '@objectstack/spec/system';

const boot = vi.hoisted(() => vi.fn(async (_opts: Record<string, unknown>): Promise<unknown> => {
  throw new Error('the database was opened');
}));
vi.mock('./schema-migrate.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./schema-migrate.js')>()),
  bootSchemaStack: boot,
  // `packageless-overlays --apply` asks this first: which packages are composed, on a boot of its own.
  compositionBeforeWriting: vi.fn(async () => ({ notes: [], installedPackages: { ledger: '', read: [], notRead: [] } })),
}));
vi.mock('./migrate-occupancy-gate.js', () => ({
  OCCUPANCY_HINT: 'occupancy hint',
  probeMigrationTarget: vi.fn(async () => ({ status: 'not_applicable' })),
}));
/** A command may end its process: not this one. */
vi.mock('./one-shot-exit.js', () => ({ exitOneShotCommand: vi.fn(async () => {}) }));

const CLI_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CASE_TIMEOUT_MS = 60_000;
const ENV = { OS_HOME: fileURLToPath(new URL('./os47324-no-home', import.meta.url)), OS_SECRET_KEY: '4732'.repeat(16) };
const savedEnv: Record<string, string | undefined> = {};

/** Command module, its dry run's argv, and what its write mode adds. */
const COMMANDS: Array<[name: string, dry: string[], write: string[] | null]> = [
  ...['activity-changed-fields', 'comment-parent-pair', 'comment-participants', 'comment-reactions', 'packageless-overlays',
    'recorded-by', 'security-catalog-overlays', 'multi-value-columns',
  ].map((name): [string, string[], string[]] => [`migrate/${name}`, [], ['--apply', '--yes']]),
  ['migrate/meta', ['--stored'], ['--apply', '--yes']],
  ['migrate/protocol', ['--to', '19'], ['--apply', '--yes']],
  ['migrate/list-preferences', [], ['--apply', '--yes', '--export', '/nonexistent/os47324.json']],
  ['migrate/resume', [], ['--run', 'r1', '--yes']],
  ['db/orphans', [], ['--delete', '--yes', '--export', '/nonexistent/os47324.json']],
  ['secret/orphans', ['--no-declared-datasources'], ['--delete', '--yes', '--export', '/nonexistent/os47324.json']],
  ['secret/rewrap', ['--no-declared-datasources'], ['--apply', '--yes']],
  ['migrate/stored-forms', [], null],
  ['migrate/record-depth', [], null],
  ['migrate/stored-references/index', [], null],
  ['migrate/duplicates', [], null],
  ['migrate/account-issuer', [], null],
  ['migrate/unmapped-columns', ['--object', 'sys_comment'], null],
  ['storage/orphans', [], null],
  ['plugin/trust/list', [], null],
];
type CommandClass = { run(argv: string[], opts: { root: string }): Promise<unknown> };
const load = async (name: string): Promise<CommandClass> =>
  ((await import(new URL(`../commands/${name}.ts`, import.meta.url).href)) as { default: CommandClass }).default;

beforeAll(async () => {
  for (const [key, value] of Object.entries(ENV)) { savedEnv[key] = process.env[key]; process.env[key] = value; }
  for (const [name] of COMMANDS) await load(name);
}, CASE_TIMEOUT_MS * 2);

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

afterEach(() => { boot.mockClear(); });

/** Runs the real command up to its boot, which throws, and answers what the boot was asked for. */
async function askedOf(name: string, argv: string[]): Promise<Record<string, unknown>> {
  const command = await load(name);
  const exitCode = process.exitCode;
  const silence = ((...args: unknown[]) => { (args.find((a) => typeof a === 'function') as (() => void) | undefined)?.(); return true; }) as never;
  const spies = [
    vi.spyOn(process.stdout, 'write').mockImplementation(silence), vi.spyOn(process.stderr, 'write').mockImplementation(silence),
    ...(['log', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {})),
  ];
  try {
    await command.run([...argv, '--database-url', 'libsql://127.0.0.1:1?tls=0'], { root: CLI_ROOT }).catch(() => {});
  } finally {
    for (const spy of spies) spy.mockRestore();
    process.exitCode = exitCode;
  }
  expect(boot, `${name} ${argv.join(' ')} opened no database`).toHaveBeenCalled();
  return boot.mock.calls.at(-1)![0];
}

describe('the posture of every command of the list', () => {
  it.each(COMMANDS)('%s: a dry run is measured, and read-only', async (name, dry) => {
    expect(await askedOf(name, dry)).toMatchObject({ deferredDdlUnsupported: 'skip-and-measure', deferSchemaDdl: true, readOnlyProbe: true });
  }, CASE_TIMEOUT_MS);

  it.each(COMMANDS.filter((c) => c[2] !== null))('%s: the write mode asks for the same, and may write', async (name, dry, write) => {
    const asked = await askedOf(name, [...dry, ...write!]);
    expect(asked).toMatchObject({ deferredDdlUnsupported: 'skip-and-measure' });
    expect(asked.readOnlyProbe).toBeUndefined();
    // These two run no schema change before their verdict, on any database.
    const holdsBack = name === 'migrate/protocol' || name === 'migrate/multi-value-columns';
    expect(asked.deferSchemaDdl).toBe(holdsBack ? true : undefined);
  }, CASE_TIMEOUT_MS);

  it('the write mode of the shared boot asks for no deferral', () => {
    expect(previewedBoot(true)).toEqual({ deferredDdlUnsupported: 'skip-and-measure' });
  });
});

const text = { type: 'text' };
const DECLARED = new Map<string, Record<string, unknown>>([
  ['pb_here', { title: text, phone: text, total: { type: 'formula' }, kind: { type: 'text', defaultValue: 'plain' }, seen: { type: 'datetime', defaultValue: 'NOW()' } }],
  ['pb_gone', { body: text, sum: { type: 'formula' } }],
  ['pb_view', { body: text }],
  ['pb_whole', { title: text }],
]);

/** A driver over an in-memory SQLite catalog, which lacks a part of {@link DECLARED}. */
function catalog(ddl: string): UnsyncedDriver {
  const db = new Database(':memory:');
  db.exec(ddl);
  return { managedObjectFields: DECLARED, execute: async (sql, args = []) => db.prepare(sql).all(...args) };
}
const PARTIAL = 'CREATE TABLE pb_here (id TEXT, title TEXT); CREATE TABLE pb_whole (id TEXT, title TEXT); CREATE TABLE other (x TEXT);'
  + 'CREATE VIEW pb_view AS SELECT id FROM pb_here;';
const MISSING: PendingSchemaWork[] = [
  { table: 'pb_here', kind: 'add_columns', columns: ['phone', 'kind', 'seen'] },
  { table: 'pb_gone', kind: 'create_table', columns: ['body'] },
];

describe('what the database lacks', () => {
  it('lists each missing table and column, never a formula, a view or what is there', async () => {
    expect(await measureUnsyncedSchemaWork(catalog(PARTIAL))).toEqual({ work: MISSING, empty: false });
  });

  it('an empty database lacks all of it, and is empty', async () => {
    const found = await measureUnsyncedSchemaWork(catalog('CREATE TABLE other (x TEXT)'));
    expect(found.empty).toBe(true);
    expect(found.work.map((w) => `${w.kind} ${w.table}`)).toEqual([...DECLARED.keys()].map((table) => `create_table ${table}`));
  });

  it('without a driver nothing is measured', async () => {
    expect(await measureUnsyncedSchemaWork(null)).toEqual({ work: [], empty: false });
  });

  it('creates every object that lacks something, and syncs no other', async () => {
    const driver = {};
    const engine = {
      registry: { getAllObjects: () => [...DECLARED.keys(), 'pb_elsewhere'].map((name) => ({ name })) },
      getDriverForObject: (object: string) => (object === 'pb_elsewhere' ? {} : driver),
      syncObjectSchema: vi.fn(async (_object: string) => {}),
    };
    expect(await syncUnsyncedObjects(engine, driver, [...MISSING, { table: 'pb_elsewhere', kind: 'create_table', columns: [] }])).toEqual(MISSING);
    expect(engine.syncObjectSchema.mock.calls.map(([object]) => object)).toEqual(['pb_here', 'pb_gone']);
  });
});

describe('a dry run reads a missing column as the write mode will find it', () => {
  async function reading(rows: Array<Record<string, unknown>> = [{ id: 'r1', title: 'one' }]) {
    const asked = { find: vi.fn(async () => rows), findOne: vi.fn(async () => rows[0] ?? null), count: vi.fn(async () => rows.length) };
    const driver = { ...asked, managedObjectFields: DECLARED } as unknown as UnsyncedDriver & Record<'find' | 'findOne' | 'count', (o: string, q?: unknown) => Promise<unknown>>;
    await readMissingColumnsAsAdded(driver, MISSING);
    return { driver, asked };
  }

  it.each([
    ['a condition every row will meet is left out', { phone: { $null: true } }, undefined],
    ['beside another condition too', { $and: [{ phone: null }, { id: { $gt: 'a' } }] }, { $and: [{ id: { $gt: 'a' } }] }],
    ['a literal DEFAULT is what the rows will hold', { kind: 'plain', title: 'one' }, { title: 'one' }],
    ['one branch of an $or decides it', { $or: [{ phone: null }, { title: 'x' }] }, undefined],
    ['a branch that no row will meet is dropped', { $or: [{ phone: 'x' }, { title: 'x' }] }, { $or: [{ title: 'x' }] }],
    ['under a negation', { $not: { phone: 'x' } }, undefined],
    ['a negation of something else stays', { $not: { title: 'x' } }, { $not: { title: 'x' } }],
  ])('%s', async (_what, where, left) => {
    const { driver, asked } = await reading();
    await driver.find('pb_here', { where, fields: ['id', 'phone'], orderBy: [{ field: 'phone' }, { field: 'id' }] });
    expect(asked.find).toHaveBeenCalledWith('pb_here', { where: left, fields: ['id'], orderBy: [{ field: 'id' }] }, undefined);
  });

  it('answers the rows with the column, and asks nothing where no row can match', async () => {
    const { driver, asked } = await reading();
    expect(await driver.find('pb_here', {})).toEqual([{ id: 'r1', title: 'one', phone: null, kind: 'plain' }]);
    expect(await driver.findOne('pb_here', { where: { id: 'r1' } })).toMatchObject({ phone: null });
    expect(await driver.count('pb_here', { where: { phone: null } })).toBe(1);
    asked.find.mockClear();
    expect(await driver.find('pb_here', { where: { phone: 'x' } })).toEqual([]);
    expect(await driver.count('pb_here', { where: { $not: { phone: null } } })).toBe(0);
    expect(asked.find).not.toHaveBeenCalled();
  });

  it('a column filled with the time of the change, and every other table, are read as before', async () => {
    const { driver, asked } = await reading();
    await driver.find('pb_here', { where: { seen: null } });
    expect(asked.find).toHaveBeenLastCalledWith('pb_here', { where: { seen: null } }, undefined);
    const query = { where: { phone: 'x' } };
    await driver.find('pb_whole', query);
    expect(asked.find).toHaveBeenLastCalledWith('pb_whole', query, undefined);
  });
});

describe('after the boot', () => {
  const stackOf = (schemaSync: string, pendingSchemaWork = MISSING) => ({
    schemaSync, pendingSchemaWork, driver: null, flushSchemaDdl: vi.fn(async () => []), shutdown: vi.fn(async () => {}),
  });

  it('a dry run names what the write mode creates first, and creates nothing', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stack = stackOf('skipped');
    await settleMissingSchema(stack, { write: false, json: true, flag: '--delete' });
    expect(said.mock.calls[0]![0]).toMatch(/writes nothing\. --delete first creates .*pb_gone .*pb_here\.phone, pb_here\.kind, pb_here\.seen/);
    expect(stack.flushSchemaDdl).not.toHaveBeenCalled();
    said.mockRestore();
  });

  it('nothing missing, or a boot that held its sync back: nothing is said', () => {
    expect(missingSchemaNote(stackOf('skipped', []), '--apply')).toBeNull();
    expect(missingSchemaNote(stackOf('deferred'), '--apply')).toBeNull();
  });

  it('the write mode creates it, only where the boot skipped the sync, and shuts down when that fails', async () => {
    const skipped = stackOf('skipped');
    await settleMissingSchema(skipped, { write: true, json: true });
    expect(skipped.flushSchemaDdl).toHaveBeenCalledTimes(1);
    const plain = stackOf('performed');
    await settleMissingSchema(plain, { write: true, json: true });
    expect(plain.flushSchemaDdl).not.toHaveBeenCalled();
    const failing = { ...stackOf('skipped'), flushSchemaDdl: vi.fn(async () => { throw new Error('refused'); }) };
    await expect(settleMissingSchema(failing, { write: true, json: true })).rejects.toThrow('refused');
    expect(failing.shutdown).toHaveBeenCalledTimes(1);
  });

  it('a journaled conversion is refused, with what to do instead, only where sync was left out and the driver cannot roll back', async () => {
    expect(await journalRefusal({ schemaSync: 'performed' }, {}, '--apply', 'Do this.')).toBeNull();
    expect(await journalRefusal({ schemaSync: 'skipped' }, { transaction: async () => {} }, '--apply', 'Do this.')).toBeNull();
    expect(await journalRefusal({ schemaSync: 'skipped' }, {}, '--apply', 'Do this.')).toMatch(/^--apply is refused on this database: .* Do this\.$/);
  });
});
