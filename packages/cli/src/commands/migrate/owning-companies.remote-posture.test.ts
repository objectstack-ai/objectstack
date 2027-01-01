// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47248] `os migrate owning-companies` on a primary whose transport cannot
 * hold schema DDL back (the Turso REMOTE transport), pinned without a database.
 * CI has no `sqld`, so the end-to-end run
 * (`owning-companies.remote-face.integration.test.ts`) skips there. These hold
 * the two halves that decide it:
 *
 *  1. **The posture.** The dry run and `--apply` boot alike: `rewritingBoot`
 *     asks for `deferredDdlUnsupported: 'skip-schema-sync'` in both modes. With
 *     it on `--apply` alone, the dry run was refused at its boot and `--apply`
 *     wrote what nobody could preview.
 *  2. **The note.** Such a boot created and looked for no table or column, and
 *     both faces of both modes say so, the run that ends with an error included.
 *
 * [#46134] The last block holds the note to every command that boots through
 * `rewritingBoot`, and to each `--json` document it writes after that boot.
 *
 * `bootSchemaStack` is stubbed.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Command } from '@oclif/core';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';

const NO_COMPOSITION = vi.hoisted(() => ({
  plugins: [], hostConfigPath: null as string | null, hostConfigLoaded: false, hostConfigError: null, notes: [],
  installedPackages: { reading: { ledger: '/ledger', read: [], notRead: [] } },
}));
const boot = vi.hoisted(() => vi.fn(async (_opts: Record<string, unknown>): Promise<unknown> => {
  throw new Error('the database was opened');
}));
vi.mock('../../utils/schema-migrate.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/schema-migrate.js')>()),
  bootSchemaStack: boot,
  compositionBeforeWriting: async () => NO_COMPOSITION,
}));
vi.mock('../../utils/migrate-occupancy-gate.js', () => ({
  OCCUPANCY_HINT: 'occupancy hint',
  probeMigrationTarget: vi.fn(async () => ({ status: 'not_applicable' })),
}));
/** A sealed object makes the command end its process: not this one. */
vi.mock('../../utils/one-shot-exit.js', () => ({ exitOneShotCommand: vi.fn(async () => {}) }));

type OwningCompaniesCommand = (typeof import('./owning-companies.js'))['default'];
type CommandClass = { run(argv: string[], opts: { root: string }): Promise<unknown> } & typeof Command;
let MigrateOwningCompanies: OwningCompaniesCommand;
let reading: typeof import('../../utils/installed-packages-reading.js');

const CASE_TIMEOUT_MS = 60_000;
const CLI_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const MODES: Array<[string, string[]]> = [['the dry run', []], ['--apply', ['--apply', '--yes']]];
/** The plugins `os plugin install` installed are read from the operator's home: none here. */
const savedHome = process.env.OS_HOME;
process.env.OS_HOME = fileURLToPath(new URL('./os47248-no-home', import.meta.url));
afterAll(() => {
  if (savedHome === undefined) delete process.env.OS_HOME;
  else process.env.OS_HOME = savedHome;
});
const POSTURE = { deferSchemaDdl: true, deferredDdlUnsupported: 'skip-schema-sync' };
const COMPANY_SOURCES = ['sys_organization', 'sys_user', 'sys_business_unit'];

beforeAll(async () => {
  ({ default: MigrateOwningCompanies } = await import('./owning-companies.js'));
  reading = await import('../../utils/installed-packages-reading.js');
}, CASE_TIMEOUT_MS);

afterEach(() => {
  boot.mockReset();
  boot.mockImplementation(async () => {
    throw new Error('the database was opened');
  });
});

/** The real command: its stdout under `--json`, and what the human face printed. */
async function run(argv: string[], command: CommandClass = MigrateOwningCompanies as CommandClass): Promise<{ payload: Record<string, unknown> | null; printed: string }> {
  const chunks: string[] = [];
  const swallow = (into?: string[]) => ((chunk: unknown, ...rest: unknown[]) => {
    into?.push(String(chunk));
    const cb = rest.find((a) => typeof a === 'function') as (() => void) | undefined;
    if (cb) cb();
    return true;
  }) as typeof process.stdout.write;
  vi.spyOn(process.stdout, 'write').mockImplementation(swallow(chunks));
  vi.spyOn(process.stderr, 'write').mockImplementation(swallow());
  const said: string[] = [];
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => { said.push(parts.map(String).join(' ')); });
  }
  const savedExit = process.exitCode;
  try {
    await command.run(argv, { root: CLI_ROOT });
  } catch (error) {
    if ((error as { oclif?: unknown }).oclif === undefined) throw error;
  } finally {
    process.exitCode = savedExit;
    vi.restoreAllMocks();
  }
  return { payload: argv.includes('--json') ? JSON.parse(chunks.join('').trim()) as Record<string, unknown> : null, printed: said.join('\n') };
}

/** A booted stack over an empty database. With `refusal`, its walk ends with that error, as one over a missing column does. */
function stackWith(schemaSync: 'skipped' | 'deferred', { refusal, objects = [...COMPANY_SOURCES, 'os47248_order'] }: { refusal?: string; objects?: string[] } = {}) {
  const schema = (name: string) => ({ name, fields: { owning_company_id: { type: 'text' }, owner_id: { type: 'text' } } });
  return {
    schemaSync,
    driver: { config: { client: 'better-sqlite3' } },
    drivers: [],
    dbLabel: 'libsql://tenant.example.turso.io',
    pendingSchemaWork: [],
    tableAbsent: () => false,
    kernel: { getService: () => ({
      getConfigs: () => {
        if (refusal !== undefined) throw new Error(refusal);
        return Object.fromEntries(objects.map((name) => [name, schema(name)]));
      },
      getObject: (name: string) => (objects.includes(name) ? schema(name) : undefined),
      find: async () => [],
      update: async (data: Record<string, unknown>, options?: Record<string, unknown>) => {
        assertEngineUpdateDispatch(data, options);
        return {};
      },
      insert: async () => ({}),
      getOwnedSummaryDescriptors: () => [],
      computeStoredExpressionsOver: async () => [],
    }) },
    composition: { ...NO_COMPOSITION },
    flushSchemaDdl: async () => [],
    shutdown: async () => {},
  };
}

describe('the dry run and --apply boot with one posture', () => {
  it('rewritingBoot asks to skip the schema sync in both modes, and only the dry run is read-only', () => {
    expect(reading.rewritingBoot(true)).toEqual(POSTURE);
    expect(reading.rewritingBoot(false)).toEqual({ ...POSTURE, readOnlyProbe: true });
  });

  it.each(MODES)('%s of owning-companies boots with it', async (_mode, argv) => {
    await run(['--json', ...argv]);
    expect(boot).toHaveBeenCalledTimes(1);
    expect(boot.mock.calls[0]![0]).toMatchObject(argv.includes('--apply') ? POSTURE : { ...POSTURE, readOnlyProbe: true });
  }, CASE_TIMEOUT_MS);
});

describe('a run whose boot skipped the schema sync says so', () => {
  it.each(MODES)('%s that returns: in both faces', async (_mode, argv) => {
    boot.mockImplementation(async () => stackWith('skipped'));
    const { payload } = await run(['--json', ...argv]);
    expect(payload).toMatchObject({ report: { empty: 0 }, schemaSync: 'skipped' });
    const { printed } = await run(argv);
    expect(printed).toContain(reading.REWRITE_SKIPPED_SCHEMA_SYNC_NOTE);
  }, CASE_TIMEOUT_MS);

  it.each(MODES)('%s that ends with an error: in both faces', async (_mode, argv) => {
    const refusal = 'no such column: owning_company_id';
    boot.mockImplementation(async () => stackWith('skipped', { refusal }));
    const { payload } = await run(['--json', ...argv]);
    expect(payload).toMatchObject({ error: refusal, schemaSync: 'skipped' });
    const { printed } = await run(argv);
    expect(printed).toContain(reading.REWRITE_SKIPPED_SCHEMA_SYNC_NOTE);
  }, CASE_TIMEOUT_MS);

  it.each(MODES)('%s over a composition without business units: in its document', async (_mode, argv) => {
    boot.mockImplementation(async () => stackWith('skipped', { objects: ['os47248_order'] }));
    const { payload } = await run(['--json', ...argv]);
    expect(payload).toMatchObject({ error: 'business_units_not_composed', schemaSync: 'skipped' });
  }, CASE_TIMEOUT_MS);

  it.each(MODES)('%s that is refused over a host config that does not load: in its document', async (_mode, argv) => {
    const stack = stackWith('skipped');
    stack.composition.hostConfigPath = '/project/objectstack.config.ts';
    boot.mockImplementation(async () => stack);
    const { payload } = await run(['--json', ...argv]);
    expect(payload).toMatchObject({ error: 'host_config_unloadable', schemaSync: 'skipped' });
  }, CASE_TIMEOUT_MS);

  it.each(MODES)('control: %s on a boot that held its DDL back says nothing of it', async (_mode, argv) => {
    boot.mockImplementation(async () => stackWith('deferred'));
    const { payload } = await run(['--json', ...argv]);
    expect(payload).toMatchObject({ report: { empty: 0 } });
    expect(payload).not.toHaveProperty('schemaSync');
    const { printed } = await run(argv);
    expect(printed).not.toContain('Schema sync was SKIPPED');
  }, CASE_TIMEOUT_MS);
});

/** [#46134] The commands that used to say nothing. */
const ALSO_BOOTED_SO = ['blank-multi-values', 'blank-single-values', 'files-to-references', 'option-codes', 'stored-expressions',
  'summary-nulls', 'text-scalars', 'value-shapes'];
const OBJECTS = ['sys_file', 'os46134_order'];
const commandOf = async (name: string): Promise<CommandClass> => ((await import(`./${name}.ts`)) as { default: CommandClass }).default;

describe.each(ALSO_BOOTED_SO)('%s, whose boot skipped the schema sync, says so', (name) => {
  let command: CommandClass;
  beforeAll(async () => { command = await commandOf(name); }, CASE_TIMEOUT_MS);

  it.each(MODES)('%s that returns: in both faces', async (_mode, argv) => {
    boot.mockImplementation(async () => stackWith('skipped', { objects: OBJECTS }));
    const { payload } = await run(['--json', ...argv], command);
    expect(payload).toMatchObject({ apply: argv.includes('--apply'), schemaSync: 'skipped' });
    expect((await run(argv, command)).printed).toContain(reading.REWRITE_SKIPPED_SCHEMA_SYNC_NOTE);
  }, CASE_TIMEOUT_MS);

  it.each(MODES)('%s that ends with an error: in both faces', async (_mode, argv) => {
    const refusal = 'no such column: status';
    boot.mockImplementation(async () => stackWith('skipped', { objects: OBJECTS, refusal }));
    const { payload } = await run(['--json', ...argv], command);
    expect(payload).toMatchObject({ error: refusal, schemaSync: 'skipped' });
    expect((await run(argv, command)).printed).toContain(reading.REWRITE_SKIPPED_SCHEMA_SYNC_NOTE);
  }, CASE_TIMEOUT_MS);

  it.each(MODES)('control: %s on a boot that held its DDL back says nothing of it', async (_mode, argv) => {
    boot.mockImplementation(async () => stackWith('deferred', { objects: OBJECTS }));
    const { payload } = await run(['--json', ...argv], command);
    expect(payload).toMatchObject({ apply: argv.includes('--apply') });
    expect(payload).not.toHaveProperty('schemaSync');
    expect((await run(argv, command)).printed).not.toContain('Schema sync was SKIPPED');
  }, CASE_TIMEOUT_MS);
});

it.each(['files-to-references', 'value-shapes'])('%s --apply, refused over what its boot read: in both faces', async (name) => {
  const command = await commandOf(name);
  const stack = stackWith('skipped', { objects: OBJECTS });
  stack.composition.hostConfigPath = '/project/objectstack.config.ts';
  boot.mockImplementation(async () => stack);
  const { payload } = await run(['--json', '--apply', '--yes'], command);
  expect(payload).toMatchObject({ error: 'host_config_unloadable', schemaSync: 'skipped' });
  expect((await run(['--apply', '--yes'], command)).printed).toContain(reading.REWRITE_SKIPPED_SCHEMA_SYNC_NOTE);
}, CASE_TIMEOUT_MS);

it.each(['files-to-references', 'value-shapes'])('%s --apply, refused over an app its boot could not read, says that the boot may have created tables only where it may', async (name) => {
  const command = await commandOf(name);
  const notRead = [{ id: 'app.os46134', version: '1.0.0', file: '/ledger/app.os46134.json', reason: 'unreadable_file', message: 'not JSON' }];
  // A skipped sync is the primary's: work that a declared datasource beside it held back was run.
  const beside = [{ kind: 'create_table', table: 'os46134_beside' }];
  for (const [schemaSync, pendingSchemaWork, mayHave] of [['skipped', [], false], ['skipped', beside, true], ['deferred', [], true]] as const) {
    const stack = { ...stackWith(schemaSync, { objects: OBJECTS }), pendingSchemaWork };
    boot.mockImplementation(async () => ({ ...stack, composition: { ...NO_COMPOSITION, installedPackages: { reading: { ledger: '/ledger', read: [], notRead } } } }));
    const { payload } = await run(['--json', '--apply', '--yes'], command);
    expect(payload).toMatchObject({ error: 'installed_packages_not_read' });
    expect(String(payload!.message).includes('may have created missing tables and columns')).toBe(mayHave);
    expect((await run(['--apply', '--yes'], command)).printed.includes('may have created missing tables and columns')).toBe(mayHave);
  }
}, CASE_TIMEOUT_MS);

it('--apply over a sealed object: the note leaves room for the tables that run brings up to date, which its own note then names', async () => {
  const command = await commandOf('blank-single-values');
  const stack = stackWith('skipped', { objects: ['os46134_log'] });
  const sealed = { name: 'os46134_log', lifecycle: { seal: {} }, fields: { status: { type: 'select' } } };
  const engine = { ...stack.kernel.getService(), getConfigs: () => ({ os46134_log: sealed }), getObject: () => sealed,
    find: async () => [{ id: 'r1', status: '' }] };
  stack.kernel.getService = () => engine as unknown as ReturnType<typeof stack.kernel.getService>;
  boot.mockImplementation(async () => stack);
  const argv = ['--apply', '--yes', '--sealer-stopped'];
  const { payload } = await run(['--json', ...argv], command);
  // Two boots: the command's own, and the one of the sealed object, which ends here because this stack holds no ledger.
  expect(boot).toHaveBeenCalledTimes(2);
  expect(payload).toMatchObject({ error: expect.any(String), schemaSync: 'skipped' });
  const { printed } = await run(argv, command);
  const own = printed.indexOf(reading.REWRITE_SKIPPED_SCHEMA_SYNC_NOTE);
  const ofTheSealedRun = printed.indexOf('this run brings the tables of os46134_log and of the amendments up to date before its first rewrite');
  expect(own).toBeGreaterThan(-1);
  expect(ofTheSealedRun).toBeGreaterThan(own);
  expect(reading.REWRITE_SKIPPED_SCHEMA_SYNC_NOTE).toContain('Only an --apply that rewrites rows of a sealed object first brings the table of that object and the one of the amendments up to date');
}, CASE_TIMEOUT_MS);

describe('every command that boots through rewritingBoot', () => {
  const HERE = fileURLToPath(new URL('.', import.meta.url));
  /** From the boot on: what comes before it has no stack to speak of. */
  const fromTheBoot = readdirSync(HERE, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .map((file) => [file, readFileSync(`${HERE}${file}`, 'utf8').split('...rewritingBoot(')] as const)
    .filter(([, parts]) => parts.length > 1)
    .map(([file, parts]) => [file, parts.slice(1).join('')] as const);

  it('is found by this reading', () => {
    expect(fromTheBoot.map(([file]) => file)).toEqual(expect.arrayContaining(['owning-companies.ts', ...ALSO_BOOTED_SO.map((name) => `${name}.ts`)]));
  });

  it.each(fromTheBoot)('%s prints the note, and each --json document but that of a failed boot carries the field', (_file, source) => {
    expect(source).toContain("if (!flags.json && stack.schemaSync === 'skipped') printWarning(REWRITE_SKIPPED_SCHEMA_SYNC_NOTE);");
    const documents = source.split('emitJson(').slice(1).map((rest) => rest.slice(0, rest.search(/\);/)));
    const silent = documents.filter((document) => !/\.\.\.(skippedSchemaSyncField\(|skippedSync\b)/.test(document));
    expect(documents.length).toBeGreaterThan(2);
    expect(silent).toEqual(['{ error: error.message, ...errorCodeFields(error) }, 0, { compact: true }']);
  });
});
