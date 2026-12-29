// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #38923 — `os migrate meta --stored` is not green over a stored row the
 * runtime serves invalid.
 *
 * The pass (`migrateStoredMetadata`) judges each row it reads with the
 * runtime's own verdict and reports `servedInvalid`; `storedMigrationClean`
 * then answers false. This pins the command's half: the exit is non-zero,
 * `--json` carries the count and the per-row verdict beside `clean` (added,
 * nothing renamed), and the human output names the row and says why the run
 * is red — and a report with none stays green.
 *
 * The boot is replaced, so no database is opened; the command's own control
 * flow runs for real, the formatter and the verdict included.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import MigrateMeta from './meta.js';
// The packages the command reaches through dynamic imports, loaded at module top so the
// first load is paid during collection, never inside a clocked case (`check:test-source-alias`).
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

const boot = vi.hoisted(() => vi.fn());
vi.mock('../../utils/schema-migrate.js', () => ({ bootSchemaStack: boot }));
vi.mock('../../utils/migrate-occupancy-gate.js', () => ({
  OCCUPANCY_HINT: 'occupancy hint',
  probeMigrationTarget: vi.fn(async () => ({ status: 'free' })),
}));
vi.mock('../../utils/data-migration-plugins.js', () => ({ buildDataMigrationPlugins: vi.fn(async () => []) }));

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = resolve(HERE, '..', '..', '..');
/** oclif builds its whole command table on the first `run()` in a process. */
const RUN_TIMEOUT = 60_000;

/** The stored view of the card: a TODO, nothing to convert, and served invalid. */
const VIEW_ROW = {
  id: 'r_7',
  type: 'view',
  name: 'lead_grid',
  organizationId: null,
  packageId: 'app.crm',
  state: 'active' as const,
  outcome: 'skipped' as const,
  notices: [],
  todos: [{
    conversionId: 'view-bulk-actions-to-action-selection',
    surface: 'view.list.bulkActions',
    from: '["merge_leads"]',
    path: 'views[0].list.bulkActions',
    reason: 'This stored view still carries the retired `bulkActions`.',
    message: 'left as stored',
  }],
  reason: 'the conversion chain rewrites nothing here',
  servedInvalid: { path: 'list.bulkActions', message: '`view.list.bulkActions` was removed in @objectstack/spec 19.0.0' },
};

function reportOf(servedInvalid: boolean) {
  return {
    apply: false,
    protocol: '19.0.0',
    scanned: 2,
    canonical: 1,
    pending: 0,
    rewritten: 0,
    skipped: 1,
    failed: 0,
    servedInvalid: servedInvalid ? 1 : 0,
    rows: [servedInvalid ? VIEW_ROW : { ...VIEW_ROW, servedInvalid: undefined }],
    decisionModeReview: [],
    viewAllFieldsReview: [],
  };
}

const migrateStoredMetadata = vi.fn();
let written: string[];
let stdout: ReturnType<typeof vi.spyOn>;
let stderr: ReturnType<typeof vi.spyOn>;
let log: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  migrateStoredMetadata.mockReset();
  boot.mockReset();
  boot.mockResolvedValue({
    kernel: { getService: (name: string) => (name === 'protocol' ? { migrateStoredMetadata } : undefined) },
    dbLabel: 'file:test.db',
    tableAbsent: () => false,
    shutdown: vi.fn(async () => {}),
  });
  written = [];
  // `emitJson` awaits the write's DRAIN callback, so the double invokes it.
  stdout = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, enc?: unknown, cb?: unknown) => {
    written.push(String(chunk));
    const done = typeof enc === 'function' ? enc : cb;
    if (typeof done === 'function') done();
    return true;
  }) as typeof process.stdout.write);
  stderr = vi.spyOn(process.stderr, 'write').mockImplementation((() => true) as typeof process.stderr.write);
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  stdout.mockRestore();
  stderr.mockRestore();
  log.mockRestore();
});

/** Run the command over `report`; the printed text, colour stripped, and the exit code it raised. */
async function run(argv: string[], report: ReturnType<typeof reportOf>) {
  migrateStoredMetadata.mockResolvedValue(report);
  let exit: number | undefined;
  try {
    await MigrateMeta.run(argv, { root: CLI_ROOT });
  } catch (error: any) {
    exit = error?.oclif?.exit;
    if (exit === undefined) throw error;
  }
  const text = log.mock.calls.map((call: unknown[]) => stripVTControlCharacters(call.map(String).join(' '))).join('\n');
  return { exit, text };
}

describe('os migrate meta --stored — a row the runtime serves invalid makes the run non-green (#38923)', () => {
  it('exits 1, names the row by id with its fix, and says why the run is red', async () => {
    const { exit, text } = await run(['--stored'], reportOf(true));

    expect(exit).toBe(1);
    expect(text).toContain('view/lead_grid [env-wide, package=app.crm] id=r_7 — list.bulkActions:');
    expect(text).toContain('fix: correct the row (sys_metadata id r_7)');
    expect(text).toContain('1 stored row(s) are served INVALID by the runtime on protocol 19.0.0');
    expect(text).not.toMatch(/already on protocol/);
  }, RUN_TIMEOUT);

  it('--json adds `servedInvalid` beside `clean: false`, and the per-row verdict', async () => {
    const { exit } = await run(['--stored', '--json'], reportOf(true));

    expect(exit).toBe(1);
    const out = JSON.parse(written.join(''));
    expect(out).toMatchObject({ clean: false, servedInvalid: 1, skipped: 1, pending: 0, failed: 0 });
    expect(out.rows[0].servedInvalid).toEqual(VIEW_ROW.servedInvalid);
  }, RUN_TIMEOUT);

  it('CONTROL — the same skipped row served valid leaves the run green', async () => {
    const { exit } = await run(['--stored', '--json'], reportOf(false));

    expect(exit).toBeUndefined();
    expect(JSON.parse(written.join(''))).toMatchObject({ clean: true, servedInvalid: 0 });
  }, RUN_TIMEOUT);
});

describe('os migrate meta --stored — a row that names a field the platform no longer adds makes the run non-green', () => {
  const place = {
    id: 'r_9', type: 'permission', name: 'unit_reader', organizationId: null, packageId: null, state: 'active' as const,
    field: 'owning_business_unit_id', path: 'rowLevelSecurity[0].using', object: 'crm_lead', status: 'missing' as const,
  };
  const withPlaces = (...retiredFieldReferences: unknown[]) => ({ ...reportOf(false), retiredFieldReferences });

  it('exits 1, names the row and its place, and says why the run is red', async () => {
    const { exit, text } = await run(['--stored'], withPlaces(place));

    expect(exit).toBe(1);
    expect(text).toContain('permission/unit_reader [env-wide] id=r_9 — rowLevelSecurity[0].using:');
    expect(text).toContain('1 place(s) in stored row rules, views or flows name a field the platform no longer adds.');
  }, RUN_TIMEOUT);

  it('--json carries the list beside `clean: false`', async () => {
    const { exit } = await run(['--stored', '--json'], withPlaces(place));

    expect(exit).toBe(1);
    expect(JSON.parse(written.join(''))).toMatchObject({ clean: false, retiredFieldReferences: [place] });
  }, RUN_TIMEOUT);

  it('CONTROL — an empty list, and a report from a release without one, stay green', async () => {
    expect((await run(['--stored', '--json'], withPlaces())).exit).toBeUndefined();
    expect((await run(['--stored', '--json'], reportOf(false))).exit).toBeUndefined();
  }, RUN_TIMEOUT);
});
