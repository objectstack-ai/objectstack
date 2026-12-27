// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate record-currency-codes` command shape (ADR-0144, ruling
 * 6492000994).
 *
 * The backfill itself is proven in `@objectstack/objectql`'s
 * `record-currency-backfill.test.ts`. What is pinned here is what a unit test
 * of the backfill cannot see: the command is dry-run-by-default, its three
 * naming flags are required, they reach `backfillRecordCurrencyCodes` as given,
 * a refusal reaches the `--json` envelope with its code, a code outside ISO
 * 4217 is refused before the occupancy probe, the `--apply` prompt and the boot
 * (card #28168), and the human face's dry-run line is followed by the
 * journal-mode note on a SQLite target only.
 * The seams that would boot a database or walk a real engine are replaced; the
 * command's own parse and control flow run for real, and the report's formatter
 * and the refusal are the real ones.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import MigrateRecordCurrencyCodes from './record-currency-codes.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import { probeMigrationTarget } from '../../utils/migrate-occupancy-gate.js';
import { isExitSignal } from '../../utils/format.js';
import { JOURNAL_MODE_SWITCH_NOTE } from '../../utils/sqlite-occupancy.js';
import { backfillRecordCurrencyCodes } from '@objectstack/objectql';
// Pay the first transform of these dist-resolved workspace deps at MODULE LOAD: the
// source under test reaches them through dynamic `import()`s (`scripts/check-test-source-alias.mjs`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/service-storage';
import '@objectstack/spec/migrations';

vi.mock('../../utils/schema-migrate.js', () => ({ bootSchemaStack: vi.fn() }));
vi.mock('../../utils/migrate-occupancy-gate.js', () => ({
  OCCUPANCY_HINT: 'occupancy hint',
  probeMigrationTarget: vi.fn(),
}));
vi.mock('../../utils/data-migration-plugins.js', () => ({ buildDataMigrationPlugins: vi.fn(async () => []) }));
// The `--apply` confirmation: a prompt opened at all is recorded, and answered
// no, so a case that should never reach it can say so instead of hanging.
const prompt = vi.hoisted(() => ({ opened: 0 }));
vi.mock('node:readline', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:readline')>();
  return {
    ...real,
    createInterface: (() => {
      prompt.opened++;
      return { question: (_q: string, answer: (a: string) => void) => answer('n'), close: () => {} };
    }) as unknown as typeof real.createInterface,
  };
});
vi.mock('@objectstack/objectql', async (importOriginal) => {
  const real = await importOriginal<typeof import('@objectstack/objectql')>();
  return {
    backfillRecordCurrencyCodes: vi.fn(),
    formatRecordCurrencyBackfillReport: real.formatRecordCurrencyBackfillReport,
  };
});

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(HERE, '..', '..', '..');
/** What the boot composed: no host config, and no install door to read installed apps through. */
const NO_COMPOSITION = { plugins: [], hostConfigPath: null, hostConfigLoaded: false, hostConfigError: null, notes: [] };
/** oclif builds its whole command table on the first `run()` in a process. */
const RUN_TIMEOUT = 60_000;

const engine = {
  getObject: () => ({ fields: {} }),
  find: async () => [],
  update: async () => ({}),
  getConfigs: () => ({ opportunity: {}, sys_user: {} }),
};

const REPORT = {
  object: 'opportunity', field: 'amount', codeField: 'currency_code', code: 'USD',
  scannedRecords: 3, codeless: 2, written: 0, skippedCodePresent: 1, skippedAmountBlank: 0,
  sampleRecordIds: ['o1', 'o2'], applied: false, truncated: false, failures: [],
};
const NAMING = ['--object', 'opportunity', '--field', 'amount', '--code', 'USD'];
const SQLITE_CONFIG = { client: 'better-sqlite3', connection: { filename: '/srv/app/.objectstack/data/objectstack.db' } };
const POSTGRES_CONFIG = { client: 'pg', connection: 'postgres://db.example.com:5432/app' };
const DRY_RUN_LINE = 'Dry run — no row or table was written. Re-run with --apply to backfill.';

let stdout: ReturnType<typeof vi.spyOn>;
let log: ReturnType<typeof vi.spyOn>;
const boot = (config?: Record<string, unknown>) => vi.mocked(bootSchemaStack).mockResolvedValue({
  ...(config ? { driver: { config } } : {}),
  kernel: { getService: () => engine },
  dbLabel: 'test database',
  shutdown: vi.fn(async () => {}),
  composition: NO_COMPOSITION,
  flushSchemaDdl: vi.fn(async () => []),
} as any);
beforeEach(() => {
  vi.mocked(probeMigrationTarget).mockResolvedValue({ status: 'free' } as any);
  boot();
  vi.mocked(backfillRecordCurrencyCodes).mockReset();
  vi.mocked(backfillRecordCurrencyCodes).mockResolvedValue(REPORT as any);
  // `emitJson` awaits the write's drain callback, so the double invokes it.
  stdout = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, enc?: unknown, cb?: unknown) => {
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

const printedLines = (): string[] => log.mock.calls.map((c: unknown[]) => c.map(String).join(' ')).join('\n').split('\n');

describe('os migrate record-currency-codes', () => {
  it('is a dry run by default, and --yes is opt-in', () => {
    expect(MigrateRecordCurrencyCodes.flags.apply.default).toBe(false);
    expect(MigrateRecordCurrencyCodes.flags.yes.default).toBe(false);
  });

  it('requires --object, --field and --code: the code is the operator\'s, never derived', () => {
    expect(MigrateRecordCurrencyCodes.flags.object.required).toBe(true);
    expect(MigrateRecordCurrencyCodes.flags.field.required).toBe(true);
    expect(MigrateRecordCurrencyCodes.flags.code.required).toBe(true);
  });

  it('refuses to run without --code', async () => {
    const err = await MigrateRecordCurrencyCodes.run(['--object', 'opportunity', '--field', 'amount'], { root: CLI_ROOT })
      .catch((e: unknown) => e);
    expect(String((err as Error)?.message)).toMatch(/code/);
    expect(vi.mocked(backfillRecordCurrencyCodes)).not.toHaveBeenCalled();
  }, RUN_TIMEOUT);

  it('hands the three names to backfillRecordCurrencyCodes as given, dry run by default', async () => {
    await MigrateRecordCurrencyCodes.run(['--json', ...NAMING], { root: CLI_ROOT });
    expect(vi.mocked(backfillRecordCurrencyCodes)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(backfillRecordCurrencyCodes).mock.calls[0][2]).toEqual({
      object: 'opportunity', field: 'amount', code: 'USD', apply: false, maxRecords: undefined,
    });
    // No scope flag: neither scope option reaches the backfill, which then decides by the rows.
    expect(vi.mocked(backfillRecordCurrencyCodes).mock.calls[0][2]).not.toHaveProperty('allOrganizations');
    expect(vi.mocked(backfillRecordCurrencyCodes).mock.calls[0][2].organizationId).toBeUndefined();
    const payload = JSON.parse(stdout.mock.calls.map((c: unknown[]) => String(c[0])).join(''));
    expect(payload).toMatchObject({ apply: false, report: { codeless: 2, written: 0 } });
  }, RUN_TIMEOUT);

  it('--apply --yes writes', async () => {
    await MigrateRecordCurrencyCodes.run(['--json', '--apply', '--yes', ...NAMING], { root: CLI_ROOT });
    expect(vi.mocked(backfillRecordCurrencyCodes).mock.calls[0][2]).toMatchObject({ apply: true });
  }, RUN_TIMEOUT);

  it('an object the deployment does not declare is refused before the backfill is called', async () => {
    const err = await MigrateRecordCurrencyCodes.run(
      ['--json', '--object', 'nope', '--field', 'amount', '--code', 'USD'],
      { root: CLI_ROOT },
    ).catch((e: unknown) => e);
    expect((err as { oclif?: { exit?: number } }).oclif?.exit).toBe(1);
    expect(vi.mocked(backfillRecordCurrencyCodes)).not.toHaveBeenCalled();
    const payload = JSON.parse(stdout.mock.calls.map((c: unknown[]) => String(c[0])).join(''));
    expect(payload).toMatchObject({ code: 'OBJECT_NOT_FOUND' });
  }, RUN_TIMEOUT);

  it('a refusal from the backfill reaches the --json envelope with its code and httpStatus, and exits 1', async () => {
    const real = await vi.importActual<typeof import('@objectstack/objectql')>('@objectstack/objectql');
    // A member code on a field that is not record-mode: the refusal only the
    // booted engine can make, since it reads the object's declaration.
    const plainEngine = { ...engine, getObject: () => ({ fields: { amount: { type: 'currency' } } }) };
    const refusal = await real.backfillRecordCurrencyCodes(plainEngine, { info() {}, warn() {} }, {
      object: 'opportunity', field: 'amount', code: 'USD',
    }).then(() => { throw new Error('expected the field to be refused'); }, (e: unknown) => e as Error);
    vi.mocked(backfillRecordCurrencyCodes).mockRejectedValue(refusal);

    const err = await MigrateRecordCurrencyCodes.run(['--json', ...NAMING], { root: CLI_ROOT }).catch((e: unknown) => e);
    expect(isExitSignal(err)).toBe(true);
    expect((err as { oclif?: { exit?: number } }).oclif?.exit).toBe(1);
    const payload = JSON.parse(stdout.mock.calls.map((c: unknown[]) => String(c[0])).join(''));
    expect(payload).toMatchObject({ code: 'INVALID_FIELD', httpStatus: 400, error: refusal.message });
  }, RUN_TIMEOUT);

  describe('organizations (ADR-0144 Open item 13, ruling 6670707546 item A)', () => {
    /** The real backfill over two organizations' codeless rows, refused for want of a scope. */
    const multiOrganizationRefusal = async (): Promise<Error & Record<string, unknown>> => {
      const real = await vi.importActual<typeof import('@objectstack/objectql')>('@objectstack/objectql');
      const rows = [
        { id: 'o1', organization_id: 'org_a', amount: 10 },
        { id: 'o2', organization_id: 'org_a', amount: 20 },
        { id: 'o3', organization_id: 'org_b', amount: 30 },
      ];
      const twoOrgEngine = {
        ...engine,
        getObject: () => ({
          fields: {
            organization_id: { type: 'text' },
            amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
          },
        }),
        // The keyset walk asks again past the last id; answer that page empty.
        find: async (_o: string, q: { where?: unknown }) => (q.where ? [] : rows),
      };
      return real.backfillRecordCurrencyCodes(twoOrgEngine, { info() {}, warn() {} }, {
        object: 'opportunity', field: 'amount', code: 'USD', apply: true,
      }).then(() => { throw new Error('expected the unscoped run to be refused'); }, (e: unknown) => e as Error & Record<string, unknown>);
    };

    beforeEach(() => {
      vi.mocked(bootSchemaStack).mockClear();
      vi.mocked(probeMigrationTarget).mockClear();
    });

    it('--org hands the organization to the backfill; --all-organizations asks for every one explicitly', async () => {
      await MigrateRecordCurrencyCodes.run(['--json', ...NAMING, '--org', 'org_a'], { root: CLI_ROOT });
      expect(vi.mocked(backfillRecordCurrencyCodes).mock.calls[0][2]).toMatchObject({ organizationId: 'org_a' });
      expect(vi.mocked(backfillRecordCurrencyCodes).mock.calls[0][2]).not.toHaveProperty('allOrganizations');
      await MigrateRecordCurrencyCodes.run(['--json', ...NAMING, '--all-organizations'], { root: CLI_ROOT });
      expect(vi.mocked(backfillRecordCurrencyCodes).mock.calls[1][2]).toMatchObject({ allOrganizations: true, organizationId: undefined });
    }, RUN_TIMEOUT);

    it('--org with --all-organizations is a usage error: nothing is probed, booted or walked', async () => {
      const err = await MigrateRecordCurrencyCodes.run(
        ['--json', '--apply', '--yes', ...NAMING, '--org', 'org_a', '--all-organizations'],
        { root: CLI_ROOT },
      ).catch((e: unknown) => e);
      expect(String((err as Error)?.message)).toMatch(/cannot also be provided when using/);
      expect((err as { oclif?: { exit?: number } }).oclif?.exit).toBe(2);
      expect(vi.mocked(probeMigrationTarget)).not.toHaveBeenCalled();
      expect(vi.mocked(bootSchemaStack)).not.toHaveBeenCalled();
      expect(vi.mocked(backfillRecordCurrencyCodes)).not.toHaveBeenCalled();
    }, RUN_TIMEOUT);

    it('the refusal of an unscoped run over two organizations: --json carries its envelope and both counts, exit 1', async () => {
      const refusal = await multiOrganizationRefusal();
      vi.mocked(backfillRecordCurrencyCodes).mockRejectedValue(refusal);
      const err = await MigrateRecordCurrencyCodes.run(['--json', '--apply', '--yes', ...NAMING], { root: CLI_ROOT })
        .catch((e: unknown) => e);
      expect(isExitSignal(err)).toBe(true);
      expect((err as { oclif?: { exit?: number } }).oclif?.exit).toBe(1);
      const payload = JSON.parse(stdout.mock.calls.map((c: unknown[]) => String(c[0])).join(''));
      expect(payload).toMatchObject({ code: 'VALIDATION_ERROR', httpStatus: 400, error: refusal.message });
      expect(payload.organizations.map((o: { organizationId: string; codeless: number }) => [o.organizationId, o.codeless]))
        .toEqual([['org_a', 2], ['org_b', 1]]);
    }, RUN_TIMEOUT);

    it('the human face lists each organization\'s codeless count and names both flags, exit 1', async () => {
      vi.mocked(backfillRecordCurrencyCodes).mockRejectedValue(await multiOrganizationRefusal());
      const err = await MigrateRecordCurrencyCodes.run(NAMING, { root: CLI_ROOT }).catch((e: unknown) => e);
      expect((err as { oclif?: { exit?: number } }).oclif?.exit).toBe(1);
      const lines = printedLines();
      expect(lines).toContain('  organization org_a: 2 codeless row(s) of 2 scanned');
      expect(lines).toContain('  organization org_b: 1 codeless row(s) of 1 scanned');
      expect(lines.join('\n')).toMatch(/--org <id>[\s\S]*--all-organizations/);
    }, RUN_TIMEOUT);
  });

  describe('a code outside ISO 4217 is refused before the probe, the prompt and the boot', () => {
    /** The engine's own refusal of the same code, for the envelope and wording it is held to. */
    const engineRefusal = async (code: string): Promise<Error & { code?: string; httpStatus?: number }> => {
      const real = await vi.importActual<typeof import('@objectstack/objectql')>('@objectstack/objectql');
      const recordEngine = {
        ...engine,
        getObject: () => ({
          fields: { amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } } },
        }),
      };
      return real.backfillRecordCurrencyCodes(recordEngine, { info() {}, warn() {} }, {
        object: 'opportunity', field: 'amount', code,
      }).then(() => { throw new Error('expected the code to be refused'); }, (e: unknown) => e as Error);
    };
    /** Up to the clause naming the field, which only the booted engine can name. */
    const leadingClause = (message: string): string => message.slice(0, message.indexOf(', so '));

    beforeEach(() => {
      vi.mocked(bootSchemaStack).mockClear();
      vi.mocked(probeMigrationTarget).mockClear();
      prompt.opened = 0;
    });

    it('--json --apply: the engine\'s INVALID_FIELD / 400 envelope, never confirmation_required, and nothing opened', async () => {
      const err = await MigrateRecordCurrencyCodes.run(
        ['--json', '--apply', '--object', 'opportunity', '--field', 'amount', '--code', 'usd'],
        { root: CLI_ROOT },
      ).catch((e: unknown) => e);
      expect(isExitSignal(err)).toBe(true);
      expect((err as { oclif?: { exit?: number } }).oclif?.exit).toBe(1);
      const payload = JSON.parse(stdout.mock.calls.map((c: unknown[]) => String(c[0])).join(''));
      const refusal = await engineRefusal('usd');
      expect(payload).toMatchObject({ code: refusal.code, httpStatus: refusal.httpStatus });
      expect(payload).toMatchObject({ code: 'INVALID_FIELD', httpStatus: 400 });
      expect(leadingClause(payload.error)).toBe(leadingClause(refusal.message));
      expect(vi.mocked(bootSchemaStack)).not.toHaveBeenCalled();
      expect(vi.mocked(probeMigrationTarget)).not.toHaveBeenCalled();
      expect(vi.mocked(backfillRecordCurrencyCodes)).not.toHaveBeenCalled();
    }, RUN_TIMEOUT);

    it('human face, --apply on a terminal: the refusal is printed and no prompt opens', async () => {
      const wasTTY = process.stdin.isTTY;
      Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
      try {
        const err = await MigrateRecordCurrencyCodes.run(
          ['--apply', '--object', 'opportunity', '--field', 'amount', '--code', 'EURO'],
          { root: CLI_ROOT },
        ).catch((e: unknown) => e);
        expect((err as { oclif?: { exit?: number } }).oclif?.exit).toBe(1);
      } finally {
        Object.defineProperty(process.stdin, 'isTTY', { value: wasTTY, configurable: true });
      }
      expect(printedLines().join('\n')).toContain(leadingClause((await engineRefusal('EURO')).message));
      expect(prompt.opened).toBe(0);
      expect(vi.mocked(bootSchemaStack)).not.toHaveBeenCalled();
      expect(vi.mocked(probeMigrationTarget)).not.toHaveBeenCalled();
    }, RUN_TIMEOUT);

    it('a member code still reaches the boot (the control)', async () => {
      await MigrateRecordCurrencyCodes.run(['--json', ...NAMING], { root: CLI_ROOT });
      expect(vi.mocked(bootSchemaStack)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(backfillRecordCurrencyCodes)).toHaveBeenCalledTimes(1);
    }, RUN_TIMEOUT);
  });

  it('on a SQLite file the dry-run line claims no row or table and names the journal-mode switch', async () => {
    boot(SQLITE_CONFIG);
    await MigrateRecordCurrencyCodes.run(NAMING, { root: CLI_ROOT });
    const lines = printedLines();
    expect(lines).toContain('Would write USD into currency_code on 2 codeless row(s).');
    expect(lines.find((line) => line.startsWith('Dry run —'))).toBe(`${DRY_RUN_LINE} ${JOURNAL_MODE_SWITCH_NOTE}`);
  }, RUN_TIMEOUT);

  it('a walk --max-records cut short says it is incomplete, never "nothing to backfill"', async () => {
    boot(POSTGRES_CONFIG);
    vi.mocked(backfillRecordCurrencyCodes).mockResolvedValue({
      ...REPORT, organizationId: 'org_a', allOrganizations: false, organizations: [],
      scannedRecords: 2, codeless: 0, skippedCodePresent: 2, sampleRecordIds: [], truncated: true,
    } as any);
    await MigrateRecordCurrencyCodes.run([...NAMING, '--org', 'org_a', '--max-records', '2'], { root: CLI_ROOT });
    const text = printedLines().join('\n');
    expect(text).toContain('No codeless opportunity.amount amount among the 2 row(s) examined.');
    expect(text).toContain('Walk incomplete — 2 row(s) examined, 0 codeless.');
    expect(text).not.toContain('Nothing to backfill');
    expect(text).not.toContain('nothing to backfill');
  }, RUN_TIMEOUT);

  it('--apply on a transport that cannot hold DDL back says, in both faces, that schema sync was skipped', async () => {
    // `rewritingBoot(true)` asks for `skip-schema-sync`: on the Turso REMOTE transport the boot creates no
    // table or column, so neither face may read as if it had.
    const skipped = () => vi.mocked(bootSchemaStack).mockResolvedValue({
      kernel: { getService: () => engine },
      dbLabel: 'libsql://app.turso.io',
      schemaSync: 'skipped',
      shutdown: vi.fn(async () => {}),
      composition: NO_COMPOSITION,
      flushSchemaDdl: vi.fn(async () => []),
    } as any);
    skipped();
    await MigrateRecordCurrencyCodes.run(['--json', '--apply', '--yes', ...NAMING], { root: CLI_ROOT });
    const payload = JSON.parse(stdout.mock.calls.map((c: unknown[]) => String(c[0])).join(''));
    expect(payload).toMatchObject({ apply: true, schemaSync: 'skipped' });

    skipped();
    await MigrateRecordCurrencyCodes.run(['--apply', '--yes', ...NAMING], { root: CLI_ROOT });
    expect(printedLines().join('\n')).toContain('Schema sync was SKIPPED');

    // The control: a boot that ran its sync carries no such key and no such line.
    log.mockClear();
    stdout.mockClear();
    boot();
    await MigrateRecordCurrencyCodes.run(['--json', '--apply', '--yes', ...NAMING], { root: CLI_ROOT });
    expect(JSON.parse(stdout.mock.calls.map((c: unknown[]) => String(c[0])).join(''))).not.toHaveProperty('schemaSync');
  }, RUN_TIMEOUT);

  it('on PostgreSQL the dry-run line names no switch', async () => {
    boot(POSTGRES_CONFIG);
    await MigrateRecordCurrencyCodes.run(NAMING, { root: CLI_ROOT });
    const lines = printedLines();
    expect(lines.find((line) => line.startsWith('Dry run —'))).toBe(DRY_RUN_LINE);
    expect(lines.join('\n')).not.toContain(JOURNAL_MODE_SWITCH_NOTE);
  }, RUN_TIMEOUT);

  const SKIPPED_SYNC_ROWS: [string, boolean][] = [['its walk throws', true]]; // the walk that returns: the case above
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
      if (throws) vi.mocked(backfillRecordCurrencyCodes).mockRejectedValueOnce(new Error('no such column: opportunity.amount_currency'));
      await MigrateRecordCurrencyCodes.run([...(asJson ? ['--json'] : []), '--apply', '--yes', ...NAMING], { root: CLI_ROOT }).catch(() => undefined);
      if (asJson) {
        expect((() => JSON.parse(stdout.mock.calls.map((c: unknown[]) => String(c[0])).join('')))()).toMatchObject({ schemaSync: 'skipped', ...(throws ? { error: 'no such column: opportunity.amount_currency' } : { apply: true }) });
      } else {
        expect((() => printedLines().join('\n'))()).toContain('Schema sync was SKIPPED');
      }
    }
  }, RUN_TIMEOUT);
});
