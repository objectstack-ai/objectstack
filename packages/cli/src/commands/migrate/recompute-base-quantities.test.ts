// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate recompute-base-quantities` command shape (ADR-0158 L1, U7 R2).
 *
 * The recompute itself is proven in `@objectstack/objectql`'s
 * `base-quantity-recompute.test.ts` (in memory) and in
 * `packages/qa/dogfood/test/base-quantity-recompute.test.ts` (over a
 * database). Pinned here is what those cannot see: a dry run by default, the
 * flags as `recomputeBaseQuantities` gets them, the audit ledger in the boot,
 * exit 1 while a row is skipped or not looked at, and a refusal's code in the
 * `--json` envelope. The seams that would boot a database are replaced; the
 * command's own parse and control flow and the report's formatter are real.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import MigrateRecomputeBaseQuantities from './recompute-base-quantities.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import { probeMigrationTarget } from '../../utils/migrate-occupancy-gate.js';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
import { recomputeBaseQuantities, type BaseQuantityRecomputeReport } from '@objectstack/objectql';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
// Pay the first transform of the dist-resolved workspace deps the command's
// source reaches through dynamic `import()`s at MODULE LOAD, not inside a case.
import '@objectstack/service-datasource';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/platform-objects/plugin';
import '@objectstack/service-automation';
import '@objectstack/service-storage';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/metadata-protocol';
import '@objectstack/metadata';
import '@objectstack/plugin-hono-server';
import '@objectstack/service-settings';
import '@objectstack/cloud-connection';
import '@objectstack/spec/migrations';

vi.mock('../../utils/schema-migrate.js', () => ({ bootSchemaStack: vi.fn() }));
vi.mock('../../utils/migrate-occupancy-gate.js', () => ({ OCCUPANCY_HINT: 'occupancy hint', probeMigrationTarget: vi.fn() }));
vi.mock('../../utils/data-migration-plugins.js', () => ({ buildDataMigrationPlugins: vi.fn(async () => []) }));
vi.mock('@objectstack/objectql', async (importOriginal) => {
  const real = await importOriginal<typeof import('@objectstack/objectql')>();
  return { recomputeBaseQuantities: vi.fn(), formatBaseQuantityRecomputeReport: real.formatBaseQuantityRecomputeReport };
});

const CLI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** What the boot composed: no host config, and no install door to read installed apps through. */
const NO_COMPOSITION = { plugins: [], hostConfigPath: null, hostConfigLoaded: false, hostConfigError: null, notes: [] };
/** oclif builds its whole command table on the first `run()` in a process. */
const RUN_TIMEOUT = 60_000;

const engine = {
  getObject: () => ({ fields: {} }),
  find: async () => [],
  update: async (data: Record<string, unknown>, options?: Record<string, unknown>) => {
    assertEngineUpdateDispatch(data, options);
    return {};
  },
  insert: async () => ({}),
  homeAmountReadsFor: () => ({ organizationOf: () => undefined }),
  getConfigs: () => ({ stock_line: {}, sys_user: {} }),
};

const zero = {
  factor_missing: 0, factor_invalid: 0, unit_blank: 0, unit_unknown: 0, unit_retired: 0, unit_other_dimension: 0, unconvertible: 0,
};
const counts = { quantities: 2, unchanged: 1, changed: 1, neverConverted: 0, written: 0, skipped: zero };
const report = (over: Partial<BaseQuantityRecomputeReport> = {}): BaseQuantityRecomputeReport => ({
  object: 'stock_line', organizationId: null, applied: false, scannedRecords: 2, ...counts, skippedTotal: 0,
  fields: [{ field: 'quantity', unitField: 'unit_code', baseField: 'base_quantity', factorUsedField: 'base_factor' }],
  organizations: [{ organizationId: 'org_a', ...counts }],
  changes: [{ recordId: 's1', organizationId: 'org_a', field: 'quantity', from: { base: 1.5, factor: 0.5 }, to: { base: 1.65, factor: 0.55 } }],
  changesTruncated: false, skips: [], skipsTruncated: false, failures: [], truncated: false, audit: { written: false, reason: 'dry_run' },
  ...over,
});
const SKIPPED: Partial<BaseQuantityRecomputeReport> = {
  skippedTotal: 1,
  skipped: { ...zero, factor_missing: 1 },
  skips: [{ recordId: 's2', organizationId: 'org_a', field: 'quantity', reason: 'factor_missing', correct: 'units_per_pack', unit: 'XBX', baseUnit: 'H87' }],
};

let stdout: ReturnType<typeof vi.spyOn>;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.mocked(probeMigrationTarget).mockReset().mockResolvedValue({ status: 'free' } as any);
  vi.mocked(bootSchemaStack).mockReset().mockResolvedValue({
    kernel: { getService: () => engine }, dbLabel: 'test database', shutdown: vi.fn(async () => {}),
    composition: NO_COMPOSITION, flushSchemaDdl: vi.fn(async () => []),
  } as any);
  vi.mocked(buildDataMigrationPlugins).mockClear();
  vi.mocked(recomputeBaseQuantities).mockReset().mockResolvedValue(report());
  // `emitJson` awaits the write's drain callback, so the double invokes it.
  stdout = vi.spyOn(process.stdout, 'write').mockImplementation(((_chunk: unknown, enc?: unknown, cb?: unknown) => {
    const done = typeof enc === 'function' ? enc : cb;
    if (typeof done === 'function') done();
    return true;
  }) as typeof process.stdout.write);
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  stdout.mockRestore();
  log.mockRestore();
});

/** Run the command; answers its exit code (0 when it resolves). */
const run = (...argv: string[]): Promise<number | undefined> =>
  MigrateRecomputeBaseQuantities.run(argv, { root: CLI_ROOT }).then(() => 0, (e: any) => e?.oclif?.exit);
const json = () => JSON.parse(stdout.mock.calls.map((c: unknown[]) => String(c[0])).join(''));
const printed = () => log.mock.calls.map((c: unknown[]) => c.map(String).join(' ')).join('\n');
const handed = (call = 0) => vi.mocked(recomputeBaseQuantities).mock.calls[call]![2];

describe('os migrate recompute-base-quantities', () => {
  it('previews by default on a read-only boot, and hands over the flags as given', async () => {
    expect(await run('--json', '--object', 'stock_line', '--field', 'quantity', '--org', 'org_b', '--max-records', '9')).toBe(0);
    expect(handed()).toEqual({
      object: 'stock_line', field: 'quantity', organizationId: 'org_b', apply: false, maxRecords: 9,
      source: 'os migrate recompute-base-quantities',
    });
    expect(vi.mocked(buildDataMigrationPlugins)).toHaveBeenCalledWith({ audit: true });
    expect(vi.mocked(bootSchemaStack).mock.calls[0]![0]).toMatchObject({ deferSchemaDdl: true, readOnlyProbe: true });
    expect(json()).toMatchObject({ apply: false, report: { changed: 1, written: 0 } });
  }, RUN_TIMEOUT);

  it('--apply writes on a boot that holds its DDL back and flushes it first, and only with --yes', async () => {
    expect(await run('--json', '--apply', '--object', 'stock_line')).toBe(1);
    expect(json()).toMatchObject({ error: 'confirmation_required' });
    expect(vi.mocked(bootSchemaStack)).not.toHaveBeenCalled();
    expect(await run('--apply', '--yes', '--object', 'stock_line')).toBe(0);
    expect(handed()).toMatchObject({ apply: true });
    expect(vi.mocked(bootSchemaStack).mock.calls[0]![0]).toMatchObject({ deferSchemaDdl: true, composeInstalledPackages: true });
    expect(vi.mocked(bootSchemaStack).mock.calls[0]![0]).not.toHaveProperty('readOnlyProbe');
  }, RUN_TIMEOUT);

  it('exits 1 while a row is skipped or not looked at, on a dry run and on an apply', async () => {
    vi.mocked(recomputeBaseQuantities).mockResolvedValue(report(SKIPPED));
    expect(await run('--object', 'stock_line')).toBe(1);
    expect(printed()).toContain("s2 quantity: factor_missing (XBX into H87), correct 'units_per_pack'");
    vi.mocked(recomputeBaseQuantities).mockResolvedValue(report({ ...SKIPPED, applied: true, audit: { written: true } }));
    expect(await run('--apply', '--yes', '--object', 'stock_line')).toBe(1);
    vi.mocked(recomputeBaseQuantities).mockResolvedValue(report({ truncated: true }));
    expect(await run('--object', 'stock_line', '--max-records', '2')).toBe(1);
  }, RUN_TIMEOUT);

  it('exits 0 with nothing skipped, and warns that stored results are converted again', async () => {
    expect(await run('--object', 'stock_line')).toBe(0);
    expect(printed()).toContain('s1 quantity: 1.5 (factor 0.5) → 1.65 (factor 0.55)');
    expect(printed()).toContain('totals over past rows change');
  }, RUN_TIMEOUT);

  it('an object the deployment does not declare is refused before the recompute is called', async () => {
    expect(await run('--json', '--object', 'nope')).toBe(1);
    expect(vi.mocked(recomputeBaseQuantities)).not.toHaveBeenCalled();
    expect(json()).toMatchObject({ code: 'OBJECT_NOT_FOUND' });
  }, RUN_TIMEOUT);

  it('a refusal of the recompute reaches the --json envelope with its code and httpStatus', async () => {
    const real = await vi.importActual<typeof import('@objectstack/objectql')>('@objectstack/objectql');
    const refused = await real.recomputeBaseQuantities(engine as never, { info() {}, warn() {} }, { object: 'stock_line' })
      .then(() => { throw new Error('expected the object to be refused'); }, (e: Error) => e);
    vi.mocked(recomputeBaseQuantities).mockRejectedValue(refused);
    expect(await run('--json', '--object', 'stock_line')).toBe(1);
    expect(json()).toMatchObject({ code: 'INVALID_FIELD', httpStatus: 400, error: refused.message });
  }, RUN_TIMEOUT);

  const SKIPPED_SYNC_ROWS: [string, boolean][] = [['its walk returns', false], ['its walk throws', true]];
  // [S2] The run a skipped sync breaks is the one whose walk then fails (a column this release declares and
  // the remote lacks, read by name), so the note is printed before any work and the error document carries
  // the key too. Both faces, on a walk that returns and on one that throws.
  it.each(SKIPPED_SYNC_ROWS)('--apply on a transport that cannot hold DDL back says, in both faces, that schema sync was skipped when %s', async (_when, throws) => {
    for (const asJson of [true, false]) {
      stdout.mockClear();
      log.mockClear();
      vi.mocked(bootSchemaStack).mockResolvedValue({
        kernel: { getService: () => engine },
        dbLabel: 'libsql://app.turso.io',
        schemaSync: 'skipped',
        shutdown: vi.fn(async () => {}),
        composition: NO_COMPOSITION,
        flushSchemaDdl: vi.fn(async () => []),
      } as any);
      if (throws) vi.mocked(recomputeBaseQuantities).mockRejectedValueOnce(new Error('no such column: stock_line.quantity_base'));
      await MigrateRecomputeBaseQuantities.run([...(asJson ? ['--json'] : []), '--apply', '--yes', '--object', 'stock_line'], { root: CLI_ROOT }).catch(() => undefined);
      if (asJson) {
        expect(json()).toMatchObject({ schemaSync: 'skipped', ...(throws ? { error: 'no such column: stock_line.quantity_base' } : { apply: true }) });
      } else {
        expect(printed()).toContain('Schema sync was SKIPPED');
      }
    }
  }, RUN_TIMEOUT);
});
