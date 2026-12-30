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
 * `bootSchemaStack` is stubbed.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';

const boot = vi.hoisted(() => vi.fn(async (_opts: Record<string, unknown>): Promise<unknown> => {
  throw new Error('the database was opened');
}));
vi.mock('../../utils/schema-migrate.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/schema-migrate.js')>()),
  bootSchemaStack: boot,
}));
vi.mock('../../utils/migrate-occupancy-gate.js', () => ({
  OCCUPANCY_HINT: 'occupancy hint',
  probeMigrationTarget: vi.fn(async () => ({ status: 'not_applicable' })),
}));

type OwningCompaniesCommand = (typeof import('./owning-companies.js'))['default'];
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
async function run(argv: string[]): Promise<{ payload: Record<string, unknown> | null; printed: string }> {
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
    await MigrateOwningCompanies.run(argv, { root: CLI_ROOT });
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
    }) },
    composition: { plugins: [], hostConfigPath: null as string | null, hostConfigLoaded: false, hostConfigError: null, notes: [], installedPackages: { reading: { ledger: '/ledger', read: [], notRead: [] } } },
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
